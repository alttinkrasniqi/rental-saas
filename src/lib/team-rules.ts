// SEC-02 phase C (PRD M1-01 AC6, AC9, AC29; PDR-0008 "Owner-only — never
// grantable", D7): pure rules for the Team actions. No Next.js, no Supabase.
//
// - Access maps (per-person overrides and role defaults) may only hold the
//   grantable keys: the Team-screen sections (PERMISSIONS, incl. legacy
//   `calendar`) and the six switches. Anything else in a submitted form —
//   "team", "export", "owner", "iban", a typo — refuses the whole save
//   (AC6: "refused and nothing is saved"). Stored junk is never carried over.
// - An owner membership is never changed or removed from the Team actions; when
//   it is the only owner the refusal is AC9 "A business needs at least one owner."
// - Every change is logged with before → after (AC29): `accessDiff` keeps only
//   the keys that changed.
import { PERMISSIONS, SWITCHES } from "./permissions";

export const GRANTABLE_KEYS: readonly string[] = [...PERMISSIONS, ...SWITCHES];
const GRANTABLE: ReadonlySet<string> = new Set(GRANTABLE_KEYS);
const SECTION_KEYS: ReadonlySet<string> = new Set<string>(PERMISSIONS);
const SWITCH_KEYS: ReadonlySet<string> = new Set<string>(SWITCHES);

export type AccessMap = Record<string, boolean>;

/** Owner-only items named in PDR-0008 — listed so the audit row says what was attempted. */
export const OWNER_ONLY_KEYS: readonly string[] = [
  "owner", "team", "export", "identity", "iban", "billing", "subscription", "manager", "member", "self",
];

export type ParsedAccessForm =
  | { ok: true; sections: AccessMap; switches: AccessMap }
  | { ok: false; rejected: string[] };

/**
 * Reads `<prefix><key>` checkboxes from a submitted form.
 * Sections: every PERMISSIONS key, checked = "on" → true, absent → false (as the form always sends all of them).
 * Switches: only when present ("on" → true, anything else → false); absent = keep what is stored.
 * Any other `<prefix>*` field → refused, nothing saved.
 */
export function parseAccessForm(entries: Iterable<[string, unknown]>, prefix: string): ParsedAccessForm {
  const sections: AccessMap = {};
  const switches: AccessMap = {};
  const rejected: string[] = [];
  const seen = new Map<string, unknown>();
  for (const [name, value] of entries) {
    if (typeof name !== "string" || !name.startsWith(prefix)) continue;
    const key = name.slice(prefix.length);
    if (!GRANTABLE.has(key)) {
      rejected.push(key);
      continue;
    }
    seen.set(key, value);
  }
  if (rejected.length > 0) return { ok: false, rejected };
  for (const k of PERMISSIONS) sections[k] = seen.get(k) === "on";
  for (const k of SWITCHES) if (seen.has(k)) switches[k] = seen.get(k) === "on";
  return { ok: true, sections, switches };
}

/** Only well-formed stored switch values survive (owner-only or unknown keys are dropped). */
export function storedSwitches(stored: unknown): AccessMap {
  const out: AccessMap = {};
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return out;
  for (const k of SWITCHES) {
    if (Object.prototype.hasOwnProperty.call(stored, k)) {
      const v = (stored as Record<string, unknown>)[k];
      if (typeof v === "boolean") out[k] = v;
    }
  }
  return out;
}

/** New map to store: sections from the form, switches = stored (valid) overlaid with submitted ones. */
export function buildAccessMap(parsed: { sections: AccessMap; switches: AccessMap }, stored: unknown): AccessMap {
  const out: AccessMap = { ...parsed.sections, ...storedSwitches(stored), ...parsed.switches };
  // Defensive: never store anything outside the whitelist.
  for (const k of Object.keys(out)) if (!SECTION_KEYS.has(k) && !SWITCH_KEYS.has(k)) delete out[k];
  return out;
}

/** Keys whose value differs (missing counts as undefined). For the AC29 before → after log. */
export function accessDiff(before: unknown, after: AccessMap): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const b = before && typeof before === "object" && !Array.isArray(before) ? (before as Record<string, unknown>) : {};
  const keys = new Set([...Object.keys(b), ...Object.keys(after)]);
  const outB: Record<string, unknown> = {};
  const outA: Record<string, unknown> = {};
  for (const k of keys) {
    const vb = Object.prototype.hasOwnProperty.call(b, k) ? b[k] : null;
    const va = Object.prototype.hasOwnProperty.call(after, k) ? after[k] : null;
    if (vb !== va) {
      outB[k] = vb;
      outA[k] = va;
    }
  }
  return { before: outB, after: outA };
}

export type MemberChange = "ok" | "not_found" | "last_owner" | "owner_member";

/**
 * May the Team actions change / remove this membership?
 * @param target the membership row (already pinned to the caller's business), or null
 * @param ownerCount owner memberships in the business
 */
export function checkMemberChange(target: { role?: unknown } | null | undefined, ownerCount: number): MemberChange {
  if (!target || typeof target !== "object") return "not_found";
  if (target.role === "owner") return ownerCount <= 1 ? "last_owner" : "owner_member";
  if (target.role !== "manager" && target.role !== "staff") return "not_found";
  return "ok";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(x: unknown): x is string {
  return typeof x === "string" && UUID_RE.test(x);
}
