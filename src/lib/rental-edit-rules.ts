// SEC-02 phase E (QA-D-3, PDR-0008, M1-step2-plan §4.3/§4.5 row 17): which
// switch an edit of an existing rental needs because of the DEPOSIT it changes.
// Pure — no Next or Supabase imports — so every rule is unit-tested
// (rental-edit-rules.test.ts).
//
// Without these rules a person with only the `rentals` section (an agent) could,
// for example, set the deposit to 0 and then cancel the booking without
// `rentals.void` (phase D's "money on the rental" rule).
//
// Rules (owners pass all of them by role):
// - Deposit raised                              → `payments.record` (taking a deposit)
// - Deposit lowered                             → `payments.refund` (same switch as
//   returning / keeping a deposit; the proper path is the Deposit panel)
// - Deposit lower than what was already returned or kept → refused for everyone
//   (the ledger of deposit movements would no longer add up).
// - `paid_cents` is never written by the edit action (payments are the ledger).
//
// Phase E2: the day price and the total are no longer decided here. They go
// through src/lib/rental-price.ts (calculated price; a different price needs
// `pricing.override` AND a reason; without the switch the typed price is ignored).

import type { Switch } from "./permissions";

export type EditDepositInput = {
  beforeDepositCents: unknown;
  afterDepositCents: number;
  /** Sum of deposit movements already recorded (returned + kept), in cents. */
  depositMovedCents: number;
};

export type EditMoneyVerdict =
  | { ok: true; needs: Switch[] }
  | { ok: false; reason: "deposit_below_moved" };

function int(v: unknown): number {
  return typeof v === "number" && Number.isSafeInteger(v) ? v : 0;
}

export function editDepositNeeds(input: EditDepositInput): EditMoneyVerdict {
  const before = int(input.beforeDepositCents);
  const after = input.afterDepositCents;
  if (after === before) return { ok: true, needs: [] };
  const moved = Math.max(0, int(input.depositMovedCents));
  if (after < moved) return { ok: false, reason: "deposit_below_moved" };
  return { ok: true, needs: [after > before ? "payments.record" : "payments.refund"] };
}
