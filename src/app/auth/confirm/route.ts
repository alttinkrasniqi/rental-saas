import { type EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { RECOVERY_COOKIE, RECOVERY_TTL_SEC, createRecoveryToken } from "@/lib/device";

// Handles the "confirm with one click" link from auth emails.
// Verifies the token, establishes the session, then forwards the user on
// (e.g. to /onboarding). Works even when the link is opened on another device.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const token_hash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const code = searchParams.get("code");
  const nextParam = searchParams.get("next") || "/onboarding";
  // QA-E2 D-1: same-site paths only ("//host" and "/\host" are other sites).
  const next =
    nextParam.startsWith("/") && !nextParam.startsWith("//") && !nextParam.startsWith("/\\") && !/[\u0000-\u001f]/.test(nextParam)
      ? nextParam
      : "/onboarding";

  const supabase = await createClient();

  // Build the success destination, flagging it so the page can show the
  // "account verified" confirmation.
  const success = async (userId: string | undefined) => {
    let dest = new URL(next, origin);
    if (dest.origin !== origin) dest = new URL("/onboarding", origin);
    // Only the onboarding landing shows the "verified 🎉" confirmation;
    // recovery (reset password) just goes straight to the form.
    if (dest.pathname.startsWith("/onboarding")) dest.searchParams.set("verified", "1");
    const res = NextResponse.redirect(dest);
    // SEC-02 E2 (QA-E-5): this browser has just proved control of the email
    // through a reset link → updatePassword may trust it as a device. Without
    // this short-lived signed cookie, updatePassword never trusts the device.
    const secret = process.env.DEVICE_TOKEN_SECRET;
    const isRecovery = type === "recovery" || dest.pathname === "/reset-password";
    if (secret && userId && isRecovery) {
      res.cookies.set(RECOVERY_COOKIE, await createRecoveryToken(userId, secret), {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: RECOVERY_TTL_SEC,
      });
    }
    return res;
  };

  if (token_hash && type) {
    const { data, error } = await supabase.auth.verifyOtp({ type, token_hash });
    if (!error) return success(data?.user?.id);
  } else if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return success(data?.user?.id);
  }

  // Link invalid or already used.
  return NextResponse.redirect(new URL("/login?confirm=failed", origin));
}
