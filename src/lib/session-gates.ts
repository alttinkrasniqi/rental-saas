// SEC-04 (known issue #4): the sign-in security checks — 2-step login (MFA /
// AAL), trusted device, known country — read as pure decisions that FAIL
// CLOSED. An error, an exception or an unexpected answer is never "no MFA" or
// "trusted": the person is sent to the verify step (or asked to sign in again).
//
// No Next.js imports: used by the Edge session proxy (supabase/middleware.ts)
// and by the login Server Action ((auth)/actions.ts), and unit-tested.

/**
 * none       — no authenticator enrolled (session is complete at aal1)
 * pending    — authenticator enrolled, this session has not entered the code yet
 * satisfied  — this session already passed the 6-digit code (aal2)
 * unknown    — the check failed or answered something unexpected → treat as pending
 */
export type MfaState = "none" | "pending" | "satisfied" | "unknown";

const LEVELS = new Set(["aal1", "aal2"]);

/** Pure: `getAuthenticatorAssuranceLevel()` result → state. Fails closed ("unknown"). */
export function mfaStateFrom(res: unknown): MfaState {
  if (!res || typeof res !== "object") return "unknown";
  const { data, error } = res as { data?: unknown; error?: unknown };
  if (error) return "unknown";
  if (!data || typeof data !== "object") return "unknown";
  const { currentLevel, nextLevel } = data as { currentLevel?: unknown; nextLevel?: unknown };
  if (typeof currentLevel !== "string" || !LEVELS.has(currentLevel)) return "unknown";
  if (typeof nextLevel !== "string" || !LEVELS.has(nextLevel)) return "unknown";
  if (currentLevel === "aal2") return "satisfied";
  return nextLevel === "aal2" ? "pending" : "none";
}

type MfaClient = { auth: { mfa: { getAuthenticatorAssuranceLevel(): PromiseLike<unknown> } } };

/** Reads the MFA state; any exception → "unknown" (never "none"). */
export async function readMfaState(supabase: MfaClient): Promise<MfaState> {
  try {
    return mfaStateFrom(await supabase.auth.mfa.getAuthenticatorAssuranceLevel());
  } catch {
    return "unknown";
  }
}

/** The person must enter the 6-digit code before anything else (pending or unknown). */
export function mfaBlocks(s: MfaState): boolean {
  return s === "pending" || s === "unknown";
}

/** Has an authenticator for sure (then TOTP replaces the email device code). */
export function mfaEnrolled(s: MfaState): boolean {
  return s === "pending" || s === "satisfied";
}

/**
 * Pure: the `trusted_devices` lookup result → is this device still on the
 * list? Error, exception or no row → NOT trusted (was: trusted on error).
 */
export function deviceRowTrusted(res: unknown): boolean {
  if (!res || typeof res !== "object") return false;
  const { data, error } = res as { data?: unknown; error?: unknown };
  if (error) return false;
  return !!data && typeof data === "object";
}

/**
 * Pure: the `login_locations` lookup result → known / unknown / error.
 * "error" is NOT "known": the caller asks for the email code, but does not
 * send a "suspicious login" alert (nothing suspicious was seen).
 */
export function countryStatusFrom(res: unknown): "known" | "unknown" | "error" {
  if (!res || typeof res !== "object") return "error";
  const { data, error } = res as { data?: unknown; error?: unknown };
  if (error) return "error";
  return data ? "known" : "unknown";
}
