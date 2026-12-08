"use server";

import { redirect } from "next/navigation";
import { headers, cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { validatePasswordRules } from "@/lib/password";
import { isPwnedPassword } from "@/lib/pwned";
import { DEVICE_COOKIE, RECOVERY_COOKIE, verifyDeviceToken, verifyRecoveryToken, sha256hex } from "@/lib/device";
import { getGeo, trustCurrentDevice } from "@/lib/device-trust";
import { notifySuspiciousLogin } from "@/lib/notify";
import { rateLimit, clientIp, retryMessage } from "@/lib/ratelimit";
import { logAudit } from "@/lib/audit";
import { getT } from "@/lib/i18n/server";
import { countryStatusFrom, deviceRowTrusted, readMfaState } from "@/lib/session-gates";
import type { SupabaseClient } from "@supabase/supabase-js";

export type AuthState = { error?: string };

const PWNED_MSG = "Ky fjalëkalim gjendet në lista publike të rrjedhura. Zgjidh një tjetër.";

// Has this user logged in from this country before? No country header (local /
// self-hosted) → "known" (nothing to compare). SEC-04: a failed lookup is
// "error", never "known" — the caller then asks for the email code.
async function knownCountryStatus(
  supabase: SupabaseClient,
  uid: string,
  country: string
): Promise<"known" | "unknown" | "error"> {
  if (!country) return "known";
  try {
    const res = await supabase
      .from("login_locations")
      .select("country")
      .eq("user_id", uid)
      .eq("country", country)
      .maybeSingle();
    return countryStatusFrom(res);
  } catch {
    return "error";
  }
}

// English i18n key (dict.ts has the Albanian).
const SIGNIN_CHECK_FAILED = "We couldn't check your sign-in security. Please sign in again.";

// trustCurrentDevice / getGeo moved to src/lib/device-trust.ts (SEC-02 phase B,
// F-1): a function exported from this "use server" file is callable from a browser.

// Full password gate: composition rules first (cheap), then a best-effort
// breach check. Returns an Albanian error, or null when acceptable.
async function checkPassword(
  pw: string,
  opts: { email?: string; name?: string } = {}
): Promise<string | null> {
  const ruleErr = validatePasswordRules(pw, opts);
  if (ruleErr) return ruleErr;
  if (await isPwnedPassword(pw)) return PWNED_MSG;
  return null;
}

export async function login(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");

  if (!email || !password) return { error: "Shkruaj email-in dhe fjalëkalimin." };

  // Brute-force protection: cap attempts per IP and per email.
  const ipLimit = await rateLimit(`login:ip:${await clientIp()}`, 20, 900);
  if (!ipLimit.allowed) return { error: retryMessage(ipLimit.retryAfter) };
  const emailLimit = await rateLimit(`login:email:${email.toLowerCase()}`, 10, 900);
  if (!emailLimit.allowed) return { error: retryMessage(emailLimit.retryAfter) };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    if (/confirm/i.test(error.message)) {
      return { error: "Email-i yt nuk është konfirmuar ende. Kontrollo inboksin për kodin, ose regjistrohu përsëri." };
    }
    return { error: "Email ose fjalëkalim i gabuar. Provo përsëri." };
  }

  // MFA step-up: if the user has a verified authenticator (TOTP) factor, require
  // the 6-digit code before granting access. This is the second factor and
  // replaces the email device-code challenge below. (redirect() must stay
  // outside try/catch — it works by throwing.)
  // SEC-04 (known issue #4): fails CLOSED. If the check errors or answers
  // something unexpected we do not know whether a code is needed, so the new
  // session is ended and the person is asked to sign in again (was: treated as
  // "no 2-step login" and let straight in).
  const mfa = await readMfaState(supabase);
  const uid = data.user?.id;
  if (mfa === "unknown" || !uid) {
    try {
      await supabase.auth.signOut({ scope: "local" }); // QA D-2: only this device, not the user's other sessions
    } catch {}
    return { error: (await getT())(SIGNIN_CHECK_FAILED) };
  }
  if (mfa === "pending") redirect("/verify-2fa");

  // Security gate: challenge with an email code when the browser isn't a
  // trusted device OR the login comes from a country never used before
  // ("impossible travel" / account takeover). Opt-in via DEVICE_TOKEN_SECRET —
  // when unset, login proceeds straight to the app.
  // SEC-04: a failed device or country lookup means "ask for the code" (was:
  // trusted / known on error).
  const secret = process.env.DEVICE_TOKEN_SECRET;
  if (secret) {
    const geo = await getGeo();
    const token = (await cookies()).get(DEVICE_COOKIE)?.value;
    let trustedDevice = false;
    if (token && (await verifyDeviceToken(token, uid, secret))) {
      // Signed cookie is valid; confirm the device wasn't removed in Settings.
      try {
        const h = await sha256hex(token);
        const res = await supabase
          .from("trusted_devices")
          .select("id")
          .eq("user_id", uid)
          .eq("token_hash", h)
          .limit(1)
          .maybeSingle();
        trustedDevice = deviceRowTrusted(res);
      } catch {
        trustedDevice = false;
      }
    }
    const country = await knownCountryStatus(supabase, uid, geo.country);

    if (!trustedDevice || country !== "known") {
      try {
        await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      } catch {}
      // Extra alert email only when the location is really new (not when the
      // lookup merely failed — then only the code is asked for).
      if (geo.country && country === "unknown") {
        try {
          await notifySuspiciousLogin({ to: email, country: geo.country, city: geo.city, ip: geo.ip });
        } catch {}
        await logAudit({ action: "suspicious_login", userId: uid, metadata: { country: geo.country, city: geo.city } });
      }
      redirect("/verify-device?sent=1");
    }
  }

  await logAudit({ action: "login", userId: uid });
  redirect("/dashboard");
}

