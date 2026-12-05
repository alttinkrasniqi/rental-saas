// SEC-02 phase C — pure Team rules (PRD M1-01 AC6, AC9, AC29).
import { describe, expect, it } from "vitest";
import { PERMISSIONS, SWITCHES } from "./permissions";
import { OWNER_ONLY_KEYS, accessDiff, buildAccessMap, checkMemberChange, isUuid, parseAccessForm, storedSwitches } from "./team-rules";

const form = (o: Record<string, string>) => Object.entries(o) as [string, unknown][];

describe("parseAccessForm — only grantable keys (AC6)", () => {
  it("reads every section; absent = off; ignores other fields", () => {
    const r = parseAccessForm(form({ membership_id: "x", perm_rentals: "on", perm_clients: "on", $ACTION_ID_1: "" }), "perm_");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.sections).sort()).toEqual([...PERMISSIONS].sort());
    expect(r.sections.rentals).toBe(true);
    expect(r.sections.cars).toBe(false);
    expect(r.switches).toEqual({});
  });

  it.each(OWNER_ONLY_KEYS)("owner-only key perm_%s → refused, nothing to save", (k) => {
    const r = parseAccessForm(form({ perm_rentals: "on", [`perm_${k}`]: "on" }), "perm_");
    expect(r).toEqual({ ok: false, rejected: [k] });
  });

  it.each(["__proto__", "constructor", "Rentals", "rentals ", "", "finance.read"])("unknown key %j → refused", (k) => {
    expect(parseAccessForm(form({ [`perm_${k}`]: "on" }), "perm_").ok).toBe(false);
  });

  it("switches only when sent: on → true, anything else → false", () => {
    const r = parseAccessForm(form({ "perm_payments.refund": "on", "perm_pricing.override": "off" }), "perm_");
    expect(r.ok && r.switches).toEqual({ "payments.refund": true, "pricing.override": false });
  });

  it("role-default prefixes are independent (m_ / s_)", () => {
    const entries = form({ m_cars: "on", s_rentals: "on", s_team: "on" });
    expect(parseAccessForm(entries, "m_").ok).toBe(true);
    expect(parseAccessForm(entries, "s_")).toEqual({ ok: false, rejected: ["team"] });
  });
});

describe("buildAccessMap / storedSwitches — stored junk is never carried over", () => {
  it("keeps valid stored switch overrides, drops owner-only and malformed stored keys", () => {
    const stored = { team: true, export: true, owner: true, "payments.refund": true, "rentals.void": "true", rentals: false };
    const parsed = parseAccessForm(form({ perm_rentals: "on" }), "perm_");
    if (!parsed.ok) throw new Error("parse");
    const out = buildAccessMap(parsed, stored);
    expect(out["payments.refund"]).toBe(true);
    expect(out).not.toHaveProperty("team");
    expect(out).not.toHaveProperty("export");
    expect(out).not.toHaveProperty("owner");
    expect(out).not.toHaveProperty("rentals.void");
    expect(out.rentals).toBe(true);
    for (const k of Object.keys(out)) expect([...PERMISSIONS, ...SWITCHES]).toContain(k);
  });

  it("submitted switch wins over stored", () => {
    const parsed = parseAccessForm(form({ "perm_payments.refund": "off" }), "perm_");
    if (!parsed.ok) throw new Error("parse");
    expect(buildAccessMap(parsed, { "payments.refund": true })["payments.refund"]).toBe(false);
  });

  it.each([null, undefined, "x", [true], 3])("non-object stored %j → no switches", (v) => {
    expect(storedSwitches(v)).toEqual({});
  });
});

describe("accessDiff — before → after for the activity log (AC29)", () => {
  it("lists only changed keys; missing = null", () => {
    expect(accessDiff({ rentals: true, cars: false }, { rentals: true, cars: true, finance: false })).toEqual({
      before: { cars: false, finance: null },
      after: { cars: true, finance: false },
    });
  });
  it("no change → empty", () => {
    expect(accessDiff({ rentals: true }, { rentals: true })).toEqual({ before: {}, after: {} });
  });
  it("stored junk that is dropped shows as removed", () => {
    expect(accessDiff({ team: true }, {})).toEqual({ before: { team: true }, after: { team: null } });
  });
});

describe("checkMemberChange — last-owner rule (AC9)", () => {
  it("the only owner → last_owner", () => expect(checkMemberChange({ role: "owner" }, 1)).toBe("last_owner"));
  it("an owner when the count query found none → still last_owner (fail closed)", () => expect(checkMemberChange({ role: "owner" }, 0)).toBe("last_owner"));
  it("one of several owners → still refused (owner_member)", () => expect(checkMemberChange({ role: "owner" }, 2)).toBe("owner_member"));
  it("manager / staff → ok", () => {
    expect(checkMemberChange({ role: "manager" }, 1)).toBe("ok");
    expect(checkMemberChange({ role: "staff" }, 1)).toBe("ok");
  });
  it.each([null, undefined, {}, { role: "Owner" }, { role: "admin" }])("missing/odd row %j → not_found", (t) => {
    expect(checkMemberChange(t as any, 1)).toBe("not_found");
  });
});

describe("isUuid", () => {
  it("accepts a uuid, refuses anything else", () => {
    expect(isUuid("11111111-1111-4111-8111-111111111111")).toBe(true);
    for (const x of ["m1", "", null, 1, "11111111-1111-4111-8111-111111111111 or 1=1"]) expect(isUuid(x)).toBe(false);
  });
});
