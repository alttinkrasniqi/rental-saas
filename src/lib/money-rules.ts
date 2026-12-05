// SEC-02 phase D (PDR-0008, M1-step2-plan §4.4 D): the server-side money rules
// shared by the payment, refund, deposit, cancel and finance actions. Pure — no
// Next or Supabase imports — so every limit is unit-tested (money-rules.test.ts).
//
// Amounts are integer cents. Client values are never trusted: the server parses
// the typed amount itself and checks it against what the ledger says.

/** Largest single amount one entry may carry: €1,000,000 (keeps far below int4). */
export const MAX_AMOUNT_CENTS = 100_000_000;

export type AmountResult = { ok: true; cents: number } | { ok: false; reason: "invalid" | "zero" | "too_large" };

// Any non-negative value an <input type="number"> can legally send (".5", "1e3",
// "1.5e2" — HTML valid floating-point number), plus a comma decimal ("10,50").
// No signs, hex, spaces inside or thousands separators. QA-D-2.
const AMOUNT_RE = /^(?:\d{1,12}(?:[.,]\d{1,6})?|[.,]\d{1,6})(?:[eE][+-]?\d{1,2})?$/;

function toCents(v: unknown): AmountResult {
  const s = typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : null;
  if (s === null || !AMOUNT_RE.test(s)) return { ok: false, reason: "invalid" };
  const n = Number(s.replace(",", "."));
  if (!Number.isFinite(n)) return { ok: false, reason: "invalid" };
  const cents = Math.round(n * 100);
  if (!Number.isSafeInteger(cents)) return { ok: false, reason: "invalid" };
  if (cents > MAX_AMOUNT_CENTS) return { ok: false, reason: "too_large" };
  return { ok: true, cents };
}

/** A required money amount: must be > 0 after rounding to cents. */
export function parseAmountCents(v: unknown): AmountResult {
  const r = toCents(v);
  if (r.ok && r.cents <= 0) return { ok: false, reason: "zero" };
  return r;
}

/** An optional money amount: empty → 0; otherwise a valid amount ≥ 0. */
export function parseOptionalAmountCents(v: unknown): AmountResult {
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return { ok: true, cents: 0 };
  return toCents(v);
}

/** A form date "YYYY-MM-DD" that is a real calendar day, or null. */
export function parseIsoDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  return s;
}

type AmountRow = { amount_cents?: unknown };

/** Sum of integer `amount_cents` on ledger rows (non-integers count as 0). */
export function sumCents(rows: readonly AmountRow[] | null | undefined): number {
  let s = 0;
  for (const r of rows ?? []) {
    const a = r?.amount_cents;
    if (typeof a === "number" && Number.isSafeInteger(a)) s += a;
  }
  return s;
}

/**
 * Most that may still be refunded on a rental: the net amount paid (payments
 * minus earlier refunds/corrections). Both the ledger (`payments` rows, the
 * record) and the cached `rentals.paid_cents` must agree it is there — the
 * lower of the two wins, so a drifted cache can never allow more than was paid.
 */
export function refundLimitCents(cachedPaidCents: unknown, ledgerRows: readonly AmountRow[] | null | undefined): number {
  const cached = typeof cachedPaidCents === "number" && Number.isSafeInteger(cachedPaidCents) ? cachedPaidCents : 0;
  return Math.max(0, Math.min(cached, sumCents(ledgerRows)));
}

/** Deposit still held = deposit taken − everything already returned or kept. */
export function depositOutstandingCents(depositCents: unknown, movements: readonly AmountRow[] | null | undefined): number {
  const held = typeof depositCents === "number" && Number.isSafeInteger(depositCents) ? depositCents : 0;
  return Math.max(0, held - sumCents(movements));
}

/**
 * "Money on the rental" (PDR-0008 D3b): any payment line, a non-zero paid
 * total, a deposit taken, or any deposit movement. Cancelling such a rental
 * needs `rentals.void`.
 */
export function rentalHasMoney(r: {
  paidCents: unknown;
  depositCents: unknown;
  paymentRows: number;
  depositMovements: number;
}): boolean {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return num(r.paidCents) !== 0 || num(r.depositCents) > 0 || r.paymentRows > 0 || r.depositMovements > 0;
}

/** Statuses that can still be cancelled (a completed or cancelled rental cannot). */
export const CANCELLABLE_STATUSES = ["RESERVED", "ACTIVE"] as const;

/** Trimmed free text, capped, or null. */
export function cleanText(v: unknown, max = 500): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s ? s.slice(0, max) : null;
}
