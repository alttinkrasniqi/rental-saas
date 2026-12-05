// SEC-02 phase A — the authorization matrix (PDR-0008) as an explicit oracle.
// The expected tables below are written out by hand from PDR-0008, NOT derived
// from permissions.ts, so a drift in the built-in defaults fails here.
import { describe, expect, it } from "vitest";
import {
  CAPABILITIES,
  SECTIONS,
  SWITCHES,
  SWITCH_PARENT,
  decide,
  decideAny,
  resolveTenant,
  type Capability,
  type Section,
  type Tenant,
} from "./authz";
import { hasPermission, parseRoleDefaults, PERMISSIONS } from "./permissions";

const BIZ = "11111111-1111-1111-1111-111111111111";
const BIZ2 = "22222222-2222-2222-2222-222222222222";

const tenant = (role: string, overrides: unknown = null): Tenant => ({
  kind: "one",
  businessId: BIZ,
  role,
  overrides,
  viaOwnerFallback: false,
});

const allowed = (t: Tenant, cap: Capability, rd: unknown = null) => decide(t, cap, rd).ok;

// ---------------------------------------------------------------------------
// The oracle: PDR-0008 default matrix (role → capability → allowed)
const T = true;
const F = false;
const EXPECTED: Record<"owner" | "manager" | "staff", Record<Capability, boolean>> = {
  owner: {
    rentals: T, clients: T, cars: T, marketing: T, finance: T, website: T, settings: T,
    "payments.record": T, "payments.refund": T, "pricing.override": T, "rentals.void": T, "requests.decide": T, "finance.write": T,
    owner: T, manager: T, member: T, self: T,
  },
  manager: {
    rentals: T, clients: T, cars: T, marketing: T, finance: T, website: T, settings: T,
    "payments.record": T, "payments.refund": T, "pricing.override": T, "rentals.void": T, "requests.decide": T, "finance.write": T,
    owner: F, manager: T, member: T, self: T,
  },
  // "staff" in the database = "Rental agent" on screen.
  staff: {
    rentals: T, clients: T, cars: F, marketing: F, finance: F, website: F, settings: F,
    "payments.record": T, "payments.refund": F, "pricing.override": F, "rentals.void": F, "requests.decide": T, "finance.write": F,
    owner: F, manager: F, member: T, self: T,
  },
};

const ROLES = ["owner", "manager", "staff"] as const;

describe("capability list", () => {
  it("has exactly 7 sections, 6 switches and 4 fixed capabilities (17)", () => {
    expect(SECTIONS).toHaveLength(7);
    expect(SWITCHES).toHaveLength(6);
    expect(CAPABILITIES).toHaveLength(17);
    expect(new Set(CAPABILITIES).size).toBe(17);
    expect(SECTIONS).not.toContain("calendar");
  });
  it("oracle covers every capability for every role", () => {
    for (const r of ROLES) expect(Object.keys(EXPECTED[r]).sort()).toEqual([...CAPABILITIES].sort());
  });
  it("switch parents match PDR-0008", () => {
    expect(SWITCH_PARENT).toEqual({
      "payments.record": "rentals", "payments.refund": "rentals", "pricing.override": "rentals",
      "rentals.void": "rentals", "requests.decide": "rentals", "finance.write": "finance",
    });
  });
});

describe("default matrix (no overrides, no customised role defaults)", () => {
  for (const role of ROLES) {
    for (const cap of CAPABILITIES) {
      it(`${role} × ${cap} → ${EXPECTED[role][cap] ? "allowed" : "refused"}`, () => {
        const d = decide(tenant(role), cap, null);
        expect(d.ok).toBe(EXPECTED[role][cap]);
        if (!d.ok) expect(d.code).toBe(cap === "owner" ? "OWNER_ONLY" : "FORBIDDEN");
      });
    }
  }
  it("an empty role-defaults list behaves like none", () => {
    for (const role of ROLES) for (const cap of CAPABILITIES) expect(allowed(tenant(role), cap, [])).toBe(EXPECTED[role][cap]);
  });
  it("owner via owner_id fallback is a full owner", () => {
    const t = resolveTenant([], [BIZ]);
    for (const cap of CAPABILITIES) expect(allowed(t, cap)).toBe(true);
  });
});

