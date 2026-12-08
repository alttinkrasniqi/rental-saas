// FND-02 phase 2b (PR 3.2) · plan docs/engineering/plans/M1-step3-plan.md §3
//
// Real-login tests: real password sign-in through Auth, real access token, requests through
// PostgREST with the anon key — the same path the app uses. This proves the
// token -> auth.uid() -> RLS policy chain that the pgTAP tests (supabase/tests/database/) only
// simulate with set_config.
//
// Needs: local stack (`supabase start`), scripts/db/seed-auth-users.mjs, then
// supabase/tests-seed/*.sql. Synthetic data only (businesses test-a / test-b, @example.test users).
//
// Lines labelled "KNOWN ISSUE" assert TODAY's unsafe behaviour on purpose (same label as
// supabase/tests/database/020_current_staff_powers.test.sql). They pass while the gap exists and
// MUST be flipped by the PR that fixes it (SEC-01).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { anonClient, BIZ, env, restGet, seedId, signIn, signJwt, tamperJwt, USER_ID } from "./helpers";

// Business tables (supabase/tests/database/010_tenant_isolation.test.sql coverage list, minus the
// client_stats view and rate_limits, which has no policies by design).
const TENANT_TABLES = [
  "audit_log", "business_memberships", "businesses", "clients", "deposit_transactions", "email_log",
  "expenses", "leads", "maintenance_blocks", "payments", "price_rules", "promo_codes",
  "rental_conditions", "rental_extras", "rentals", "reviews", "role_permissions", "site_settings",
  "traffic_fines", "vehicles",
] as const;
const PER_USER_TABLES = ["trusted_devices", "login_locations"] as const;

const SEED = {
  a: {
    rentals: [seedId("a:rental:closed"), seedId("a:rental:future")],
    clients: [seedId("a:client:1"), seedId("a:client:2")],
  },
  b: {
    rentals: [seedId("b:rental:closed"), seedId("b:rental:future")],
    clients: [seedId("b:client:1"), seedId("b:client:2")],
  },
};

type Row = { id: string; business_id: string };

let ownerA: SupabaseClient;
let agentA: SupabaseClient;
let ownerB: SupabaseClient;
let outsider: SupabaseClient;
let ownerAToken = "";

beforeAll(async () => {
  env(); // fail fast (and refuse non-local URLs) before anything else
  // One sign-in per user (Auth rate-limits sign-ins per IP).
  const [oa, aa, ob, os] = await Promise.all([
    signIn("owner-a"), signIn("agent-a"), signIn("owner-b"), signIn("outsider"),
  ]);
  ownerA = oa.client;
  agentA = aa.client;
  ownerB = ob.client;
  outsider = os.client;
  ownerAToken = oa.accessToken;
  // The token Auth issued really belongs to the seeded user (auth.uid() = this id).
  expect(oa.userId).toBe(USER_ID["owner-a"]);
  expect(aa.userId).toBe(USER_ID["agent-a"]);
  expect(ob.userId).toBe(USER_ID["owner-b"]);
  expect(os.userId).toBe(USER_ID.outsider);
});

async function rows(client: SupabaseClient, table: string, filter?: [string, string]): Promise<Row[]> {
  let q = client.from(table).select("*");
  if (filter) q = q.eq(filter[0], filter[1]);
  const { data, error } = await q;
  expect(error, `${table}: ${error?.message}`).toBeNull();
  return (data ?? []) as Row[];
}

describe("tenant isolation through a real login", () => {
  for (const [who, letter, other] of [["owner-a", "a", "b"], ["owner-b", "b", "a"]] as const) {
    const client = () => (who === "owner-a" ? ownerA : ownerB);

    for (const table of ["rentals", "clients"] as const) {
      it(`${who} sees its own ${table} (positive control) and only those`, async () => {
        const got = await rows(client(), table);
        expect(got.length).toBeGreaterThan(0);
        expect(new Set(got.map((r) => r.business_id))).toEqual(new Set([BIZ[letter]]));
        expect(got.map((r) => r.id)).toEqual(expect.arrayContaining(SEED[letter][table]));
      });

      it(`${who} cannot read the other business's ${table}, even by id`, async () => {
        expect(await rows(client(), table, ["business_id", BIZ[other]])).toEqual([]);
        const { data, error } = await client().from(table).select("id").in("id", SEED[other][table]);
        expect(error).toBeNull();
        expect(data).toEqual([]);
      });
    }

    it(`${who} cannot change the other business's client (0 rows)`, async () => {
      const { data, error } = await client()
        .from("clients")
        .update({ full_name: "Klient Test 1" })
        .eq("id", SEED[other].clients[0])
        .select("id");
      expect(error).toBeNull();
      expect(data).toEqual([]);
    });
  }

  it("outsider (signed in, no membership) reads 0 rows in every business table", async () => {
    for (const table of TENANT_TABLES) {
      expect(await rows(outsider, table), table).toEqual([]);
    }
  });
});

