// Portable extras/fees logic (2.H.6) — no Next/React imports so it can be
// reused server- and client-side. An "extra" is an optional charge added on top
// of the rental price: extra driver, delivery, cleaning, child seat, etc.

export type ExtraKind = "flat" | "per_day";

// A catalog entry the business configures in Settings.
export interface ExtraDef {
  id: string;
  name: string;
  kind: ExtraKind;
  unit_cents: number;
}

// A chosen extra, snapshotted onto a rental (survives later catalog edits).
export interface ExtraItem {
  name: string;
  kind: ExtraKind;
  unit_cents: number;
  qty: number;
  amount_cents: number;
}

export function extraAmount(kind: ExtraKind, unitCents: number, qty: number): number {
  const q = kind === "flat" ? Math.max(1, Math.round(qty || 1)) : Math.max(0, Math.round(qty || 0));
  return Math.max(0, Math.round((unitCents || 0) * q));
}

// How many units an extra defaults to when first ticked on a rental of `days`.
export function defaultQty(kind: ExtraKind, days: number): number {
  return kind === "per_day" ? Math.max(1, days || 1) : 1;
}

export function extrasSum(items: ExtraItem[] | null | undefined): number {
  if (!Array.isArray(items)) return 0;
  return items.reduce((s, x) => s + Math.max(0, Math.round(x?.amount_cents || 0)), 0);
}

// Normalize posted/stored extras: drop junk, recompute each amount so the total
// can always be trusted regardless of what the client sent.
export function sanitizeExtras(raw: unknown): ExtraItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ExtraItem[] = [];
  for (const r of raw as any[]) {
    const name = String(r?.name ?? "").trim();
    if (!name) continue;
    const kind: ExtraKind = r?.kind === "per_day" ? "per_day" : "flat";
    const unit = Math.max(0, Math.round(Number(r?.unit_cents) || 0));
    const qty = Math.max(0, Math.round(Number(r?.qty) || 0));
    const amount = extraAmount(kind, unit, qty);
    if (amount <= 0) continue;
    out.push({ name, kind, unit_cents: unit, qty, amount_cents: amount });
  }
  return out;
}

// SEC-02 E2 (known issue #52, #60): the server prices chosen extras from the
// business's OWN catalog. The form sends only `{ id, qty }` per extra (any name,
// kind or price it sends is ignored). An id that is not in the active catalog
// → not ok (the caller asks the user to reload), never silently dropped.
// The stored qty is the charged qty (a flat extra is at least 1 — #60).
export const MAX_EXTRA_QTY = 1000;

// The `extras_json` form field → its parsed value. Empty = no extras. Not JSON
// → not ok (the caller asks the user to reload). Shape checks are
// extrasFromCatalog's job.
export function parseExtrasField(v: unknown): { ok: true; raw: unknown } | { ok: false } {
  const s = typeof v === "string" ? v : "";
  if (!s.trim()) return { ok: true, raw: [] };
  try {
    return { ok: true, raw: JSON.parse(s) };
  } catch {
    return { ok: false };
  }
}

export function extrasFromCatalog(
  raw: unknown,
  catalog: readonly ExtraDef[],
): { ok: true; items: ExtraItem[] } | { ok: false } {
  if (raw === null || raw === undefined) return { ok: true, items: [] };
  if (!Array.isArray(raw)) return { ok: false };
  const byId = new Map<string, ExtraDef>();
  for (const c of catalog ?? []) if (c && typeof c.id === "string") byId.set(c.id, c);
  const seen = new Set<string>();
  const out: ExtraItem[] = [];
  for (const r of raw as any[]) {
    const id = typeof r?.id === "string" ? r.id : "";
    const def = id ? byId.get(id) : undefined;
    if (!def || seen.has(id)) return { ok: false };
    seen.add(id);
    const kind: ExtraKind = def.kind === "per_day" ? "per_day" : "flat";
    const n = Math.round(Number(r?.qty) || 0);
    const asked = Math.max(0, Math.min(MAX_EXTRA_QTY, n));
    const qty = kind === "flat" ? Math.max(1, asked) : asked;
    const unit = Math.max(0, Math.round(Number(def.unit_cents) || 0));
    const amount = extraAmount(kind, unit, qty);
    if (amount <= 0) continue;
    out.push({ name: String(def.name ?? "").trim() || "—", kind, unit_cents: unit, qty, amount_cents: amount });
  }
  return { ok: true, items: out };
}
