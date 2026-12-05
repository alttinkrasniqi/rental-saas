import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";

// Best client IP from the proxy headers (Vercel sets x-forwarded-for).
export async function clientIp(): Promise<string> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for") || "";
  return fwd.split(",")[0].trim() || h.get("x-real-ip") || "unknown";
}

export type RateResult = { allowed: boolean; retryAfter: number };

// Seconds to wait when the limiter itself could not be checked.
const FAIL_CLOSED_RETRY_SEC = 60;

// Counts one hit for `key` within `windowSec`. Fails CLOSED (blocks for a
// minute) on any error: an attacker who can make the check error out must not
// get unlimited attempts (SEC-08). `rate_limit_hit` is executable only by
// service_role (migration 202612041201), so this must use the admin client.
// The key is never logged — it can contain an email address.
export async function rateLimit(key: string, max: number, windowSec: number): Promise<RateResult> {
  try {
    const supabase = createAdminClient();
    const { data, error } = await supabase.rpc("rate_limit_hit", {
      p_key: key,
      p_max: max,
      p_window: windowSec,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row) {
      console.error("[ratelimit] check failed, blocking (fail closed):", error?.code ?? "no row");
      return { allowed: false, retryAfter: FAIL_CLOSED_RETRY_SEC };
    }
    const allowed = row.allowed === true;
    const retryAfter = Number(row.retry_after ?? 0);
    return {
      allowed,
      retryAfter: allowed ? 0 : retryAfter > 0 ? retryAfter : FAIL_CLOSED_RETRY_SEC,
    };
  } catch (e) {
    console.error("[ratelimit] check threw, blocking (fail closed):", (e as Error)?.name ?? "error");
    return { allowed: false, retryAfter: FAIL_CLOSED_RETRY_SEC };
  }
}

// Albanian "try again in N minutes/seconds" message.
export function retryMessage(retryAfter: number): string {
  if (retryAfter >= 60) {
    const mins = Math.ceil(retryAfter / 60);
    if (mins === 1) return `Shumë përpjekje. Provo përsëri pas 1 minute.`;
    return `Shumë përpjekje. Provo përsëri pas ${mins} minutash.`;
  }
  return `Shumë përpjekje. Provo përsëri pas pak.`;
}