describe("agent-a and payments (P0-1)", () => {
  const created: string[] = [];

  afterAll(async () => {
    // Clean-up if a test failed half-way (owner can delete today; harmless if already gone).
    if (created.length) await ownerA.from("payments").delete().in("id", created);
  });

  it("agent-a can record a payment (stays allowed after SEC-01: payments.record)", async () => {
    const ins = await agentA
      .from("payments")
      .insert({ business_id: BIZ.a, rental_id: seedId("a:rental:future"), amount_cents: 500, kind: "payment", method: "cash" })
      .select("id")
      .single();
    expect(ins.error, ins.error?.message).toBeNull();
    const id = (ins.data as { id: string }).id;
    created.push(id);
  });

  // Deletes the payment recorded above (never a seeded one), so the seed stays intact.
  it("KNOWN ISSUE P0-1 (#1) — SEC-01 flips this: agent-a deletes a payment", async () => {
    const id = created[0];
    expect(id, "needs the payment recorded by the previous test").toBeTruthy();
    const del = await agentA.from("payments").delete().eq("id", id).select("id");
    expect(del.error, del.error?.message).toBeNull();
    expect(del.data).toEqual([{ id }]);

    // really gone (checked by the owner)
    const { data } = await ownerA.from("payments").select("id").eq("id", id);
    expect(data).toEqual([]);
  });

  it("agent-a cannot record a payment in business B (RLS 42501)", async () => {
    const { data, error } = await agentA
      .from("payments")
      .insert({ business_id: BIZ.b, rental_id: seedId("b:rental:future"), amount_cents: 500, kind: "payment", method: "cash" })
      .select("id");
    expect(data).toBeNull();
    expect(error?.code).toBe("42501");
  });
});

describe("signed-out client", () => {
  it("reads 0 rows in every business table and per-user table", async () => {
    const anon = anonClient();
    for (const table of [...TENANT_TABLES, ...PER_USER_TABLES]) {
      expect(await rows(anon, table), table).toEqual([]);
    }
  });

  it("cannot insert into a business table (RLS 42501)", async () => {
    const { error } = await anonClient()
      .from("clients")
      .insert({ business_id: BIZ.a, full_name: "Klient Test 9", phone: "+38300000109" });
    expect(error?.code).toBe("42501");
  });
});

describe("refused tokens", () => {
  const path = "rentals?select=id";
  const now = () => Math.floor(Date.now() / 1000);
  const claims = (exp: number) => ({
    sub: USER_ID["owner-a"], role: "authenticated", aud: "authenticated", aal: "aal1", iat: now() - 60, exp,
  });

  it("positive control: owner-a's real token is accepted and returns A's rentals", async () => {
    const r = await restGet(path, ownerAToken);
    expect(r.status).toBe(200);
    expect((r.body as unknown[]).length).toBeGreaterThan(0);
  });

  it("positive control: a token signed with the local JWT secret and a future exp is accepted", async () => {
    const r = await restGet(path, signJwt(claims(now() + 600), env().jwtSecret));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((r.body as unknown[]).length).toBeGreaterThan(0);
  });

  it("an EXPIRED token (same secret, exp in the past) is refused with 401", async () => {
    const r = await restGet(path, signJwt(claims(now() - 3600), env().jwtSecret));
    expect(r.status, JSON.stringify(r.body)).toBe(401);
  });

  it("a garbage token is refused with 401", async () => {
    const r = await restGet(path, "not-a-jwt");
    expect(r.status, JSON.stringify(r.body)).toBe(401);
  });

  it("a token signed with the wrong secret is refused with 401", async () => {
    const r = await restGet(path, signJwt(claims(now() + 600), "wrong-secret-wrong-secret-wrong-secret!!"));
    expect(r.status, JSON.stringify(r.body)).toBe(401);
  });

  it("owner-a's real token with sub changed to owner-b (signature kept) is refused with 401", async () => {
    const r = await restGet(path, tamperJwt(ownerAToken, { sub: USER_ID["owner-b"] }));
    expect(r.status, JSON.stringify(r.body)).toBe(401);
  });
});
