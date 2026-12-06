// SEC-02 phase E (QA-D-3): which switch an edit of a rental needs because of its
// deposit. Pure rules — the action tests (sections-actions.test.ts,
// sec02-e2-pricing.test.ts) prove they are enforced per role. Price rules moved
// to rental-price.ts in phase E2 (rental-price.test.ts).
import { describe, expect, it } from "vitest";
import { editDepositNeeds } from "./rental-edit-rules";

const base = { beforeDepositCents: 20000, afterDepositCents: 20000, depositMovedCents: 0 };

describe("editDepositNeeds", () => {
  it("deposit unchanged → no switch", () => {
    expect(editDepositNeeds(base)).toEqual({ ok: true, needs: [] });
  });

  it("deposit raised → payments.record (taking a deposit)", () => {
    expect(editDepositNeeds({ ...base, afterDepositCents: 25000 })).toEqual({ ok: true, needs: ["payments.record"] });
  });

  it("QA-D-3: deposit lowered (incl. to 0) → payments.refund", () => {
    for (const afterDepositCents of [0, 19999]) {
      expect(editDepositNeeds({ ...base, afterDepositCents })).toEqual({ ok: true, needs: ["payments.refund"] });
    }
  });

  it("deposit below what was already returned/kept → refused for everyone", () => {
    expect(editDepositNeeds({ ...base, afterDepositCents: 4999, depositMovedCents: 5000 })).toEqual({ ok: false, reason: "deposit_below_moved" });
    // Exactly what was moved is still allowed (with the switch).
    expect(editDepositNeeds({ ...base, afterDepositCents: 5000, depositMovedCents: 5000 })).toEqual({ ok: true, needs: ["payments.refund"] });
  });

  it("an unchanged deposit is never refused, even if older data moved more than it", () => {
    expect(editDepositNeeds({ ...base, depositMovedCents: 99999 })).toEqual({ ok: true, needs: [] });
  });

  it("malformed stored values count as 0 (fail towards needing a switch, never towards skipping one)", () => {
    expect(editDepositNeeds({ beforeDepositCents: undefined, afterDepositCents: 100, depositMovedCents: 0 })).toEqual({ ok: true, needs: ["payments.record"] });
    expect(editDepositNeeds({ beforeDepositCents: "20000", afterDepositCents: 100, depositMovedCents: 0 })).toEqual({ ok: true, needs: ["payments.record"] });
  });
});
