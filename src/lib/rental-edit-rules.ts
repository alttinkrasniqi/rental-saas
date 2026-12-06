// SEC-02 phase E (QA-D-3, PDR-0008, M1-step2-plan §4.3/§4.5 row 17): which
// switches an edit of an existing rental needs because of the MONEY fields it
// changes. Pure — no Next or Supabase imports — so every rule is unit-tested
// (rental-edit-rules.test.ts).
//
// The edit form can change the daily rate, the total and the deposit. Without
// these rules a person with only the `rentals` section (an agent) could, for
// example, set the deposit to 0 and then cancel the booking without
// `rentals.void` (phase D's "money on the rental" rule), or type any price.
//
// Rules (decided by Backend for phase E; owners pass all of them by role):
// - Daily rate changed                          → `pricing.override` (PDR-0008 D2b)
// - Total typed and different from before       → `pricing.override`
//   (a total the SERVER computes — field cleared = days × stored rate + stored
//   extras, or open-ended = 0 until return — is not a typed price: no switch)
// - Deposit raised                              → `payments.record` (taking a deposit)
// - Deposit lowered                             → `payments.refund` (same switch as
//   returning / keeping a deposit; the proper path is the Deposit panel)
// - Deposit lower than what was already returned or kept → refused for everyone
//   (the ledger of deposit movements would no longer add up).
// - `paid_cents` is never written by the edit action (payments are the ledger).
// Phase E2 replaces the pricing refusal with "standard price + reason" (§4.3).

import type { Switch } from "./permissions";

export type RentalMoneySnapshot = {
  dailyRateCents: unknown;
  totalCents: unknown;
  depositCents: unknown;
};

export type EditMoneyInput = {
  before: RentalMoneySnapshot;
  after: { dailyRateCents: number; totalCents: number; depositCents: number };
  /** True when the server computed the new total itself (field cleared or open-ended). */
  totalComputed: boolean;
  /** Sum of deposit movements already recorded (returned + kept), in cents. */
  depositMovedCents: number;
};

export type EditMoneyVerdict =
  | { ok: true; needs: Switch[] }
  | { ok: false; reason: "deposit_below_moved" };

function int(v: unknown): number {
  return typeof v === "number" && Number.isSafeInteger(v) ? v : 0;
}

export function editMoneyNeeds(input: EditMoneyInput): EditMoneyVerdict {
  const before = {
    rate: int(input.before.dailyRateCents),
    total: int(input.before.totalCents),
    deposit: int(input.before.depositCents),
  };
  const after = input.after;
  const needs = new Set<Switch>();

  if (after.dailyRateCents !== before.rate) needs.add("pricing.override");
  if (!input.totalComputed && after.totalCents !== before.total) needs.add("pricing.override");

  const moved = Math.max(0, int(input.depositMovedCents));
  if (after.depositCents !== before.deposit) {
    if (after.depositCents < moved) return { ok: false, reason: "deposit_below_moved" };
    needs.add(after.depositCents > before.deposit ? "payments.record" : "payments.refund");
  }

  return { ok: true, needs: Array.from(needs) };
}
