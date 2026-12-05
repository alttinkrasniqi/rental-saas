// SEC-02 phase A — refusal → user-facing message / redirect (plan §4.2 D-9).
import { beforeEach, describe, expect, it, vi } from "vitest";

// A plain stub (not vi.fn): vitest 4 reports an async mock's rejection as a test
// failure after mockReset/mockClear, even when the code under test handles it.
const calls: unknown[][] = [];
let impl: (...a: unknown[]) => Promise<unknown> = async () => undefined;
const authorizeMock = (...a: unknown[]) => {
  calls.push(a);
  return impl(...a);
};
vi.mock("./authorize", async (importOriginal) => {
  const real = await importOriginal<typeof import("./authorize")>();
  return { ...real, authorize: (...a: unknown[]) => authorizeMock(...a) };
});
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/i18n/server", async () => {
  const { translate } = await import("@/lib/i18n");
  return { getT: async () => (k: string, v?: Record<string, string | number>) => translate("sq", k, v) };
});
class RedirectSignal extends Error {
  constructor(public to: string) {
    super("NEXT_REDIRECT");
  }
}
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new RedirectSignal(to);
  },
}));

import {
  AUTHZ_ERROR_KEYS,
  actionErrorKey,
  actionErrorMessage,
  authorizeOrRedirect,
  safeBackPath,
  withToast,
} from "./action-errors";
import { AuthzError, type AuthzCode } from "./authorize";
import { SQ } from "./i18n/dict";

const ALL: AuthzCode[] = ["UNAUTHENTICATED", "NO_BUSINESS", "AMBIGUOUS_MEMBERSHIP", "FORBIDDEN", "OWNER_ONLY", "NOT_FOUND", "CHECK_FAILED"];

beforeEach(() => {
  calls.length = 0;
  impl = async () => undefined;
});

describe("actionErrorKey / actionErrorMessage", () => {
  it("every code has an English key with an Albanian translation", () => {
    for (const c of ALL) {
      const key = actionErrorKey(new AuthzError(c));
      expect(key).toBe(AUTHZ_ERROR_KEYS[c]);
      expect(SQ[key!], key!).toBeTruthy();
    }
  });
  it("PRD copy (Albanian)", async () => {
    expect(await actionErrorMessage(new AuthzError("FORBIDDEN"))).toBe("Nuk ke leje për këtë veprim. Nëse të duhet, kërkoja pronarit.");
    expect(await actionErrorMessage(new AuthzError("OWNER_ONLY"))).toBe("Këtë mund ta bëjë vetëm pronari.");
    expect(await actionErrorMessage(new AuthzError("AMBIGUOUS_MEMBERSHIP"))).toBe(
      "Kjo llogari është e lidhur me më shumë se një biznes. Na kontaktoni.",
    );
  });
  it("no technical words in any message", async () => {
    for (const c of ALL) {
      const m = (await actionErrorMessage(new AuthzError(c)))!;
      expect(m).not.toMatch(/RLS|permission denied|FORBIDDEN|OWNER_ONLY|CHECK_FAILED|error|Error/);
    }
  });
  it("non-authorization errors → null (caller rethrows)", async () => {
    expect(actionErrorKey(new Error("FORBIDDEN"))).toBeNull();
    expect(actionErrorKey(null)).toBeNull();
    expect(await actionErrorMessage(new Error("x"))).toBeNull();
  });
});

describe("safeBackPath / withToast", () => {
  it("only same-site relative paths", () => {
    expect(safeBackPath("/cars/1")).toBe("/cars/1");
    for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "cars", "", null, 5, "/x\n/y"]) {
      expect(safeBackPath(bad)).toBe("/dashboard");
    }
  });
  it("adds or replaces the toast parameter, keeps others and the hash", () => {
    expect(withToast("/cars/1", "forbidden")).toBe("/cars/1?toast=forbidden");
    expect(withToast("/rentals?tab=open", "owner_only")).toBe("/rentals?tab=open&toast=owner_only");
    expect(withToast("/rentals?toast=saved#pay", "forbidden")).toBe("/rentals?toast=forbidden#pay");
    expect(withToast("//evil.com", "forbidden")).toBe("/dashboard?toast=forbidden");
  });
});

describe("authorizeOrRedirect", () => {
  const ctx = { userId: "u", businessId: "b" };
  async function target(p: Promise<unknown>) {
    try {
      await p;
      return "NO_REDIRECT";
    } catch (e) {
      if (e instanceof RedirectSignal) return e.to;
      throw e;
    }
  }
  it("returns the context when allowed", async () => {
    impl = async () => ctx;
    await expect(authorizeOrRedirect("cars", "/cars")).resolves.toBe(ctx);
    expect(calls).toEqual([["cars", undefined]]);
  });
  it("FORBIDDEN → back with toast=forbidden; OWNER_ONLY → toast=owner_only", async () => {
    impl = (async () => { throw new AuthzError("FORBIDDEN"); });
    expect(await target(authorizeOrRedirect("cars", "/cars/1"))).toBe("/cars/1?toast=forbidden");
    impl = (async () => { throw new AuthzError("OWNER_ONLY"); });
    expect(await target(authorizeOrRedirect("owner", "/settings"))).toBe("/settings?toast=owner_only");
    impl = (async () => { throw new AuthzError("CHECK_FAILED"); });
    expect(await target(authorizeOrRedirect("cars", "/cars"))).toBe("/cars?toast=forbidden");
  });
  it("UNAUTHENTICATED → /login", async () => {
    impl = (async () => { throw new AuthzError("UNAUTHENTICATED"); });
    expect(await target(authorizeOrRedirect("cars", "/cars"))).toBe("/login");
  });
  it("other errors are rethrown, not turned into redirects", async () => {
    impl = (async () => { throw new TypeError("bug"); });
    await expect(authorizeOrRedirect("cars", "/cars")).rejects.toBeInstanceOf(TypeError);
  });
});

// ---------------------------------------------------------------------------
// QA (independent, SEC-02 phase A review 2026-12-05): open-redirect attempts.
describe("QA adversarial — redirects stay on this site", () => {
  const BAD = [
    "//evil.com", "/\\evil.com", "\\\\evil.com", "\\/evil.com", "https://evil.com", "http:/evil.com", "javascript:alert(1)",
    "///evil.com", "//evil.com/%2F..", " /cars", "\t//evil.com", "/\t/evil.com", "/\r\n/evil.com", "/\u0000/evil.com",
    "evil.com", "./cars", "?toast=x", "#x",
  ];
  it("safeBackPath rejects every off-site or malformed path", () => {
    for (const p of BAD) expect({ p, r: safeBackPath(p) }).toEqual({ p, r: "/dashboard" });
  });
  it("whatever survives is resolved on our own origin by a browser", () => {
    const base = "https://app.example.test";
    const odd = ["/.//evil.com", "/%2F%2Fevil.com", "/%5Cevil.com", "/cars?next=//evil.com", "/@evil.com", "/cars/../..//evil.com"];
    for (const p of [...BAD, ...odd]) {
      const out = withToast(p, "forbidden");
      expect(new URL(out, base).origin).toBe(base);
    }
  });
  it("authorizeOrRedirect never redirects off-site, whatever backPath it is given", async () => {
    impl = (async () => { throw new AuthzError("FORBIDDEN"); });
    for (const p of ["//evil.com", "/\\evil.com", "https://evil.com", "/\t/evil.com"]) {
      let to = "";
      try {
        await authorizeOrRedirect("cars", p);
      } catch (e) {
        to = (e as any).to;
      }
      expect(to).toBe("/dashboard?toast=forbidden");
    }
  });
});