function signupError(msg: string): string {
  if (/already registered|already been registered|already exists|exists/i.test(msg)) {
    return "Ky email është i regjistruar tashmë. Provo të kyçesh.";
  }
  return "Diçka shkoi keq. Provo përsëri.";
}

// Step 1: create the account. With email confirmation ON, no session is
// created yet and a code is emailed — the client then shows the verify step.
export async function signupStart(
  email: string,
  password: string
): Promise<{ ok?: boolean; verified?: boolean; error?: string }> {
  const e = email.trim();
  if (!e || !password) return { error: "Shkruaj një email dhe një fjalëkalim." };
  const sLimit = await rateLimit(`signup:ip:${await clientIp()}`, 6, 3600);
  if (!sLimit.allowed) return { error: retryMessage(sLimit.retryAfter) };
  const pwErr = await checkPassword(password, { email: e });
  if (pwErr) return { error: pwErr };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({ email: e, password });
  if (error) return { error: signupError(error.message) };
  // If confirmation is OFF, a session exists immediately.
  if (data.session) return { ok: true, verified: true };
  return { ok: true };
}

// Step 2: verify the 6-digit code from the email. On success a session is set.
export async function verifySignup(
  email: string,
  token: string
): Promise<{ ok?: boolean; error?: string }> {
  const e = email.trim();
  const code = token.trim();
  if (code.length < 4) return { error: "Shkruaj kodin nga email-i." };
  const vLimit = await rateLimit(`verifysignup:${e.toLowerCase()}`, 10, 600);
  if (!vLimit.allowed) return { error: retryMessage(vLimit.retryAfter) };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ email: e, token: code, type: "signup" });
  if (error) return { error: "Kodi është i pasaktë ose ka skaduar. Provo përsëri." };
  // They just proved control of the email — trust this device so onboarding
  // isn't gated by a second code.
  if (data.user?.id) {
    await trustCurrentDevice(data.user.id);
    await logAudit({ action: "signup_verified", userId: data.user.id });
  }
  return { ok: true };
}

export async function resendSignupCode(email: string): Promise<{ ok?: boolean; error?: string }> {
  const rLimit = await rateLimit(`resend:${email.trim().toLowerCase()}`, 6, 3600);
  if (!rLimit.allowed) return { error: retryMessage(rLimit.retryAfter) };
  const supabase = await createClient();
  const { error } = await supabase.auth.resend({ type: "signup", email: email.trim() });
  if (error) return { error: "Nuk u dërgua dot kodi. Provo pas pak." };
  return { ok: true };
}

