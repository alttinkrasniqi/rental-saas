// Trusted-device cookie + record (server only).
//
// SEC-02 phase B, finding F-1: this used to be exported from the "use server"
// file src/app/(auth)/actions.ts, which made it a Server Action a browser could
// call directly with ANY user id. It now lives in a plain server module, so it
// is not reachable from the browser; callers pass a user id they have just
// verified on the server (after password + code, or after the device code).
// Not imported by the Edge middleware (that uses src/lib/device.ts only).
import { headers, cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { DEVICE_COOKIE, createDeviceToken, sha256hex } from "@/lib/device";

// Client IP + country/city from Vercel's edge geo headers (free; present on
// Vercel). Empty when self-hosted/local — callers treat empty country as known.
export async function getGeo(): Promise<{ ip: string; country: string; city: string }> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for") || "";
  const ip = fwd.split(",")[0].trim() || h.get("x-real-ip") || "";
  const country = (h.get("x-vercel-ip-country") || "").toUpperCase();
  let city = h.get("x-vercel-ip-city") || "";
  try { city = decodeURIComponent(city); } catch {}
  return { ip, country, city };
}

// Marks the current browser as a trusted device for this user: sets a signed
// cookie (checked by the middleware) and records a row for later review. No-op
// when DEVICE_TOKEN_SECRET isn't configured, so the feature is fully opt-in.
// `uid` MUST be a user id the caller verified on the server in this request.
export async function trustCurrentDevice(uid: string, remember = true): Promise<void> {
  const secret = process.env.DEVICE_TOKEN_SECRET;
  if (!secret) return;
  const days = remember ? 30 : 1;
  const token = await createDeviceToken(uid, secret, days);
  (await cookies()).set(DEVICE_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    ...(remember ? { maxAge: 60 * 60 * 24 * days } : {}),
  });
  const geo = await getGeo();
  try {
    const supabase = await createClient();
    await supabase.from("trusted_devices").insert({
      user_id: uid,
      token_hash: await sha256hex(token),
      label: ((await headers()).get("user-agent") || "").slice(0, 200) || null,
      expires_at: new Date(Date.now() + days * 86400000).toISOString(),
    });
    // Remember this country as known, so future logins from here aren't challenged.
    if (geo.country) {
      await supabase
        .from("login_locations")
        .upsert(
          { user_id: uid, country: geo.country, last_seen: new Date().toISOString() },
          { onConflict: "user_id,country" }
        );
    }
  } catch {
    // tables may not exist yet; never block auth on it
  }
}
