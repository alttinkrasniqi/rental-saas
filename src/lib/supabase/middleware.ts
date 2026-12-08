import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { DEVICE_COOKIE, verifyDeviceToken, sha256hex } from "@/lib/device";
import { loadPathAccess, type TenantQueryClient } from "@/lib/tenant";
import { deviceRowTrusted, mfaBlocks, mfaEnrolled, readMfaState, type MfaState } from "@/lib/session-gates";

// Single-domain, multi-tenant routing:
//  • PUBLIC (no login): the customer booking sites at /s/<slug>, plus /login,
//    /signup, and the root router "/".
//  • EVERYTHING ELSE: the management back-office — requires a logged-in owner.
export async function updateSession(request: NextRequest) {
  const path = request.nextUrl.pathname;

  // Supabase sometimes lands the recovery "one-click" link on the Site URL
  // ("/") with a ?code=... instead of our /auth/confirm callback (when the
  // redirect URL isn't allowlisted). Forward it to the real callback so the
  // session is established and the user reaches the new-password form.
  if (path === "/" && request.nextUrl.searchParams.has("code")) {
    const url = request.nextUrl.clone();
    url.pathname = "/auth/confirm";
    if (!url.searchParams.get("next")) url.searchParams.set("next", "/reset-password");
    return NextResponse.redirect(url);
  }

  const isPublic =
    path === "/" ||
    path === "/s" ||
    path.startsWith("/s/") ||
    path.startsWith("/auth/") ||   // email confirmation callback runs before a session exists
    path === "/login" ||
    path === "/signup" ||
    path === "/forgot-password" || // requesting a reset link needs no session
    path.startsWith("/api/cron/"); // Vercel cron has no session; each route checks CRON_SECRET itself (fails closed)

  let supabaseResponse = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: any }[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // SEC-04: an auth error or exception means "not signed in" (→ /login for the
  // back office), never a crash that skips the checks below.
  let user: { id: string } | null = null;
  try {
    const { data, error } = await supabase.auth.getUser();
    user = !error && data?.user?.id ? data.user : null;
  } catch {
    user = null;
  }

  // Not logged in and trying to reach a back-office page -> login.
  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  // Logged in but sitting on an auth page -> send to the app.
  if (user && (path === "/login" || path === "/signup")) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  // MFA assurance (SEC-04, known issue #4): does the user have a TOTP factor,
  // and has this session already entered the code (AAL2)? Fails CLOSED: an
  // error or an unexpected answer counts as "code still needed" (was: treated
  // as "no MFA", which skipped the 2-step login). /verify-2fa is never gated
  // here and offers "Log out", so this cannot loop; once the check works again
  // a user without MFA is sent on to the app.
  const mfa: MfaState = user ? await readMfaState(supabase) : "none";
  const mfaIsEnrolled = mfaEnrolled(mfa);

  // Force the TOTP step when enrolled but not yet satisfied — or unknown.
  if (user && !isPublic && mfaBlocks(mfa) && path !== "/verify-2fa") {
    const url = request.nextUrl.clone();
    url.pathname = "/verify-2fa";
    url.search = "";
    return NextResponse.redirect(url);
  }
  // Leave the 2FA screen only when we KNOW it is done or not needed.
  if (user && path === "/verify-2fa" && (mfa === "none" || mfa === "satisfied")) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // New-device gate: a logged-in user on a back-office page must be on a
  // trusted device. Opt-in via DEVICE_TOKEN_SECRET; /verify-device is exempt so
  // the user can complete the email-code step. When unset, nothing is gated.
  // Skipped for MFA users — TOTP already provides the second factor.
  const deviceSecret = process.env.DEVICE_TOKEN_SECRET;

  // Trusted = valid signed cookie AND the device still has a row (so a device
  // removed in Settings loses access). SEC-04: fails CLOSED — a database error
  // or exception means "not trusted" → email code (was: trusted on error).
  const deviceTrusted = async (): Promise<boolean> => {
    if (!deviceSecret || !user) return false;
    const token = request.cookies.get(DEVICE_COOKIE)?.value;
    if (!token || !(await verifyDeviceToken(token, user.id, deviceSecret))) return false;
    try {
      const h = await sha256hex(token);
      const res = await supabase
        .from("trusted_devices")
        .select("id")
        .eq("user_id", user.id)
        .eq("token_hash", h)
        .limit(1)
        .maybeSingle();
      return deviceRowTrusted(res);
    } catch {
      return false;
    }
  };

  if (deviceSecret && user && !mfaIsEnrolled && !isPublic && path !== "/verify-device" && path !== "/verify-2fa") {
    if (!(await deviceTrusted())) {
      const url = request.nextUrl.clone();
      url.pathname = "/verify-device";
      url.search = "";
      return NextResponse.redirect(url);
    }
  }

  // Already trusted and sitting on the verify screen -> go to the app.
  if (deviceSecret && user && !mfaIsEnrolled && path === "/verify-device") {
    if (await deviceTrusted()) {
      const url = request.nextUrl.clone();
      url.pathname = "/dashboard";
      url.search = "";
      return NextResponse.redirect(url);
    }
  }

  // Section permissions (SEC-02 phase F, ADR-0003 §5): the SAME tenant rule
  // and decision as authorize() — every membership row (no `limit(1)`), the
  // owner_id fallback only without membership rows, 2+ businesses refused,
  // Calendar = Rentals. Fails CLOSED: refused, unreadable or error → redirect
  // to /dashboard (or /onboarding when there is no business). Those targets
  // and the verify screens are never gated here, so a refusal cannot loop.
  // Ungated paths make no query; a gated path costs 1–2 small reads.
  if (user && !isPublic && path !== "/dashboard" && path !== "/verify-2fa" && path !== "/verify-device" && path !== "/onboarding") {
    const access = await loadPathAccess(supabase as unknown as TenantQueryClient, user.id, path);
    if (!access.allow) {
      const url = request.nextUrl.clone();
      url.pathname = access.to;
      url.search = "";
      return NextResponse.redirect(url);
    }
  }

  return supabaseResponse;
}
