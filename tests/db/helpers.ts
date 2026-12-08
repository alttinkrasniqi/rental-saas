// FND-02 phase 2b (PR 3.2) — shared helpers for the real-login tests (tests/db/*.test.ts).
// Everything here talks to a LOCAL Supabase stack only (assertLocal refuses anything else).
import { createHash, createHmac } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type Label = "owner-a" | "manager-a" | "agent-a" | "owner-b" | "manager-b" | "agent-b" | "outsider";

function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(
      `${name} is not set. These tests need a local Supabase stack — see docs/engineering/testing-strategy.md (real-login tests).`,
    );
  }
  return v;
}

export function env() {
  const url = need("SUPABASE_API_URL");
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    throw new Error(`REFUSED: ${host} is not a local Supabase stack. Real-login tests only run against localhost.`);
  }
  return {
    url,
    anonKey: need("SUPABASE_ANON_KEY"),
    jwtSecret: need("SUPABASE_JWT_SECRET"),
    password: need("TEST_USER_PASSWORD"),
  };
}

export const email = (label: Label) => `${label}@example.test`;

// Same ids as supabase/tests-seed/10_helpers.sql (tests.fixed_uid, tests.biz, tests.id).
export const USER_ID: Record<Label, string> = {
  "owner-a": "00000000-0000-4000-a000-0000000000a1",
  "manager-a": "00000000-0000-4000-a000-0000000000a2",
  "agent-a": "00000000-0000-4000-a000-0000000000a3",
  "owner-b": "00000000-0000-4000-a000-0000000000b1",
  "manager-b": "00000000-0000-4000-a000-0000000000b2",
  "agent-b": "00000000-0000-4000-a000-0000000000b3",
  outsider: "00000000-0000-4000-a000-0000000000c1",
};
export const BIZ = {
  a: "00000000-0000-4000-8000-00000000000a",
  b: "00000000-0000-4000-8000-00000000000b",
} as const;

/** tests.id(key) = md5('menaxhorentin-test:' || key)::uuid */
export function seedId(key: string): string {
  const h = createHash("md5").update(`menaxhorentin-test:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A client that is not signed in (anon key only), like a visitor's browser. */
export function anonClient(): SupabaseClient {
  const { url, anonKey } = env();
  return createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Real password sign-in through Auth; returns a client that sends the user's access token. */
export async function signIn(label: Label): Promise<{ client: SupabaseClient; accessToken: string; userId: string }> {
  const { password } = env();
  const client = anonClient();
  const { data, error } = await client.auth.signInWithPassword({ email: email(label), password });
  if (error || !data.session) {
    throw new Error(`sign-in failed for ${email(label)}: ${error?.message ?? "no session"}`);
  }
  return { client, accessToken: data.session.access_token, userId: data.user.id };
}

/** Raw PostgREST GET with an explicit Authorization header (for refused-token tests). */
export async function restGet(path: string, bearer: string): Promise<{ status: number; body: unknown }> {
  const { url, anonKey } = env();
  const res = await fetch(`${url}/rest/v1/${path}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${bearer}`, Accept: "application/json" },
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep text
  }
  return { status: res.status, body };
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** HS256 JWT signed with `secret` (local stack's JWT secret, or a wrong one on purpose). */
export function signJwt(payload: Record<string, unknown>, secret: string): string {
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

/** Same token, payload replaced, ORIGINAL signature kept (a forged token). */
export function tamperJwt(token: string, patch: Record<string, unknown>): string {
  const [head, body, sig] = token.split(".");
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  return `${head}.${b64url(JSON.stringify({ ...payload, ...patch }))}.${sig}`;
}
