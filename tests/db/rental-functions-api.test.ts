// VEH-00b (PR 3.8) · plan docs/engineering/plans/M1-step3-plan.md row 3.8, §4.1
//
// The three database functions (supabase/migrations/202612091200_veh00b_rental_functions.sql)
// called the way the app calls them: supabase.rpc() through PostgREST with a REAL login
// (token -> auth.uid() -> has_perm) and, for use_promo_code, with the service key the public
// booking site uses (PostgREST switches to the database role service_role; the function
// recognises it by current_setting('role')). pgTAP (050_rental_functions.test.sql) covers the
// full matrix with simulated logins; this file proves the real request path.
//
// Writes: one fresh rental of business A per run (far-future dates, different every run), its
// car's odometer goes up by 1 km, and test-a's code TESTA is counted 3 times. Synthetic data only.
import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { anonClient, BIZ, env, seedId, signIn } from "./helpers";

let ownerA: SupabaseClient;
let agentA: SupabaseClient;
let ownerB: SupabaseClient;
let outsider: SupabaseClient;
let service: SupabaseClient;
let rentalId = "";

const CAR = seedId("a:vehicle:2");
const PROMO = seedId("a:promo:1");
// Not signed in: EXECUTE is revoked from anon, so PostgREST answers "permission denied"
// (42501). If a PostgREST version hides functions the role cannot execute, the answer is
// PGRST202 ("not found") instead; both mean refused, nothing ran.
const ANON_REFUSED = ["42501", "PGRST202"];

function serviceClient(): SupabaseClient {
  const { url } = env(); // refuses anything but a local stack
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_KEY is not set (local stack's service key, from `supabase status`).");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function used(): Promise<number> {
  const { data, error } = await ownerA.from("promo_codes").select("used_count").eq("id", PROMO).single();
  expect(error, error?.message).toBeNull();
  return (data as { used_count: number }).used_count;
}

beforeAll(async () => {
  env();
  const [oa, aa, ob, os] = await Promise.all([signIn("owner-a"), signIn("agent-a"), signIn("owner-b"), signIn("outsider")]);
  ownerA = oa.client;
  agentA = aa.client;
  ownerB = ob.client;
  outsider = os.client;
  service = serviceClient();

  // A fresh open rental of A (the owner may insert rentals today), on dates no other run uses.
  const day = 86_400_000;
  const start = Date.UTC(2031, 0, 1) + Math.floor(Math.random() * 3000) * 2 * day;
  const ins = await ownerA
    .from("rentals")
    .insert({
      business_id: BIZ.a,
      vehicle_id: CAR,
      client_id: seedId("a:client:1"),
      status: "RESERVED",
      pickup_at: new Date(start).toISOString(),
      return_at: new Date(start + day).toISOString(),
      daily_rate_cents: 3000,
      total_cents: 3000,
    })
    .select("id")
    .single();
  expect(ins.error, ins.error?.message).toBeNull();
  rentalId = (ins.data as { id: string }).id;
});

describe("record_handover / record_return through a real login", () => {
  it("outsider, anon, another business: refused, nothing changes", async () => {
    const r1 = await outsider.rpc("record_handover", { p_business: BIZ.a, p_rental: rentalId });
    expect(r1.error?.code).toBe("42501");
    const r2 = await anonClient().rpc("record_handover", { p_business: BIZ.a, p_rental: rentalId });
    expect(ANON_REFUSED).toContain(r2.error?.code);
    const r3 = await ownerB.rpc("record_handover", { p_business: BIZ.a, p_rental: rentalId });
    expect(r3.error?.code).toBe("42501");
    const r4 = await ownerB.rpc("record_handover", { p_business: BIZ.b, p_rental: rentalId });
    expect(r4.error?.code).toBe("P0002");
    const r5 = await service.rpc("record_handover", { p_business: BIZ.a, p_rental: rentalId });
    expect(ANON_REFUSED).toContain(r5.error?.code); // the service key may not hand over (EXECUTE revoked)
    const { data } = await ownerA.from("rentals").select("status, handed_over_at").eq("id", rentalId).single();
    expect(data).toEqual({ status: "RESERVED", handed_over_at: null });
  });

  it("agent-a hands over: RESERVED -> ACTIVE", async () => {
    const { data, error } = await agentA.rpc("record_handover", { p_business: BIZ.a, p_rental: rentalId });
    expect(error, error?.message).toBeNull();
    expect(data).toBe(rentalId);
    const row = await ownerA.from("rentals").select("status, handed_over_at").eq("id", rentalId).single();
    expect((row.data as any).status).toBe("ACTIVE");
    expect((row.data as any).handed_over_at).toBeTruthy();
  });

  it("agent-a returns with km: COMPLETED and the car's km goes up", async () => {
    const before = await ownerA.from("vehicles").select("mileage").eq("id", CAR).single();
    const km = ((before.data as { mileage: number | null }).mileage ?? 0) + 1;
    const { data, error } = await agentA.rpc("record_return", { p_business: BIZ.a, p_rental: rentalId, p_return_mileage: km });
    expect(error, error?.message).toBeNull();
    expect(data).toBe(rentalId);
    const row = await ownerA.from("rentals").select("status, return_mileage").eq("id", rentalId).single();
    expect(row.data).toEqual({ status: "COMPLETED", return_mileage: km });
    const after = await ownerA.from("vehicles").select("mileage").eq("id", CAR).single();
    expect((after.data as { mileage: number }).mileage).toBe(km);
  });

  it("a completed rental cannot be returned again (55000)", async () => {
    const { error } = await agentA.rpc("record_return", { p_business: BIZ.a, p_rental: rentalId, p_return_mileage: null });
    expect(error?.code).toBe("55000");
  });
});

describe("use_promo_code: real login and the public site's service key", () => {
  it("agent-a counts one use", async () => {
    const n = await used();
    const { data, error } = await agentA.rpc("use_promo_code", { p_business: BIZ.a, p_promo: PROMO });
    expect(error, error?.message).toBeNull();
    expect(data).toBe(true);
    expect(await used()).toBe(n + 1);
  });

  it("the service key counts one use for the business named, not for another", async () => {
    const n = await used();
    const ok = await service.rpc("use_promo_code", { p_business: BIZ.a, p_promo: PROMO });
    expect(ok.error, ok.error?.message).toBeNull();
    expect(ok.data).toBe(true);
    const wrong = await service.rpc("use_promo_code", { p_business: BIZ.b, p_promo: PROMO });
    expect(wrong.error?.code).toBe("P0002");
    expect(await used()).toBe(n + 1);
  });

  it("anon, outsider and another business are refused", async () => {
    const n = await used();
    expect(ANON_REFUSED).toContain((await anonClient().rpc("use_promo_code", { p_business: BIZ.a, p_promo: PROMO })).error?.code);
    expect((await outsider.rpc("use_promo_code", { p_business: BIZ.a, p_promo: PROMO })).error?.code).toBe("42501");
    expect((await ownerB.rpc("use_promo_code", { p_business: BIZ.a, p_promo: PROMO })).error?.code).toBe("42501");
    expect(await used()).toBe(n);
  });

  it("owner-a counts one use (third of the run)", async () => {
    const n = await used();
    const { data, error } = await ownerA.rpc("use_promo_code", { p_business: BIZ.a, p_promo: PROMO });
    expect(error, error?.message).toBeNull();
    expect(data).toBe(true);
    expect(await used()).toBe(n + 1);
  });
});
