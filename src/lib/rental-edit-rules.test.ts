// SEC-02 phase E (QA-D-3): which switches an edit of a rental needs because of
// its money fields. Pure rules — the action test (sections-actions.test.ts)
// proves they are enforced per role.
import { describe, expect, it } from "vitest";
import { editMoneyNeeds } from "./rental-edit-rules";

const before = { dailyRateCents: 4000, totalCents: 12000, depositCents: 20000 };
const same = { dailyRateCents: 4000, totalCents: 12000, depositCents: 20000 };

describe("editMoneyNeeds", () => {
  it("nothing money-related changed → no switch (agent editing notes/dates keeps the owner's price)", () => {
    expect(editMoneyNeeds({ before, after: same, totalComputed: false, depositMovedCents: 0 })).toEqual({ ok: true, needs: [] });
  });

  it("daily rate changed → pricing.override", () => {
    expect(editMoneyNeeds({ before, after: { ...same, dailyRateCents: 3500 }, totalComputed: false, depositMovedCents: 0 })).toEqual({
      ok: true,
      needs: ["pricing.override"],
    });
  });

  it("typed total different from before → pricing.override (lower or higher)", () => {
    for (const totalCents of [0, 1, 11999, 12001]) {
      expect(editMoneyNeeds({ before, after: { ...same, totalCents }, totalComputed: false, depositMovedCents: 0 })).toEqual({
        ok: true,
        needs: ["pricing.override"],
      });
    }
  });

  it("total computed by the server (field cleared / open-ended) → no pricing switch even if it changed", () => {
    expect(editMoneyNeeds({ before, after: { ...same, totalCents: 16000 }, totalComputed: true, depositMovedCents: 0 })).toEqual({ ok: true, needs: [] });
    expect(editMoneyNeeds({ before, after: { ...same, totalCents: 0 }, totalComputed: true, depositMovedCents: 0 })).toEqual({ ok: true, needs: [] });
  });

  it("rate change still needs the switch when the total is recomputed from it", () => {
    expect(editMoneyNeeds({ before, after: { ...same, dailyRateCents: 1, totalCents: 3 }, totalComputed: true, depositMovedCents: 0 })).toEqual({
      ok: true,
      needs: ["pricing.override"],
    });
  });

  it("deposit raised → payments.record (taking a deposit)", () => {
    expect(editMoneyNeeds({ before, after: { ...same, depositCents: 25000 }, totalComputed: false, depositMovedCents: 0 })).toEqual({
      ok: true,
      needs: ["payments.record"],
    });
  });

  it("QA-D-3: deposit lowered (incl. to 0) → payments.refund", () => {
    for (const depositCents of [0, 19999]) {
      expect(editMoneyNeeds({ before, after: { ...same, depositCents }, totalComputed: false, depositMovedCents: 0 })).toEqual({
        ok: true,
        needs: ["payments.refund"],
      });
    }
  });

  it("deposit below what was already returned/kept → refused for everyone", () => {
    expect(editMoneyNeeds({ before, after: { ...same, depositCents: 4999 }, totalComputed: false, depositMovedCents: 5000 })).toEqual({
      ok: false,
      reason: "deposit_below_moved",
    });
    // Exactly what was moved is still allowed (with the switch).
    expect(editMoneyNeeds({ before, after: { ...same, depositCents: 5000 }, totalComputed: false, depositMovedCents: 5000 })).toEqual({
      ok: true,
      needs: ["payments.refund"],
    });
  });

  it("an unchanged deposit is never refused, even if older data moved more than it", () => {
    expect(editMoneyNeeds({ before, after: same, totalComputed: false, depositMovedCents: 99999 })).toEqual({ ok: true, needs: [] });
  });

  it("several changes → each switch once", () => {
    const r = editMoneyNeeds({ before, after: { dailyRateCents: 1, totalCents: 2, depositCents: 0 }, totalComputed: false, depositMovedCents: 0 });
    expect(r.ok && [...r.needs].sort()).toEqual(["payments.refund", "pricing.override"]);
  });

  it("malformed stored values count as 0 (fail towards needing a switch, never towards skipping one)", () => {
    expect(
      editMoneyNeeds({
        before: { dailyRateCents: null, totalCents: "12000", depositCents: undefined },
        after: { dailyRateCents: 0, totalCents: 0, depositCents: 100 },
        totalComputed: false,
        depositMovedCents: 0,
      }),
    ).toEqual({ ok: true, needs: ["payments.record"] });
  });
});