describe("unknown role → only member/self", () => {
  for (const role of ["accountant", "", "Owner", "OWNER", "admin", "staff "]) {
    it(`role ${JSON.stringify(role)}`, () => {
      for (const cap of CAPABILITIES) {
        const d = decide(tenant(role, { rentals: true, "payments.refund": true }), cap, null);
        expect(d.ok).toBe(cap === "member" || cap === "self");
        if (!d.ok) expect(d.code).toBe(cap === "owner" ? "OWNER_ONLY" : "FORBIDDEN");
      }
    });
  }
  it("non-string role from a corrupt row is refused", () => {
    expect(allowed({ kind: "one", businessId: BIZ, role: 42 as any, overrides: null, viaOwnerFallback: false }, "rentals")).toBe(false);
  });
});

describe("per-person overrides on sections", () => {
  for (const role of ["manager", "staff"] as const) {
    for (const s of SECTIONS) {
      it(`${role}: grant/revoke/malformed ${s}`, () => {
        expect(allowed(tenant(role, { [s]: true }), s)).toBe(true);
        expect(allowed(tenant(role, { [s]: false }), s)).toBe(false);
        for (const bad of ["true", 1, 0, null, {}, []]) {
          const d = decide(tenant(role, { [s]: bad }), s, null);
          expect(d.ok).toBe(false);
          expect(d.ok ? null : d.reason).toBe("malformed_overrides");
        }
      });
    }
  }
  it("an override on one section does not change the others", () => {
    for (const s of SECTIONS) {
      for (const other of SECTIONS) {
        if (other === s) continue;
        expect(allowed(tenant("staff", { [s]: !EXPECTED.staff[s] }), other)).toBe(EXPECTED.staff[other]);
      }
    }
  });
  it("owner is never limited by overrides (even revoking or malformed ones)", () => {
    for (const ov of [{ rentals: false, finance: false, "finance.write": false }, "garbage", [], { rentals: "no" }]) {
      for (const cap of CAPABILITIES) expect(allowed(tenant("owner", ov), cap)).toBe(true);
    }
  });
});

describe("per-person overrides on switches", () => {
  for (const role of ["manager", "staff"] as const) {
    for (const sw of SWITCHES) {
      it(`${role}: ${sw} needs its parent section`, () => {
        const parent = SWITCH_PARENT[sw];
        const parentDefault = EXPECTED[role][parent];
        // grant without touching the parent: allowed only if parent is on by default
        expect(allowed(tenant(role, { [sw]: true }), sw)).toBe(parentDefault);
        // grant with parent explicitly on
        expect(allowed(tenant(role, { [sw]: true, [parent]: true }), sw)).toBe(true);
        // grant with parent off → refused
        expect(allowed(tenant(role, { [sw]: true, [parent]: false }), sw)).toBe(false);
        // revoke → refused even with parent on
        expect(allowed(tenant(role, { [sw]: false, [parent]: true }), sw)).toBe(false);
        // malformed value → refused
        expect(allowed(tenant(role, { [sw]: "yes", [parent]: true }), sw)).toBe(false);
        // no switch key, parent on → built-in default
        // (the built-in switch default; for these roles it equals the default matrix)
        expect(allowed(tenant(role, { [parent]: true }), sw)).toBe(EXPECTED[role][sw]);
      });
    }
  }
  it("agent granted finance + finance.write may write finance", () => {
    expect(allowed(tenant("staff", { finance: true, "finance.write": true }), "finance.write")).toBe(true);
    // finance section alone does not give the switch (agent default is off)
    expect(allowed(tenant("staff", { finance: true }), "finance.write")).toBe(false);
  });
  it("agent with rentals off loses every rentals switch, even payments.record", () => {
    for (const sw of SWITCHES.filter((s) => SWITCH_PARENT[s] === "rentals")) {
      expect(allowed(tenant("staff", { rentals: false }), sw)).toBe(false);
    }
  });
});