// "Harrova fjalëkalimin" — step 1: email a recovery code (and a one-click
// link as a fallback). We always report success, never revealing whether an
// email is registered.
export async function requestPasswordReset(
  email: string
): Promise<{ ok?: boolean; error?: string }> {
  const e = email.trim();
  if (!e) return { error: "Shkruaj email-in tënd." };
  const emailLimit = await rateLimit(`reset:email:${e.toLowerCase()}`, 5, 3600);
  if (!emailLimit.allowed) return { error: retryMessage(emailLimit.retryAfter) };
  const ipLimit = await rateLimit(`reset:ip:${await clientIp()}`, 15, 3600);
  if (!ipLimit.allowed) return { error: retryMessage(ipLimit.retryAfter) };

  const h = await headers();
  const origin = h.get("origin") || (h.get("host") ? `https://${h.get("host")}` : "");

  const supabase = await createClient();
  await supabase.auth.resetPasswordForEmail(e, {
    redirectTo: `${origin}/auth/confirm?next=/reset-password`,
  });
  return { ok: true };
}

// Step 2: verify the recovery code, then set the new password. This works on
// any device and avoids the "link expired" problems of one-click links.
export async function resetWithCode(
  email: string,
  code: string,
  password: string
): Promise<{ ok?: boolean; error?: string }> {
  const e = email.trim();
  const token = code.trim();
  if (token.length < 4) return { error: "Shkruaj kodin nga email-i." };
  const vLimit = await rateLimit(`resetcode:${e.toLowerCase()}`, 10, 600);
  if (!vLimit.allowed) return { error: retryMessage(vLimit.retryAfter) };
  const pwErr = await checkPassword(password, { email: e });
  if (pwErr) return { error: pwErr };

  const supabase = await createClient();
  const { data, error: otpErr } = await supabase.auth.verifyOtp({ email: e, token, type: "recovery" });
  if (otpErr) return { error: "Kodi është i pasaktë ose ka skaduar. Provo përsëri." };

  const { error: updErr } = await supabase.auth.updateUser({ password });
  if (updErr) return { error: "Nuk u ndryshua dot fjalëkalimi. Provo përsëri." };

  if (data.user?.id) {
    await trustCurrentDevice(data.user.id);
    await logAudit({ action: "password_changed", userId: data.user.id });
  }
  return { ok: true };
}

// Set the new password (the /reset-password form, reached through the reset
// link). SEC-02 E2 (QA-E-5): rate-limited per IP and per user; the device is
// marked trusted ONLY when this browser carries the short-lived recovery proof
// set by /auth/confirm after the email link verified — a session that never
// passed the new-device check can change its password (it knows it already)
// but cannot use this to skip the device check.
export async function updatePassword(
  _prev: AuthState,
  formData: FormData
): Promise<AuthState> {
  const pw = String(formData.get("password") || "");
  const pw2 = String(formData.get("password2") || "");
  if (pw !== pw2) return { error: "Fjalëkalimet nuk përputhen." };
  const ipLimit = await rateLimit(`pwupdate:ip:${await clientIp()}`, 10, 3600);
  if (!ipLimit.allowed) return { error: retryMessage(ipLimit.retryAfter) };
  const pwErr = await checkPassword(pw);
  if (pwErr) return { error: pwErr };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Linku ka skaduar ose u hap në pajisje tjetër. Kërko një link të ri." };
  const userLimit = await rateLimit(`pwupdate:user:${user.id}`, 5, 3600);
  if (!userLimit.allowed) return { error: retryMessage(userLimit.retryAfter) };

  const { error } = await supabase.auth.updateUser({ password: pw });
  if (error) return { error: "Nuk u ndryshua dot fjalëkalimi. Provo përsëri." };

  const jar = await cookies();
  const secret = process.env.DEVICE_TOKEN_SECRET;
  const proof = jar.get(RECOVERY_COOKIE)?.value;
  const viaResetLink = !!(secret && proof && (await verifyRecoveryToken(proof, user.id, secret)));
  if (proof) jar.delete(RECOVERY_COOKIE);
  if (viaResetLink) await trustCurrentDevice(user.id);
  await logAudit({ action: "password_changed", userId: user.id, metadata: { via: viaResetLink ? "reset_link" : "session" } });
  redirect("/dashboard");
}
