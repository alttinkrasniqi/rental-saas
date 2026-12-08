// SEC-02 (ADR-0003 §4–7, PDR-0008, M1-step2-plan §4.2 D-6): the ONE pure
// authorization decision. No Next.js, no Supabase, no I/O — the server helper
// `src/lib/authorize.ts` loads the data and calls these functions.
//
// Rules (all fail closed):
// - The tenant comes from `resolveTenant`: every membership row of the user (no
//   `limit(1)`), with the `owner_id` fallback used only when there are none.
//   More than one business → "ambiguous" → refused everywhere (PRD AC8).
// - Owner role → every known capability. Unknown capability → refused, even for
//   the owner (a typo must never become "allowed").
// - "owner" / "manager" capabilities come from the role only; per-person
//   overrides are never consulted for them (PRD AC6, ADR-0003 §7).
// - Sections: per-person override → business role default → built-in default.
//   `calendar` is not a server section; Calendar = Rentals (PRD AC32).
// - Switches: parent section must be allowed AND the switch (override →
//   business role default → built-in default).
// - Malformed data (overrides not a plain object, non-boolean values, role
//   defaults not a list of rows) → refused.
// - Unknown role string → refused for everything except "member" / "self".

import {
  SECTIONS,
  SWITCHES,
  SWITCH_PARENT,
  ROLE_SECTION_DEFAULTS,
  ROLE_SWITCH_DEFAULTS,
  requiredPermissionForPath,
  type Section,
  type Switch,
} from "./permissions";

export { SECTIONS, SWITCHES, SWITCH_PARENT, type Section, type Switch };

export type Fixed =
  | "owner" //   owner only, never grantable
  | "manager" // owner or manager by role, never grantable (e.g. client archive)
  | "member" //  any member of the resolved business
  | "self"; //   signed-in user acting on their own account (no business needed)
export const FIXED = ["owner", "manager", "member", "self"] as const;

export type Capability = Section | Switch | Fixed;

export const CAPABILITIES: readonly Capability[] = [...SECTIONS, ...SWITCHES, ...FIXED];

export type AuthzCode =
  | "UNAUTHENTICATED"
  | "NO_BUSINESS"
  | "AMBIGUOUS_MEMBERSHIP"
  | "FORBIDDEN"
  | "OWNER_ONLY"
  | "NOT_FOUND"
  | "CHECK_FAILED";

export type Tenant =
  | { kind: "none" }
  | { kind: "ambiguous"; count: number }
  // The membership data could not be trusted (malformed rows) → refuse.
  | { kind: "invalid" }
  | { kind: "one"; businessId: string; role: string; overrides: unknown; viaOwnerFallback: boolean };

export type MembershipRow = { business_id: unknown; role: unknown; permissions?: unknown };

export type Decision =
  | { ok: true }
  | { ok: false; code: AuthzCode; reason?: "malformed_overrides" | "malformed_role_defaults" | "unknown_role" | "unknown_capability" };

const KNOWN_ROLES = new Set(["owner", "manager", "staff"]);
const SECTION_SET = new Set<string>(SECTIONS);
const SWITCH_SET = new Set<string>(SWITCHES);
const CAP_SET = new Set<string>(CAPABILITIES);

export function isCapability(x: unknown): x is Capability {
  return typeof x === "string" && CAP_SET.has(x);
}
export function isSection(x: unknown): x is Section {
  return typeof x === "string" && SECTION_SET.has(x);
}
export function isSwitch(x: unknown): x is Switch {
  return typeof x === "string" && SWITCH_SET.has(x);
}

function isPlainObject(x: unknown): x is Record<string, unknown> {
  if (x === null || typeof x !== "object" || Array.isArray(x)) return false;
  const proto = Object.getPrototypeOf(x);
  return proto === Object.prototype || proto === null;
}

function own(o: Record<string, unknown>, k: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, k);
}

// ---------------------------------------------------------------------------
// Tenant resolution

/**
 * One rule for "which business is this user acting in", shared by getBusiness(),
 * authorize() and (SEC-02 phase F) the middleware.
 *
 * @param memberships every `business_memberships` row of the user (no limit)
 * @param ownedBusinessIds ids of businesses with `owner_id = user` — used only
 *        when the user has no membership rows (pre-membership owners)
 */
