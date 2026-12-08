#!/usr/bin/env node
// FND-02 phase 2b (PR 3.2) — real-login test users. Plan: docs/engineering/plans/M1-step3-plan.md §2.3, §3.
//
// Creates the 7 synthetic test users (<label>@example.test, the fixed UUIDs of
// supabase/tests-seed/10_helpers.sql tests.fixed_uid) through the LOCAL Auth admin API, with a
// password, so they can really sign in. Run it BEFORE supabase/tests-seed/*.sql: 20_users.sql then
// finds these users by email and 30_data.sql attaches the memberships to them.
//
// LOCAL ONLY. Refuses to run unless the API URL is localhost/127.0.0.1. The service key is the
// Supabase CLI's built-in local demo key printed by `supabase status` (never a real secret, never
// committed, never read from a file in this repository).
//
// Environment:
//   SUPABASE_API_URL     e.g. http://127.0.0.1:54321           (from `supabase status`)
//   SUPABASE_SERVICE_KEY local service_role / secret key        (from `supabase status`)
//   TEST_USER_PASSWORD   password for all 7 users — generated per run by the caller (db.yml) and
//                        kept in memory only; this script never prints it.
// Idempotent: an existing test user (local re-run) gets its password reset instead.

import { createClient } from "@supabase/supabase-js";

export const TEST_USERS = [
  ["owner-a", "00000000-0000-4000-a000-0000000000a1"],
  ["manager-a", "00000000-0000-4000-a000-0000000000a2"],
  ["agent-a", "00000000-0000-4000-a000-0000000000a3"],
  ["owner-b", "00000000-0000-4000-a000-0000000000b1"],
  ["manager-b", "00000000-0000-4000-a000-0000000000b2"],
  ["agent-b", "00000000-0000-4000-a000-0000000000b3"],
  ["outsider", "00000000-0000-4000-a000-0000000000c1"],
];

export const testEmail = (label) => `${label}@example.test`;

export function assertLocalUrl(raw) {
  let host;
  try {
    host = new URL(raw).hostname;
  } catch {
    throw new Error(`not a URL: ${JSON.stringify(raw)}`);
  }
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    throw new Error(`REFUSED: ${host} is not a local Supabase stack. This script only runs against localhost.`);
  }
}

function fail(msg) {
  console.error(`seed-auth-users: ${msg}`);
  process.exit(1);
}

async function main() {
  const url = process.env.SUPABASE_API_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  const password = process.env.TEST_USER_PASSWORD;
  if (!url || !key || !password) {
    fail("SUPABASE_API_URL, SUPABASE_SERVICE_KEY and TEST_USER_PASSWORD are required (see header).");
  }
  if (password.length < 12) fail("TEST_USER_PASSWORD must be at least 12 characters.");
  try {
    assertLocalUrl(url);
  } catch (e) {
    fail(e.message);
  }

  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  // Existing users (local re-run, or rows 20_users.sql created earlier). Few users: one page is enough.
  const { data: list, error: listErr } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listErr) fail(`listUsers failed: ${listErr.message}`);
  const existing = new Map((list?.users ?? []).map((u) => [u.email, u]));
  const foreign = [...existing.keys()].filter((e) => !e || !e.endsWith("@example.test"));
  if (foreign.length > 0) {
    fail(`REFUSED: ${foreign.length} auth user(s) without an @example.test email exist. This is not a test database.`);
  }

  for (const [label, id] of TEST_USERS) {
    const email = testEmail(label);
    const found = existing.get(email);
    if (found) {
      const { error } = await admin.auth.admin.updateUserById(found.id, { password, email_confirm: true });
      if (error) fail(`${email}: password reset failed: ${error.message}`);
      console.log(`${email}: existed (${found.id}), password reset`);
      continue;
    }
    const { data, error } = await admin.auth.admin.createUser({ id, email, password, email_confirm: true });
    if (error) fail(`${email}: createUser failed: ${error.message}`);
    console.log(`${email}: created (${data.user?.id})`);
  }
  console.log(`seed-auth-users: OK (${TEST_USERS.length} users)`);
}

// Run only when executed directly (the module can be imported for its constants).
if (process.argv[1]?.endsWith("seed-auth-users.mjs")) {
  main().catch((e) => fail(e?.message ?? String(e)));
}
