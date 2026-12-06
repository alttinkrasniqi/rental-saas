// DAT-01 2b (ADR-0006) — "void" instead of a hard delete for expenses and fines.
// A voided row stays in the database (and in the export) with who/when/why,
// but it no longer counts in any total, list sum or report.
// Pure: no Next or Supabase imports.

export const REASON_MAX = 500;

// Reason typed by the person: required, trimmed, at most 500 characters.
// Longer text is refused (not cut), so nothing is stored that they didn't see.
export function parseReason(v: unknown): { ok: true; reason: string } | { ok: false } {
  if (typeof v !== "string") return { ok: false };
  const reason = v.trim();
  if (!reason || reason.length > REASON_MAX) return { ok: false };
  return { ok: true, reason };
}

// Defensive: before the 2b migration the column is missing (undefined) → not voided.
export function isVoided(row: { voided_at?: unknown } | null | undefined): boolean {
  return row?.voided_at != null && row.voided_at !== "";
}

export function withoutVoided<T extends { voided_at?: unknown }>(rows: readonly T[] | null | undefined): T[] {
  return (rows ?? []).filter((r) => !isVoided(r));
}

// Sum of amount_cents over the rows that still count (voided rows excluded).
export function sumActiveCents(rows: readonly { amount_cents?: unknown; voided_at?: unknown }[] | null | undefined): number {
  let s = 0;
  for (const r of withoutVoided(rows)) {
    const c = r.amount_cents;
    if (typeof c === "number" && Number.isFinite(c)) s += c;
  }
  return s;
}
