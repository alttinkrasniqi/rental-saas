// SEC-02 F (PRD M1-01 AC13): the page-level capability map used to hide or
// explain buttons. Display only — but it must agree with the server decision
// and fail closed.
import { describe, expect, it, vi } from "vitest";

vi.mock("./authorize", () => ({ authorize: vi.fn() }));

import { capsFrom } from "./page-caps";
import { decide, CAPABILITIES, type Tenant } from "./authz";

const tenant = (role: string, overrides: unknown = null): Tenant => ({
  kind: "one",
  businessId: "b1",
  role,
  overrides,
  viaOwnerFallback: false,
});

describe("capsFrom", () => {
  it("fails closed when there is no context", () => {
    const caps = capsFrom(null, null);
    expect(caps.role).toBeNull();
    for (const c of CAPABILITIES) expect(caps.can[c]).toBe(false);
  });

  it("fails closed when can() throws", () => {
    const caps = capsFrom("owner", () => {
      throw new Error("boom");
    });
    for (const c of CAPABILITIES) expect(caps.can[c]).toBe(false);
  });

  it("matches the server decision for an agent with built-in defaults", () => {
    const t = tenant("staff");
    const caps = capsFrom("staff", (c) => decide(t, c, []).ok);
    expect(caps.can.rentals).toBe(true);
    expect(caps.can["payments.record"]).toBe(true);
    expect(caps.can["payments.refund"]).toBe(false);
    expect(caps.can["rentals.void"]).toBe(false);
    expect(caps.can["pricing.override"]).toBe(false);
    expect(caps.can.finance).toBe(false);
    expect(caps.can.cars).toBe(false);
    expect(caps.can.manager).toBe(false);
    expect(caps.can.owner).toBe(false);
  });

  it("owner gets everything; manager not owner-only", () => {
    const o = capsFrom("owner", (c) => decide(tenant("owner"), c, null).ok);
    for (const c of CAPABILITIES) expect(o.can[c]).toBe(true);
    const m = capsFrom("manager", (c) => decide(tenant("manager"), c, []).ok);
    expect(m.can.manager).toBe(true);
    expect(m.can["rentals.void"]).toBe(true);
    expect(m.can.owner).toBe(false);
  });

  it("only true counts as allowed (truthy non-booleans are refused)", () => {
    const caps = capsFrom("staff", () => "yes" as unknown as boolean);
    expect(caps.can.rentals).toBe(false);
  });
});
