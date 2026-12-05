// SEC-02 (M1-step2-plan §4.2 D-9): one mapping from an authorization refusal to
// what the user sees, for each of the three Server Action styles.
//
// 1. Form-state actions:  catch (e) { const error = await actionErrorMessage(e); if (error) return { error }; throw e; }
// 2. RPC-style:           ... return { ok: false, error };
// 3. Button form actions: const ctx = await authorizeOrRedirect("cars", "/cars/" + id);
//    (redirects with ?toast=forbidden | owner_only; never call it inside a try/catch
//    that would swallow Next's redirect).
// 4. Read helpers (search, previews): catch and return an empty/neutral result.
import { redirect } from "next/navigation";
import { getT } from "@/lib/i18n/server";
import {
  authorize,
  isAuthzError,
  type AuthzCode,
  type AuthzContext,
  type BusinessCapability,
} from "./authorize";

// English i18n keys (dict.ts has the Albanian). No technical words (PRD AC16).
export const AUTHZ_ERROR_KEYS: Record<AuthzCode, string> = {
  FORBIDDEN: "You're not allowed to do this. If you need it, ask the owner.",
  OWNER_ONLY: "Only the owner can do this.",
  AMBIGUOUS_MEMBERSHIP: "This account is linked to more than one business. Contact us.",
  UNAUTHENTICATED: "Please sign in again.",
  NO_BUSINESS: "Please sign in again.",
  NOT_FOUND: "This record was not found.",
  CHECK_FAILED: "We couldn't check your access. Try again.",
};

/** The English i18n key for a refusal, or null if `e` is not an authorization error. */
export function actionErrorKey(e: unknown): string | null {
  return isAuthzError(e) ? AUTHZ_ERROR_KEYS[e.code] ?? AUTHZ_ERROR_KEYS.CHECK_FAILED : null;
}

/** Translated message for a refusal, or null if `e` is not an authorization error (then rethrow). */
export async function actionErrorMessage(e: unknown): Promise<string | null> {
  const key = actionErrorKey(e);
  if (!key) return null;
  const t = await getT();
  return t(key);
}

/** `?toast=` key for button actions (S6 adds the messages to app-toaster). */
export function toastKeyFor(code: AuthzCode): "forbidden" | "owner_only" {
  return code === "OWNER_ONLY" ? "owner_only" : "forbidden";
}

/**
 * Only same-site relative paths: "/x", never "//host" or "/\host" (open redirect).
 * Falls back to /dashboard.
 */
export function safeBackPath(path: unknown): string {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return "/dashboard";
  if (/[\u0000-\u001f]/.test(path)) return "/dashboard";
  return path;
}

/** Builds `backPath?toast=key` (or `&toast=key`), replacing an existing toast param. */
export function withToast(backPath: string, key: string): string {
  const safe = safeBackPath(backPath);
  const [pathAndQuery, hash] = safe.split("#", 2);
  const [path, query = ""] = pathAndQuery.split("?", 2);
  const params = new URLSearchParams(query);
  params.set("toast", key);
  return `${path}?${params.toString()}${hash !== undefined ? `#${hash}` : ""}`;
}

/**
 * Button-style actions: authorize or redirect back with a toast. Unauthenticated
 * users go to /login. The redirect happens OUTSIDE the try, so it is never swallowed.
 */
export async function authorizeOrRedirect(
  need: BusinessCapability | readonly BusinessCapability[],
  backPath: string,
  opts?: { action?: string },
): Promise<AuthzContext> {
  let target: string | null = null;
  let ctx: AuthzContext | null = null;
  try {
    ctx = await authorize(need, opts);
  } catch (e) {
    if (!isAuthzError(e)) throw e;
    target = e.code === "UNAUTHENTICATED" ? "/login" : withToast(backPath, toastKeyFor(e.code));
  }
  if (target || !ctx) redirect(target ?? withToast(backPath, "forbidden"));
  return ctx;
}

/**
 * Button-style actions: `ctx.assertOwns` or redirect back with a toast
 * (`not_found` for a foreign/unknown id, `failed` when the check itself failed).
 * The redirect happens OUTSIDE the try, so it is never swallowed.
 */
export async function ownsOrRedirect(
  ctx: Pick<AuthzContext, "assertOwns">,
  table: Parameters<AuthzContext["assertOwns"]>[0],
  id: unknown,
  backPath: string,
): Promise<void> {
  let target: string | null = null;
  try {
    await ctx.assertOwns(table, id);
  } catch (e) {
    target = withToast(backPath, isAuthzError(e) && e.code === "NOT_FOUND" ? "not_found" : "failed");
  }
  if (target) redirect(target);
}