export function resolveTenant(memberships: unknown, ownedBusinessIds: unknown): Tenant {
  if (!Array.isArray(memberships) || !Array.isArray(ownedBusinessIds)) return { kind: "invalid" };

  if (memberships.length > 0) {
    for (const m of memberships) {
      if (!isPlainObject(m) || typeof m.business_id !== "string" || m.business_id === "" || typeof m.role !== "string") {
        return { kind: "invalid" };
      }
    }
    const rows = memberships as { business_id: string; role: string; permissions?: unknown }[];
    const distinct = new Set(rows.map((r) => r.business_id));
    // Two rows for one business can't happen (unique constraint) — if it ever
    // does, the role is ambiguous too, so refuse rather than pick one.
    if (distinct.size > 1 || rows.length > 1) return { kind: "ambiguous", count: Math.max(distinct.size, rows.length) };
    const r = rows[0];
    return { kind: "one", businessId: r.business_id, role: r.role, overrides: r.permissions ?? null, viaOwnerFallback: false };
  }

  for (const id of ownedBusinessIds) if (typeof id !== "string" || id === "") return { kind: "invalid" };
  const owned = new Set(ownedBusinessIds as string[]);
  if (owned.size === 0) return { kind: "none" };
  if (owned.size > 1) return { kind: "ambiguous", count: owned.size };
  const [businessId] = Array.from(owned);
  return { kind: "one", businessId, role: "owner", overrides: null, viaOwnerFallback: true };
}

// ---------------------------------------------------------------------------
// Role defaults stored per business (`role_permissions` rows)

type ParsedRoleDefaults = { ok: true; byRole: Map<string, Record<string, unknown>> } | { ok: false };

/** Rows `{ role, permissions: { key: boolean } }`; null/undefined = none customised. */
export function parseStoredRoleDefaults(rows: unknown): ParsedRoleDefaults {
  const byRole = new Map<string, Record<string, unknown>>();
  if (rows === null || rows === undefined) return { ok: true, byRole };
  if (!Array.isArray(rows)) return { ok: false };
  for (const r of rows) {
    if (!isPlainObject(r) || typeof r.role !== "string") return { ok: false };
    if (!isPlainObject(r.permissions)) return { ok: false };
    if (byRole.has(r.role)) return { ok: false };
    byRole.set(r.role, r.permissions);
  }
  return { ok: true, byRole };
}

// Tri-state lookup: true / false / undefined (= not set here) / "malformed".
function lookup(map: Record<string, unknown> | null, key: string): boolean | undefined | "malformed" {
  if (!map || !own(map, key)) return undefined;
  const v = map[key];
  return typeof v === "boolean" ? v : "malformed";
}

// ---------------------------------------------------------------------------
// The decision

/**
 * Is the resolved tenant allowed `cap`?
 * @param roleDefaults the business's `role_permissions` rows (raw), or null
 */