describe("owner-only and fixed capabilities are never grantable", () => {
  const crafted = {
    owner: true, manager: true, team: true, export: true, identity: true, billing: true, settings: true,
    rentals: true, clients: true, cars: true, marketing: true, finance: true, website: true,
    "payments.record": true, "payments.refund": true, "pricing.override": true, "rentals.void": true,
    "requests.decide": true, "finance.write": true,
  };
  it("manager with every override still cannot do owner-only", () => {
    const d = decide(tenant("manager", crafted), "owner", null);
    expect(d).toEqual({ ok: false, code: "OWNER_ONLY" });
  });
  it("agent with every override cannot do owner-only nor manager-fixed", () => {
    expect(decide(tenant("staff", crafted), "owner", null)).toEqual({ ok: false, code: "OWNER_ONLY" });
    expect(decide(tenant("staff", crafted), "manager", null)).toEqual({ ok: false, code: "FORBIDDEN" });
  });
  it("customised role defaults cannot grant owner/manager either", () => {
    const rd = [{ role: "staff", permissions: { owner: true, manager: true } }, { role: "manager", permissions: { owner: true } }];
    expect(allowed(tenant("staff"), "owner", rd)).toBe(false);
    expect(allowed(tenant("staff"), "manager", rd)).toBe(false);
    expect(allowed(tenant("manager"), "owner", rd)).toBe(false);
  });
  it("a manager revoked everything still is a manager for fixed items", () => {
    const allOff = Object.fromEntries([...SECTIONS, ...SWITCHES].map((k) => [k, false]));
    expect(allowed(tenant("manager", allOff), "manager")).toBe(true);
    expect(allowed(tenant("manager", allOff), "member")).toBe(true);
    for (const k of [...SECTIONS, ...SWITCHES]) expect(allowed(tenant("manager", allOff), k)).toBe(false);
  });
});

describe("calendar merges into rentals (PRD AC32)", () => {
  it("a calendar override is ignored; rentals decides", () => {
    expect(allowed(tenant("staff", { calendar: false }), "rentals")).toBe(true);
    expect(allowed(tenant("staff", { calendar: true, rentals: false }), "rentals")).toBe(false);
  });
  it("calendar is not a capability", () => {
    expect(decide(tenant("owner"), "calendar" as Capability, null)).toEqual({ ok: false, code: "FORBIDDEN", reason: "unknown_capability" });
  });
});

describe("customised business role defaults (role_permissions rows)", () => {
  it("a stored row is a complete section list (missing section = off)", () => {
    const rd = [{ role: "staff", permissions: { rentals: true, calendar: true, cars: true } }];
    expect(allowed(tenant("staff"), "rentals", rd)).toBe(true);
    expect(allowed(tenant("staff"), "cars", rd)).toBe(true);
    expect(allowed(tenant("staff"), "clients", rd)).toBe(false);
    expect(allowed(tenant("staff"), "finance", rd)).toBe(false);
  });
  it("switches missing from a stored row fall back to built-in defaults", () => {
    const rd = [{ role: "staff", permissions: { rentals: true, clients: true } }];
    expect(allowed(tenant("staff"), "payments.record", rd)).toBe(true);
    expect(allowed(tenant("staff"), "requests.decide", rd)).toBe(true);
    expect(allowed(tenant("staff"), "payments.refund", rd)).toBe(false);
  });
  it("a stored switch value applies; a per-person override still wins", () => {
    const rd = [{ role: "staff", permissions: { rentals: true, "payments.refund": true, "payments.record": false } }];
    expect(allowed(tenant("staff"), "payments.refund", rd)).toBe(true);
    expect(allowed(tenant("staff"), "payments.record", rd)).toBe(false);
    expect(allowed(tenant("staff", { "payments.refund": false }), "payments.refund", rd)).toBe(false);
    expect(allowed(tenant("staff", { "payments.record": true }), "payments.record", rd)).toBe(true);
  });
  it("a row for the other role does not apply", () => {
    const rd = [{ role: "manager", permissions: { rentals: true } }];
    for (const cap of CAPABILITIES) expect(allowed(tenant("staff"), cap, rd)).toBe(EXPECTED.staff[cap]);
    expect(allowed(tenant("manager"), "finance", rd)).toBe(false);
    expect(allowed(tenant("manager"), "finance.write", rd)).toBe(false);
  });
  it("per-person override beats a stored row for sections", () => {
    const rd = [{ role: "staff", permissions: { rentals: true } }];
    expect(allowed(tenant("staff", { clients: true }), "clients", rd)).toBe(true);
    expect(allowed(tenant("staff", { rentals: false }), "rentals", rd)).toBe(false);
  });
  it("malformed role defaults → refused for manager/staff, owner unaffected", () => {
    const bads: unknown[] = [
      "x", 5, {}, [null], [{ role: "staff" }], [{ role: "staff", permissions: [] }], [{ role: 1, permissions: {} }],
      [{ role: "staff", permissions: {} }, { role: "staff", permissions: {} }],
    ];
    for (const rd of bads) {
      const d = decide(tenant("staff"), "rentals", rd);
      expect(d.ok).toBe(false);
      expect(d.ok ? null : d.reason).toBe("malformed_role_defaults");
      expect(allowed(tenant("owner"), "finance.write", rd)).toBe(true);
      expect(allowed(tenant("staff"), "member", rd)).toBe(true);
    }
  });
  it("non-boolean value in a stored row → refused for that key", () => {
    const rd = [{ role: "staff", permissions: { rentals: "true", clients: true } }];
    expect(allowed(tenant("staff"), "rentals", rd)).toBe(false);
    expect(allowed(tenant("staff"), "clients", rd)).toBe(true);
  });
});

