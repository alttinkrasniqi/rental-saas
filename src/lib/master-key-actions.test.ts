// SEC-02 phase B — every master-key (service-role) Server Action refuses BEFORE
// the admin client is created, with the capability from the §4.5 map, and
// refuses a record id from another business (assertOwns). The guard itself
// (authorize) is unit-tested in authorize.test.ts; here it is stubbed so we can
// drive each refusal path. No database, no network.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

const BIZ = "11111111-1111-4111-8111-111111111111";
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CAR = "33333333-3333-4333-8333-333333333333";
const CLIENT = "55555555-5555-4555-8555-555555555555";
const RENTAL = "66666666-6666-4666-8666-666666666666";

// ---- stubs ---------------------------------------------------------------

type Op = { table: string; op: string; args: unknown[] };
const admin = {
  created: 0,
  ops: [] as Op[],
  removed: [] as string[][],
  rows: {} as Record<string, unknown>,
};

function adminStub() {
  admin.created++;
  const from = (table: string) => {
    const q: any = {};
    for (const op of ["select", "update", "insert", "upsert", "delete", "eq", "neq", "order"]) {
      q[op] = (...args: unknown[]) => {
        admin.ops.push({ table, op, args });
        return q;
      };
    }
    const res = () => Promise.resolve({ data: admin.rows[table] ?? null, error: null });
    q.maybeSingle = res;
    q.single = res;
    q.then = (a: any, b: any) => Promise.resolve({ data: null, error: null }).then(a, b);
    return q;
  };
  return {
    from,
    storage: {
      from: (_bucket: string) => ({
        upload: async () => ({ error: null }),
        remove: async (keys: string[]) => {
          admin.removed.push(keys);
          return { error: null };
        },
        getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/site/${p}` } }),
        createSignedUrl: async () => ({ data: { signedUrl: "signed" } }),
      }),
    },
    auth: { admin: { getUserById: async () => ({ data: { user: null } }), updateUserById: async () => ({}) } },
  };
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminStub() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: UID, email: "x@example.test" } }, error: null }), updateUser: async () => ({ error: null }) },
    from: () => {
      throw new Error("RLS client used in a test that should have refused first");
    },
  }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => (k: string) => k }));

type Guard = { caps: unknown; action?: string };
const guard = {
  calls: [] as Guard[],
  mode: "deny" as "deny" | "foreign" | "allow",
  code: "FORBIDDEN" as string,
};

vi.mock("@/lib/authorize", async () => {
  const actual = await vi.importActual<typeof import("./authorize")>("./authorize");
  return {
    ...actual,
    authorize: async (caps: unknown, opts?: { action?: string }) => {
      guard.calls.push({ caps, action: opts?.action });
      if (guard.mode === "deny") throw new actual.AuthzError(guard.code as any);
      return {
        userId: UID,
        businessId: BIZ,
        business: { id: BIZ, name: "Biz", owner_id: UID },
        role: "owner",
        viaOwnerFallback: false,
        can: () => true,
        assertOwns: async () => {
          if (guard.mode === "foreign") throw new actual.AuthzError("NOT_FOUND");
        },
      };
    },
  };
});

import * as carDocs from "@/app/(app)/cars/document-actions";
import * as clientDocs from "@/app/(app)/clients/document-actions";
import * as conditions from "@/app/(app)/rentals/condition-actions";
import * as carDetails from "@/app/(app)/website/car-actions";
import * as photos from "@/app/(app)/website/photos-actions";
import * as site from "@/app/(app)/website/site-actions";
import * as profile from "@/app/(app)/profile/actions";
import * as staff from "@/app/(app)/settings/staff-actions";
import * as onboarding from "@/app/onboarding/actions";
import { AUTHZ_ERROR_KEYS } from "./action-errors";

function fd(entries: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

const IMG = "data:image/png;base64,iVBORw0KGgo=";
const details = { year: 2020, color: null, fuel_type: null, transmission: null, seats: null, doors: null, daily_price_cents: 3000, description: null };

// RPC / form-state actions: [name, cap, call, takes a record id?]
const RETURNING: [string, unknown, () => Promise<any>, boolean][] = [
  ["addVehicleDocument", "cars", () => carDocs.addVehicleDocument(CAR, IMG, "insurance"), true],
  ["removeVehicleDocument", "cars", () => carDocs.removeVehicleDocument(CAR, `${BIZ}/${CAR}/a.png`), true],
  ["addClientDocument", ["rentals", "clients"], () => clientDocs.addClientDocument(CLIENT, IMG, "id"), true],
  ["removeClientDocument", "manager", () => clientDocs.removeClientDocument(CLIENT, `${BIZ}/${CLIENT}/a.png`), true],
  ["saveConditionDetails", "rentals", () => conditions.saveConditionDetails(RENTAL, "pickup", { fuel: 1, odometer: 2, notes: null }), true],
  ["addConditionPhoto", "rentals", () => conditions.addConditionPhoto(RENTAL, "pickup", IMG), true],
  ["removeConditionPhoto", "rentals", () => conditions.removeConditionPhoto(RENTAL, "pickup", "https://x/storage/v1/object/public/site/conditions/a.png"), true],
  ["saveCarDetails", "website", () => carDetails.saveCarDetails(CAR, details), true],
  ["addCarPhoto", "website", () => photos.addCarPhoto(CAR, IMG), true],
  ["removeCarPhoto", "website", () => photos.removeCarPhoto(CAR, "https://x/storage/v1/object/public/site/cars/a.png"), true],
  ["makeCoverPhoto", "website", () => photos.makeCoverPhoto(CAR, "https://x/a.png"), true],
  ["setCoverPosition", "website", () => photos.setCoverPosition(CAR, "50% 50%"), true],
  ["saveSite", "website", () => site.saveSite({} as any, { phone: "1", email: "", address: "" }), false],
  ["updateMyProfile", "member", () => profile.updateMyProfile({}, fd({ name: "A" })), false],
  ["uploadAvatar", "member", () => profile.uploadAvatar({}, fd()), false],
  ["changeMyPassword", "member", () => profile.changeMyPassword({}, fd({ password: "Abcdefg1!", confirm: "Abcdefg1!" })), false],
  ["createStaff", "owner", () => staff.createStaff({}, fd({ email: "new@example.test", role: "staff" })), false],
  ["createBusiness", "self", () => onboarding.createBusiness({}, fd({ name: "Biz" })), false],
];

// Button actions: refusal = redirect back with a toast.
const BUTTONS: [string, unknown, () => Promise<any>, string][] = [
  ["removeAvatar", "member", () => profile.removeAvatar(), "/profile"],
  ["updateStaffRole", "owner", () => staff.updateStaffRole(fd({ membership_id: "m1", role: "manager" })), "/team"],
  ["removeStaff", "owner", () => staff.removeStaff(fd({ membership_id: "m1" })), "/team"],
  ["updateStaffPermissions", "owner", () => staff.updateStaffPermissions(fd({ membership_id: "m1" })), "/team"],
  ["updateRoleDefaults", "owner", () => staff.updateRoleDefaults(fd()), "/team"],
];

beforeEach(() => {
  admin.created = 0;
  admin.ops = [];
  admin.removed = [];
  admin.rows = {};
  guard.calls = [];
  guard.mode = "deny";
  guard.code = "FORBIDDEN";
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("SEC-02 B — master-key actions refuse before touching the master key", () => {
  it.each(RETURNING)("%s: refused → no master key, error shown, capability %j", async (name, cap, call) => {
    const r = await call();
    expect(admin.created).toBe(0);
    expect(guard.calls[0]).toEqual({ caps: cap, action: name });
    expect(r.ok === true).toBe(false);
    expect(r.error).toBe(AUTHZ_ERROR_KEYS.FORBIDDEN);
  });

  it.each(BUTTONS)("%s: refused → no master key, redirect back with toast", async (name, cap, call, back) => {
    await expect(call()).rejects.toThrow(`REDIRECT:${back}?toast=forbidden`);
    expect(admin.created).toBe(0);
    expect(guard.calls[0]).toEqual({ caps: cap, action: name });
  });

  it.each(BUTTONS.filter((b) => b[1] === "owner"))("%s: non-owner → owner_only toast", async (_n, _c, call, back) => {
    guard.code = "OWNER_ONLY";
    await expect(call()).rejects.toThrow(`REDIRECT:${back}?toast=owner_only`);
    expect(admin.created).toBe(0);
  });

  it.each(RETURNING.filter((r) => r[3]))("%s: record of another business → not found, no master key", async (_n, _c, call) => {
    guard.mode = "foreign";
    const r = await call();
    expect(admin.created).toBe(0);
    expect(r.ok).toBe(false);
    expect(r.error).toBe(AUTHZ_ERROR_KEYS.NOT_FOUND);
  });

  it("createStaff keeps its owner-only wording", async () => {
    guard.code = "OWNER_ONLY";
    expect(await staff.createStaff({}, fd({ email: "n@example.test" }))).toEqual({ error: "Only the owner can add staff." });
  });

  it("createBusiness: signed out → /login, no master key", async () => {
    guard.code = "UNAUTHENTICATED";
    await expect(onboarding.createBusiness({}, fd({ name: "Biz" }))).rejects.toThrow("REDIRECT:/login");
    expect(admin.created).toBe(0);
  });

  it("createBusiness: account in two businesses → AC8 message, no master key", async () => {
    guard.code = "AMBIGUOUS_MEMBERSHIP";
    expect(await onboarding.createBusiness({}, fd({ name: "Biz" }))).toEqual({ error: AUTHZ_ERROR_KEYS.AMBIGUOUS_MEMBERSHIP });
    expect(admin.created).toBe(0);
  });
});

describe("SEC-02 B — files in the shared buckets can only be removed from their own record", () => {
  beforeEach(() => {
    guard.mode = "allow";
  });

  it("removeVehicleDocument ignores a path that isn't listed on this car", async () => {
    admin.rows.vehicles = { business_id: BIZ, documents: [{ path: `${BIZ}/${CAR}/mine.png`, label: "other" }] };
    const r = await carDocs.removeVehicleDocument(CAR, "other-business/other-car/secret.png");
    expect(r.ok).toBe(true);
    expect(admin.removed).toEqual([]);
  });

  it("removeVehicleDocument removes a listed file", async () => {
    admin.rows.vehicles = { business_id: BIZ, documents: [{ path: `${BIZ}/${CAR}/mine.png`, label: "other" }] };
    await carDocs.removeVehicleDocument(CAR, `${BIZ}/${CAR}/mine.png`);
    expect(admin.removed).toEqual([[`${BIZ}/${CAR}/mine.png`]]);
  });

  it("removeClientDocument ignores a path that isn't listed on this client", async () => {
    admin.rows.clients = { business_id: BIZ, documents: [] };
    await clientDocs.removeClientDocument(CLIENT, "other-business/x/passport.png");
    expect(admin.removed).toEqual([]);
  });

  it("removeCarPhoto ignores another business's photo or logo URL", async () => {
    admin.rows.vehicles = { business_id: BIZ, photos: ["https://x/storage/v1/object/public/site/cars/" + CAR + "/a.png"] };
    await photos.removeCarPhoto(CAR, "https://x/storage/v1/object/public/site/logos/other-business.png");
    expect(admin.removed).toEqual([]);
    await photos.removeCarPhoto(CAR, "https://x/storage/v1/object/public/site/cars/" + CAR + "/a.png");
    expect(admin.removed).toEqual([[`cars/${CAR}/a.png`]]);
  });

  it("makeCoverPhoto refuses a URL that isn't one of this car's photos", async () => {
    admin.rows.vehicles = { business_id: BIZ, photos: ["https://x/own.png"] };
    const r = await photos.makeCoverPhoto(CAR, "https://evil.example/ad.png");
    expect(r.ok).toBe(false);
    expect(admin.ops.some((o) => o.op === "update")).toBe(false);
  });

  it("removeConditionPhoto ignores a file outside this rental's folder", async () => {
    admin.rows.rental_conditions = { id: "c1", photos: ["https://x/storage/v1/object/public/site/cars/x.png"] };
    await conditions.removeConditionPhoto(RENTAL, "pickup", "https://x/storage/v1/object/public/site/cars/x.png");
    expect(admin.removed).toEqual([]);
  });

  it("profile writes are pinned to the signed-in user and business from the guard", async () => {
    await profile.updateMyProfile({}, fd({ name: "A", user_id: "someone-else", business_id: "other" }));
    const eqs = admin.ops.filter((o) => o.table === "business_memberships" && o.op === "eq").map((o) => o.args);
    expect(eqs).toEqual([["business_id", BIZ], ["user_id", UID]]);
  });
});

describe("SEC-02 B — F-1 trusted-device helper is not a Server Action", () => {
  it("(auth)/actions.ts no longer exports trustCurrentDevice", () => {
    const src = readFileSync(fileURLToPath(new URL("../app/(auth)/actions.ts", import.meta.url)), "utf8");
    expect(src).not.toMatch(/export\s+(async\s+)?function\s+trustCurrentDevice/);
    expect(src).not.toMatch(/export\s*\{[^}]*trustCurrentDevice/);
  });

  it("device-trust.ts is a plain module (no \"use server\")", () => {
    const src = readFileSync(fileURLToPath(new URL("./device-trust.ts", import.meta.url)), "utf8");
    expect(src).not.toMatch(/^\s*["']use server["']/m);
  });
});

// ---------------------------------------------------------------------------
// QA (Teuta, 2026-12-05) — adversarial tests for #69. Threat model: a member
// of business A crafts the call, and (because RLS `members_access` is FOR ALL)
// may also have written arbitrary strings into their OWN record's
// `documents` / `photos` arrays via the REST API before calling the action.
describe("QA adversarial — #69 storage removal / cover can't be steered", () => {
  const OTHER_BIZ = "22222222-2222-4222-8222-222222222222";
  const OTHER_CAR = "44444444-4444-4444-8444-444444444444";
  const OTHER_RENTAL = "77777777-7777-4777-8777-777777777777";
  const PUB = "https://x.supabase.co/storage/v1/object/public/site/";

  beforeEach(() => {
    guard.mode = "allow";
  });

  // ---- vehicle documents (private bucket) ----
  it("vehicle doc: path from another business's folder, even if listed on own car → not removed", async () => {
    const p = `${OTHER_BIZ}/${OTHER_CAR}/licence.png`;
    admin.rows.vehicles = { business_id: BIZ, documents: [{ path: p, label: "other" }] };
    await carDocs.removeVehicleDocument(CAR, p);
    expect(admin.removed).toEqual([]);
  });

  it("vehicle doc: path of another car of the SAME business listed on this car → not removed", async () => {
    const p = `${BIZ}/${OTHER_CAR}/a.png`;
    admin.rows.vehicles = { business_id: BIZ, documents: [{ path: p, label: "other" }] };
    await carDocs.removeVehicleDocument(CAR, p);
    expect(admin.removed).toEqual([]);
  });

  it("vehicle doc: folder-prefix confusion (`<car>-x/`) → not removed", async () => {
    const p = `${BIZ}/${CAR}-x/a.png`;
    admin.rows.vehicles = { business_id: BIZ, documents: [{ path: p, label: "other" }] };
    await carDocs.removeVehicleDocument(CAR, p);
    expect(admin.removed).toEqual([]);
  });

  it("vehicle doc: assertOwns passed but the row really belongs to another business → refused, nothing removed", async () => {
    const p = `${BIZ}/${CAR}/a.png`;
    admin.rows.vehicles = { business_id: OTHER_BIZ, documents: [{ path: p, label: "other" }] };
    const r = await carDocs.removeVehicleDocument(CAR, p);
    expect(r.ok).toBe(false);
    expect(admin.removed).toEqual([]);
    expect(admin.ops.some((o) => o.op === "update")).toBe(false);
  });

  it("vehicle doc: non-string path → no removal, no crash leak", async () => {
    admin.rows.vehicles = { business_id: BIZ, documents: [{ path: `${BIZ}/${CAR}/a.png`, label: "other" }] };
    const r = await carDocs.removeVehicleDocument(CAR, { toString: () => `${BIZ}/${CAR}/a.png` } as any);
    expect(admin.removed).toEqual([]);
    expect(typeof r.ok).toBe("boolean");
  });

  // QA D-1 (P3, defence in depth): document removal has no ".." check, unlike
  // photos. A `..` path the member planted on their own record passes the
  // prefix test and reaches storage.remove(). Whether Supabase Storage
  // normalises it is NOT verified (needs live check); expected: never sent.
  it("D-1 vehicle doc: planted `../` path listed on own car is never sent to storage", async () => {
    const p = `${BIZ}/${CAR}/../../${OTHER_BIZ}/${OTHER_CAR}/licence.png`;
    admin.rows.vehicles = { business_id: BIZ, documents: [{ path: p, label: "other" }] };
    await carDocs.removeVehicleDocument(CAR, p);
    expect(admin.removed).toEqual([]);
  });

  it("D-1 client doc: planted `../` path listed on own client is never sent to storage", async () => {
    const p = `${BIZ}/${CLIENT}/../../${OTHER_BIZ}/x/passport.png`;
    admin.rows.clients = { business_id: BIZ, documents: [{ path: p, label: "id" }] };
    await clientDocs.removeClientDocument(CLIENT, p);
    expect(admin.removed).toEqual([]);
  });

  it("client doc: path from another business's folder listed on own client → not removed", async () => {
    const p = `${OTHER_BIZ}/${CLIENT}/passport.png`;
    admin.rows.clients = { business_id: BIZ, documents: [{ path: p, label: "id" }] };
    await clientDocs.removeClientDocument(CLIENT, p);
    expect(admin.removed).toEqual([]);
  });

  it("client doc: listed file in own folder → removed exactly that key", async () => {
    const p = `${BIZ}/${CLIENT}/passport.png`;
    admin.rows.clients = { business_id: BIZ, documents: [{ path: p, label: "id" }] };
    await clientDocs.removeClientDocument(CLIENT, p);
    expect(admin.removed).toEqual([[p]]);
  });

  // ---- car photos (shared public bucket) ----
  it("car photo: planted `../` URL listed on own car → not removed", async () => {
    const u = `${PUB}cars/${CAR}/../../logos/${OTHER_BIZ}.png`;
    admin.rows.vehicles = { business_id: BIZ, photos: [u] };
    await photos.removeCarPhoto(CAR, u);
    expect(admin.removed).toEqual([]);
  });

  it("car photo: another car's folder listed on own car → not removed", async () => {
    const u = `${PUB}cars/${OTHER_CAR}/a.png`;
    admin.rows.vehicles = { business_id: BIZ, photos: [u] };
    await photos.removeCarPhoto(CAR, u);
    expect(admin.removed).toEqual([]);
  });

  it("car photo: marker twice (first = foreign logo, fragment = own folder) → not removed", async () => {
    const u = `${PUB}logos/${OTHER_BIZ}.png#/object/public/site/cars/${CAR}/a.png`;
    admin.rows.vehicles = { business_id: BIZ, photos: [u] };
    await photos.removeCarPhoto(CAR, u);
    expect(admin.removed).toEqual([]);
  });

  it("car photo: URL-encoded traversal is passed as a literal key, never decoded", async () => {
    // Literal key `cars/<car>/%2e%2e/...` can only name an object inside the own
    // folder; storage-side decoding is NOT verified (needs live check).
    const u = `${PUB}cars/${CAR}/%2e%2e/%2e%2e/logos/${OTHER_BIZ}.png`;
    admin.rows.vehicles = { business_id: BIZ, photos: [u] };
    await photos.removeCarPhoto(CAR, u);
    expect(admin.removed).toEqual([[`cars/${CAR}/%2e%2e/%2e%2e/logos/${OTHER_BIZ}.png`]]);
    expect(admin.removed.flat().some((k) => k.includes(".."))).toBe(false);
  });

  it("car photo: query-string trick keeps the literal key inside the own folder", async () => {
    const u = `${PUB}cars/${CAR}/a.png?x=/object/public/site/logos/${OTHER_BIZ}.png`;
    admin.rows.vehicles = { business_id: BIZ, photos: [u] };
    await photos.removeCarPhoto(CAR, u);
    for (const k of admin.removed.flat()) expect(k.startsWith(`cars/${CAR}/`)).toBe(true);
  });

  it("car photo: real photo URL with an appended query string is not 'listed' → not removed", async () => {
    const real = `${PUB}cars/${CAR}/a.png`;
    admin.rows.vehicles = { business_id: BIZ, photos: [real] };
    await photos.removeCarPhoto(CAR, `${real}?download=1`);
    expect(admin.removed).toEqual([]);
  });

  // ---- cover photo ----
  it.each([
    ["prefix variant (query appended)", (u: string) => `${u}?v=2`],
    ["suffix truncated", (u: string) => u.slice(0, -1)],
    ["case variant", (u: string) => u.toUpperCase()],
    ["trailing space", (u: string) => `${u} `],
    ["fragment", (u: string) => `${u}#x`],
    ["different host same path", (u: string) => u.replace("x.supabase.co", "evil.example")],
    ["array wrapping a real URL", (u: string) => [u] as any],
  ])("makeCoverPhoto refuses %s of a real photo", async (_n, mut) => {
    const real = `${PUB}cars/${CAR}/a.png`;
    admin.rows.vehicles = { business_id: BIZ, photos: [`${PUB}cars/${CAR}/z.png`, real] };
    const r = await photos.makeCoverPhoto(CAR, mut(real));
    expect(r.ok).toBe(false);
    expect(admin.ops.some((o) => o.op === "update")).toBe(false);
  });

  it("makeCoverPhoto accepts an exact existing photo and only reorders", async () => {
    const a = `${PUB}cars/${CAR}/a.png`;
    const z = `${PUB}cars/${CAR}/z.png`;
    admin.rows.vehicles = { business_id: BIZ, photos: [z, a] };
    const r = await photos.makeCoverPhoto(CAR, a);
    expect(r).toMatchObject({ ok: true, photos: [a, z] });
  });

  // ---- condition photos ----
  it("condition photo: another rental's folder listed on this report → not removed", async () => {
    const u = `${PUB}conditions/${OTHER_RENTAL}/pickup/a.png`;
    admin.rows.rental_conditions = { id: "c1", photos: [u] };
    await conditions.removeConditionPhoto(RENTAL, "pickup", u);
    expect(admin.removed).toEqual([]);
  });

  it("condition photo: planted `../` URL → not removed", async () => {
    const u = `${PUB}conditions/${RENTAL}/pickup/../../../logos/${OTHER_BIZ}.png`;
    admin.rows.rental_conditions = { id: "c1", photos: [u] };
    await conditions.removeConditionPhoto(RENTAL, "pickup", u);
    expect(admin.removed).toEqual([]);
  });

  it("condition photo: not listed on the report → not removed", async () => {
    admin.rows.rental_conditions = { id: "c1", photos: [] };
    await conditions.removeConditionPhoto(RENTAL, "pickup", `${PUB}conditions/${RENTAL}/pickup/a.png`);
    expect(admin.removed).toEqual([]);
  });

  it("condition photo: listed own file → removed exactly that key", async () => {
    const u = `${PUB}conditions/${RENTAL}/pickup/a.png`;
    admin.rows.rental_conditions = { id: "c1", photos: [u] };
    await conditions.removeConditionPhoto(RENTAL, "pickup", u);
    expect(admin.removed).toEqual([[`conditions/${RENTAL}/pickup/a.png`]]);
  });

  it("condition photo: invalid phase is refused before the guard", async () => {
    const r = await conditions.removeConditionPhoto(RENTAL, "../x" as any, `${PUB}conditions/${RENTAL}/a.png`);
    expect(r.ok).toBe(false);
    expect(admin.created).toBe(0);
  });
});

describe("QA adversarial — guard errors are never swallowed into success", () => {
  it.each(RETURNING)("%s: CHECK_FAILED → not ok, no master key", async (_n, _c, call) => {
    guard.mode = "deny";
    guard.code = "CHECK_FAILED";
    const r = await call();
    expect(r.ok === true).toBe(false);
    expect(r.error).toBe(AUTHZ_ERROR_KEYS.CHECK_FAILED);
    expect(admin.created).toBe(0);
  });

  it.each(RETURNING.filter((r) => r[0] !== "createBusiness"))("%s: UNAUTHENTICATED → not ok, no master key", async (_n, _c, call) => {
    guard.mode = "deny";
    guard.code = "UNAUTHENTICATED";
    const r = await call();
    expect(r.ok === true).toBe(false);
    expect(admin.created).toBe(0);
  });
});