export function decide(t: Tenant, cap: Capability, roleDefaults: unknown): Decision {
  if (!isCapability(cap)) return { ok: false, code: "FORBIDDEN", reason: "unknown_capability" };
  if (!t || typeof t !== "object") return { ok: false, code: "CHECK_FAILED" };

  if (t.kind === "invalid") return { ok: false, code: "CHECK_FAILED" };
  if (t.kind === "ambiguous") return { ok: false, code: "AMBIGUOUS_MEMBERSHIP" };
  if (t.kind === "none") return cap === "self" ? { ok: true } : { ok: false, code: "NO_BUSINESS" };

  if (cap === "self" || cap === "member") return { ok: true };

  const role = t.role;
  if (role === "owner") return { ok: true };
  if (cap === "owner") return { ok: false, code: "OWNER_ONLY" };
  if (!KNOWN_ROLES.has(role)) return { ok: false, code: "FORBIDDEN", reason: "unknown_role" };
  if (cap === "manager") return role === "manager" ? { ok: true } : { ok: false, code: "FORBIDDEN" };

  // manager / staff: section or switch.
  let overrides: Record<string, unknown> | null = null;
  if (t.overrides !== null && t.overrides !== undefined) {
    if (!isPlainObject(t.overrides)) return { ok: false, code: "FORBIDDEN", reason: "malformed_overrides" };
    overrides = t.overrides;
  }
  const parsed = parseStoredRoleDefaults(roleDefaults);
  if (!parsed.ok) return { ok: false, code: "FORBIDDEN", reason: "malformed_role_defaults" };
  const stored = parsed.byRole.get(role) ?? null;
  const r = role as "manager" | "staff";

  const sectionAllowed = (s: Section): Decision => {
    const o = lookup(overrides, s);
    if (o === "malformed") return { ok: false, code: "FORBIDDEN", reason: "malformed_overrides" };
    if (o !== undefined) return o ? { ok: true } : { ok: false, code: "FORBIDDEN" };
    if (stored) {
      // A customised role row is a complete list for sections (today's
      // behaviour, PRD AC32): a section missing from it is off.
      const d = lookup(stored, s);
      if (d === "malformed") return { ok: false, code: "FORBIDDEN", reason: "malformed_role_defaults" };
      return d === true ? { ok: true } : { ok: false, code: "FORBIDDEN" };
    }
    return ROLE_SECTION_DEFAULTS[r].includes(s) ? { ok: true } : { ok: false, code: "FORBIDDEN" };
  };

  if (isSection(cap)) return sectionAllowed(cap);

  // Switch: parent first.
  const parent = sectionAllowed(SWITCH_PARENT[cap as Switch]);
  if (!parent.ok) return parent;
  const o = lookup(overrides, cap);
  if (o === "malformed") return { ok: false, code: "FORBIDDEN", reason: "malformed_overrides" };
  if (o !== undefined) return o ? { ok: true } : { ok: false, code: "FORBIDDEN" };
  // Stored role rows predate the switches, so a missing switch key falls
  // through to the built-in default (the six switches start at the role defaults).
  const d = lookup(stored, cap);
  if (d === "malformed") return { ok: false, code: "FORBIDDEN", reason: "malformed_role_defaults" };
  if (d !== undefined) return d ? { ok: true } : { ok: false, code: "FORBIDDEN" };
  return ROLE_SWITCH_DEFAULTS[r].includes(cap as Switch) ? { ok: true } : { ok: false, code: "FORBIDDEN" };
}

/**
 * Any-of: allowed if at least one capability is allowed. On refusal, returns the
 * most useful code: tenant-level codes first, then FORBIDDEN over OWNER_ONLY
 * (when something non-owner was also acceptable, "ask the owner" is the truth).
 */
export function decideAny(t: Tenant, caps: readonly Capability[], roleDefaults: unknown): Decision {
  if (!Array.isArray(caps) || caps.length === 0) return { ok: false, code: "FORBIDDEN", reason: "unknown_capability" };
  const denials: Extract<Decision, { ok: false }>[] = [];
  for (const c of caps) {
    const d = decide(t, c, roleDefaults);
    if (d.ok) return d;
    denials.push(d);
  }
  const order: AuthzCode[] = ["UNAUTHENTICATED", "AMBIGUOUS_MEMBERSHIP", "NO_BUSINESS", "CHECK_FAILED", "FORBIDDEN", "OWNER_ONLY", "NOT_FOUND"];
  denials.sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code));
  return denials[0];
}

// ---------------------------------------------------------------------------
// Page navigation (SEC-02 phase F, ADR-0003 §5): the session proxy asks the
// SAME question as authorize(), so a page opens exactly when its actions would
// be allowed.

/**
 * The capability a back-office path needs, or null when the path is not a
 * gated section (dashboard, profile, …; the page/action checks itself).
 * Same path table as the nav (`requiredPermissionForPath`); `calendar` maps to
 * `rentals` because Calendar = Rentals on the server (PRD AC32).
 */
export function capabilityForPath(path: string): Capability | null {
  if (typeof path !== "string") return null;
  const p = requiredPermissionForPath(path);
  if (p === null) return null;
  if (p === "calendar") return "rentals";
  return p; // "owner", "manager" (SEC-06: /activity) or a Section
}

export type PathAccess =
  | { allow: true }
  // `to` is always a page the proxy never gates, so a refusal can't loop:
  // /onboarding for "no business yet", /dashboard otherwise (the app layout
  // there shows the "linked to more than one business" / "couldn't check"
  // message when the tenant itself is the problem).
  | { allow: false; code: AuthzCode; to: "/dashboard" | "/onboarding" };

/** Pure: may this tenant open `path`? Fails closed. */
export function decidePath(path: string, t: Tenant, roleDefaults: unknown): PathAccess {
  const cap = capabilityForPath(path);
  if (cap === null) return { allow: true };
  const d = decide(t, cap, roleDefaults);
  if (d.ok) return { allow: true };
  return { allow: false, code: d.code, to: d.code === "NO_BUSINESS" ? "/onboarding" : "/dashboard" };
}