describe("fail closed on unknown or missing data", () => {
  it("malformed override container → refused for sections and switches", () => {
    for (const ov of ["x", 1, true, [], [true], new Date(), Object.create({ rentals: true })]) {
      for (const role of ["manager", "staff"]) {
        for (const k of [...SECTIONS, ...SWITCHES]) {
          const d = decide(tenant(role, ov), k, null);
          expect(d.ok).toBe(false);
        }
        expect(allowed(tenant(role, ov), "member")).toBe(true);
      }
    }
  });
  it("null/undefined overrides mean 'none'", () => {
    for (const cap of CAPABILITIES) {
      expect(allowed(tenant("staff", null), cap)).toBe(EXPECTED.staff[cap]);
      expect(allowed(tenant("staff", undefined), cap)).toBe(EXPECTED.staff[cap]);
    }
  });
  it("inherited (prototype) keys are not treated as overrides", () => {
    const ov = Object.create(null);
    expect(allowed(tenant("staff", ov), "rentals")).toBe(true);
    expect(allowed(tenant("staff", { toString: true } as any), "finance")).toBe(false);
  });
  it("unknown capability → refused even for the owner", () => {
    for (const cap of ["", "export", "team", "OWNER", "rentals ", "finance.read", undefined, null, 1]) {
      const d = decide(tenant("owner"), cap as any, null);
      expect(d).toEqual({ ok: false, code: "FORBIDDEN", reason: "unknown_capability" });
    }
  });
  it("missing/garbage tenant → CHECK_FAILED", () => {
    expect(decide(undefined as any, "member", null)).toEqual({ ok: false, code: "CHECK_FAILED" });
    expect(decide(null as any, "self", null)).toEqual({ ok: false, code: "CHECK_FAILED" });
    expect(decide({ kind: "invalid" }, "self", null)).toEqual({ ok: false, code: "CHECK_FAILED" });
  });
  it("no business → only self", () => {
    for (const cap of CAPABILITIES) {
      const d = decide({ kind: "none" }, cap, null);
      if (cap === "self") expect(d.ok).toBe(true);
      else expect(d).toEqual({ ok: false, code: "NO_BUSINESS" });
    }
  });
  it("ambiguous (two businesses) → refused for everything, including self", () => {
    for (const cap of CAPABILITIES) expect(decide({ kind: "ambiguous", count: 2 }, cap, null)).toEqual({ ok: false, code: "AMBIGUOUS_MEMBERSHIP" });
  });
});

