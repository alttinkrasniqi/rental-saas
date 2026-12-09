// BKG-02 (PDR-0007 founder addendum F1): the visitor's IP address is never
// stored or used as a key in clear. It is turned into an HMAC-SHA256 (keyed
// hash) that is used for the per-IP request limit and stored on the request
// (booking_requests.client_ip_hash) so the owner's abuse review can group
// requests by connection without anyone seeing the address.
//
// Key (server env, never committed, never sent to the browser):
//   REQUEST_IP_HASH_SECRET  — preferred; a random string of at least 32 characters.
//   Fallback when it is missing or shorter than 32: a key DERIVED from
//   SUPABASE_SERVICE_ROLE_KEY (HMAC with a fixed label, so the service key
//   itself is never used directly and the hash cannot be reversed without it).
//   Neither set -> null -> the public action refuses the request (fails closed).
// Changing the key only means old and new requests no longer group together.
import { createHmac } from "node:crypto";

type Env = Record<string, string | undefined>;

const FALLBACK_LABEL = "menaxhorentin:request-ip-hash:v1";

export function ipHashKey(env: Env = process.env): Buffer | null {
  const own = env.REQUEST_IP_HASH_SECRET;
  if (own && own.length >= 32) return Buffer.from(own, "utf8");
  const svc = env.SUPABASE_SERVICE_ROLE_KEY;
  if (svc) return createHmac("sha256", svc).update(FALLBACK_LABEL).digest();
  return null;
}

/** 64 hex characters, or null when no key is configured (caller must refuse). */
export function hashIp(ip: string, env: Env = process.env): string | null {
  const key = ipHashKey(env);
  if (!key) return null;
  return createHmac("sha256", key).update(`ip:${String(ip ?? "").trim().toLowerCase()}`).digest("hex");
}