describe("resolveTenant — one rule, no limit(1)", () => {
  it("no memberships and no owned business → none", () => {
    expect(resolveTenant([], [])).toEqual({ kind: "none" });
  });
  it("one membership → that business with its role and overrides", () => {
    expect(resolveTenant([{ business_id: BIZ, role: "staff", permissions: { finance: true } }], [])).toEqual({
      kind: "one", businessId: BIZ, role: "staff", overrides: { finance: true }, viaOwnerFallback: false,
    });
  });
  it("missing permissions → null overrides", () => {
    const t = resolveTenant([{ business_id: BIZ, role: "owner" }], []);
    expect(t).toMatchObject({ kind: "one", overrides: null });
  });
  it("membership wins over owner_id (fallback used only with no membership rows)", () => {
    expect(resolveTenant([{ business_id: BIZ, role: "staff", permissions: null }], [BIZ2])).toMatchObject({ kind: "one", businessId: BIZ, role: "staff" });
    expect(resolveTenant([{ business_id: BIZ, role: "staff", permissions: null }], [BIZ])).toMatchObject({ kind: "one", businessId: BIZ, role: "staff" });
  });
  it("two memberships in different businesses → ambiguous (PRD AC8)", () => {
    const rows = [
      { business_id: BIZ, role: "owner", permissions: null },
      { business_id: BIZ2, role: "staff", permissions: null },
    ];
    expect(resolveTenant(rows, [])).toEqual({ kind: "ambiguous", count: 2 });
    // order does not matter — no "first row wins"
    expect(resolveTenant([...rows].reverse(), [])).toEqual({ kind: "ambiguous", count: 2 });
  });
  it("two rows for the same business (should be impossible) → ambiguous, not 'pick one'", () => {
    const rows = [
      { business_id: BIZ, role: "owner", permissions: null },
      { business_id: BIZ, role: "staff", permissions: null },
    ];
    expect(resolveTenant(rows, []).kind).toBe("ambiguous");
  });
  it("owner fallback: one owned business → owner; two → ambiguous; duplicates collapse", () => {
    expect(resolveTenant([], [BIZ])).toEqual({ kind: "one", businessId: BIZ, role: "owner", overrides: null, viaOwnerFallback: true });
    expect(resolveTenant([], [BIZ, BIZ2])).toEqual({ kind: "ambiguous", count: 2 });
    expect(resolveTenant([], [BIZ, BIZ])).toMatchObject({ kind: "one", businessId: BIZ });
  });
  it("malformed input → invalid (→ CHECK_FAILED)", () => {
    for (const [m, o] of [
      [null, []], [[], null], [undefined, undefined], ["x", []],
      [[{ business_id: null, role: "owner" }], []],
      [[{ business_id: "", role: "owner" }], []],
      [[{ business_id: BIZ, role: null }], []],
      [[null], []],
      [[], [null]], [[], [""]], [[], [5]],
    ] as [unknown, unknown][]) {
      expect(resolveTenant(m, o)).toEqual({ kind: "invalid" });
    }
  });
});

describe("decideAny", () => {
  it("allowed if any capability is allowed", () => {
    expect(decideAny(tenant("staff"), ["cars", "clients"], null).ok).toBe(true);
    expect(decideAny(tenant("staff"), ["rentals", "clients", "cars"], null).ok).toBe(true);
  });
  it("prefers FORBIDDEN over OWNER_ONLY when something non-owner was acceptable", () => {
    expect(decideAny(tenant("staff"), ["owner", "finance.write"], null)).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(decideAny(tenant("staff"), ["owner"], null)).toEqual({ ok: false, code: "OWNER_ONLY" });
  });
  it("empty list or non-array → refused", () => {
    expect(decideAny(tenant("owner"), [], null).ok).toBe(false);
    expect(decideAny(tenant("owner"), "rentals" as any, null).ok).toBe(false);
  });
  it("tenant-level codes win", () => {
    expect(decideAny({ kind: "ambiguous", count: 2 }, ["rentals", "owner"], null)).toEqual({ ok: false, code: "AMBIGUOUS_MEMBERSHIP" });
  });
});

// ---------------------------------------------------------------------------
// Phase A promise: no behaviour change for today's users. For well-formed data
// the new section decision equals today's permissions.ts `hasPermission` (the
// function the middleware and nav use), for every role, section, a spread of
// per-person overrides and customised role defaults. (calendar excluded: it is
// merged into rentals by design, PRD AC32.)
describe("same answer as today's hasPermission for sections", () => {
  const sectionsOnly = SECTIONS as readonly Section[];
  const overrideSets: (Record<string, boolean> | null)[] = [
    null,
    {},
    ...sectionsOnly.map((s) => ({ [s]: true })),
    ...sectionsOnly.map((s) => ({ [s]: false })),
    Object.fromEntries(PERMISSIONS.map((k) => [k, true])),
    Object.fromEntries(PERMISSIONS.map((k) => [k, false])),
    { rentals: true, calendar: true, clients: true, cars: false, finance: true },
  ];
  const roleDefaultSets: ({ role: string; permissions: Record<string, boolean> }[] | null)[] = [
    null,
    [],
    [{ role: "staff", permissions: { rentals: true, calendar: true, clients: true } }],
    [{ role: "staff", permissions: { rentals: true, cars: true, finance: true } }],
    [{ role: "manager", permissions: { rentals: true, clients: true, cars: true } }],
    [
      { role: "manager", permissions: Object.fromEntries(PERMISSIONS.map((k) => [k, true])) },
      { role: "staff", permissions: Object.fromEntries(PERMISSIONS.map((k) => [k, false])) },
    ],
  ];
  it("matches across the whole grid", () => {
    let checked = 0;
    for (const role of ROLES) {
      for (const ov of overrideSets) {
        for (const rd of roleDefaultSets) {
          for (const s of sectionsOnly) {
            const legacy = hasPermission(role, ov, s, parseRoleDefaults(rd));
            expect({ role, ov, rd, s, ok: allowed(tenant(role, ov), s, rd) }).toEqual({ role, ov, rd, s, ok: legacy });
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(3 * overrideSets.length * roleDefaultSets.length * 7);
  });
});

// ---------------------------------------------------------------------------
// QA (independent, SEC-02 phase A review 2026-12-05): adversarial inputs.
describe("QA adversarial — authz", () => {
  it("prototype-ish capability names are refused, even for the owner", () => {
    for (const cap of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf", "prototype", "", "Owner", "RENTALS", " rentals"]) {
      for (const role of ["owner", "manager", "staff"]) {
        const d = decide(tenant(role), cap as any, null);
        expect({ cap, role, d }).toEqual({ cap, role, d: { ok: false, code: "FORBIDDEN", reason: "unknown_capability" } });
      }
    }
    expect(decideAny(tenant("owner"), ["__proto__" as any], null).ok).toBe(false);
  });

  it("JSON '__proto__' key in overrides cannot smuggle grants", () => {
    const ov = JSON.parse('{"__proto__": {"finance": true, "finance.write": true, "owner": true}}');
    expect(allowed(tenant("staff", ov), "finance")).toBe(false);
    expect(allowed(tenant("staff", ov), "finance.write")).toBe(false);
    expect(allowed(tenant("staff", ov), "owner")).toBe(false);
    // Its own allowed sections still behave as default.
    expect(allowed(tenant("staff", ov), "rentals")).toBe(true);
  });

  it("Object.prototype pollution does not grant anything", () => {
    const proto = Object.prototype as any;
    proto.finance = true;
    proto["payments.refund"] = true;
    try {
      expect(allowed(tenant("staff", {}), "finance")).toBe(false);
      expect(allowed(tenant("staff", {}), "payments.refund")).toBe(false);
      expect(allowed(tenant("staff", {}), "finance", [{ role: "staff", permissions: { rentals: true } }])).toBe(false);
    } finally {
      delete proto.finance;
      delete proto["payments.refund"];
    }
  });

  it("override containers of unexpected types are refused (fail closed); null-prototype object is accepted", () => {
    for (const ov of [[], ["finance"], '{"finance":true}', 1, true, new Map([["finance", true]]), new Date(), () => ({ finance: true })]) {
      expect(decide(tenant("staff", ov), "rentals", null)).toEqual({ ok: false, code: "FORBIDDEN", reason: "malformed_overrides" });
    }
    const npo = Object.assign(Object.create(null), { finance: true });
    expect(allowed(tenant("staff", npo), "finance")).toBe(true);
  });

  it("non-boolean override values on the asked key are refused (no truthy coercion)", () => {
    for (const v of ["true", 1, "1", null, {}, [], "yes"]) {
      expect(decide(tenant("staff", { finance: v }), "finance", null).ok).toBe(false);
      expect(decide(tenant("staff", { rentals: v }), "rentals", null).ok).toBe(false);
      // a malformed value on the parent section also blocks the switch
      expect(decide(tenant("staff", { rentals: v }), "payments.record", null).ok).toBe(false);
    }
  });

  it("owner/manager keys in overrides or role rows never grant owner/manager fixed items", () => {
    const ov = { owner: true, manager: true, self: false, member: false };
    expect(decide(tenant("staff", ov), "owner", null)).toEqual({ ok: false, code: "OWNER_ONLY" });
    expect(allowed(tenant("staff", ov), "manager")).toBe(false);
    expect(allowed(tenant("manager", ov), "owner")).toBe(false);
    // member/self cannot be revoked by an override either
    expect(allowed(tenant("staff", ov), "member")).toBe(true);
    expect(allowed(tenant("staff", ov), "self")).toBe(true);
  });

  it("a role_permissions row for 'owner' neither limits the owner nor affects staff", () => {
    const rd = [{ role: "owner", permissions: Object.fromEntries([...CAPABILITIES].map((c) => [c, false])) }];
    for (const cap of CAPABILITIES) expect(allowed(tenant("owner"), cap, rd)).toBe(true);
    expect(allowed(tenant("staff"), "rentals", rd)).toBe(true);
    expect(allowed(tenant("staff"), "finance", rd)).toBe(false);
    const rdGrant = [{ role: "owner", permissions: { finance: true, owner: true } }];
    expect(allowed(tenant("staff"), "finance", rdGrant)).toBe(false);
    expect(allowed(tenant("staff"), "owner", rdGrant)).toBe(false);
  });

  it("role strings that only look like 'owner' are unknown roles → refused", () => {
    for (const role of ["Owner", "OWNER", " owner", "owner ", "admin", "__proto__", "constructor"]) {
      expect(decide(tenant(role), "rentals", null)).toEqual({ ok: false, code: "FORBIDDEN", reason: "unknown_role" });
      expect(decide(tenant(role), "owner", null).ok).toBe(false);
      expect(allowed(tenant(role), "member")).toBe(true);
    }
  });

  it("duplicate role rows for the same role → refused for that business's non-owners (no 'last wins')", () => {
    const rd = [
      { role: "staff", permissions: { rentals: true } },
      { role: "staff", permissions: { rentals: true, finance: true } },
    ];
    expect(decide(tenant("staff"), "rentals", rd)).toEqual({ ok: false, code: "FORBIDDEN", reason: "malformed_role_defaults" });
    expect(allowed(tenant("owner"), "rentals", rd)).toBe(true);
  });

  it("resolveTenant: membership rows with wrong types / null query data → invalid → CHECK_FAILED", () => {
    for (const ms of [null, undefined, "x", [null], [{ business_id: 7, role: "owner" }], [{ business_id: BIZ, role: null }], [{ business_id: "", role: "owner" }], [[BIZ, "owner"]]]) {
      const t = resolveTenant(ms, []);
      expect(t.kind).toBe("invalid");
      expect(decide(t, "self", null)).toEqual({ ok: false, code: "CHECK_FAILED" });
    }
    for (const owned of [[null], [BIZ, 5], [""], null]) {
      expect(resolveTenant([], owned).kind).toBe("invalid");
    }
    // A membership row claiming role "owner" for business A while the user owns B via owner_id → A only (membership wins).
    expect(resolveTenant([{ business_id: BIZ, role: "staff" }], [BIZ2])).toMatchObject({ kind: "one", businessId: BIZ, role: "staff", viaOwnerFallback: false });
  });
});
