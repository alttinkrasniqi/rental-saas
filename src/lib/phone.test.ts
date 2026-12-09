// BKG-02 (PR 3.14, known issues #57 #94): src/lib/phone.ts and the database's
// public.normalize_phone() must give identical keys. Both are tested on the SAME
// list, src/lib/phone.fixtures.json: here through normalizePhone, in pgTAP
// (supabase/tests/database/062_normalize_phone.test.sql) through the SQL
// function. This file also fails if the copy embedded in the pgTAP file drifts
// from the JSON. Synthetic numbers only.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isValidPhone, normalizePhone, telHref, waLink, waNumber } from "./phone";
import fixture from "./phone.fixtures.json";

type Case = { in: string; out: string | null; why?: string };
const cases = (fixture as { cases: Case[] }).cases;

describe("normalizePhone — shared fixture (parity with normalize_phone)", () => {
  it.each(cases.map((c) => [c.in, c.out, c.why ?? ""] as const))("%j -> %j (%s)", (input, out) => {
    expect(normalizePhone(input)).toBe(out);
  });

  it("is idempotent on every result", () => {
    for (const c of cases) {
      const once = normalizePhone(c.in);
      if (once !== null) expect(normalizePhone(once)).toBe(once);
    }
  });

  it("every result fits the database CHECK pattern ^\\+[1-9][0-9]{7,14}$", () => {
    for (const c of cases) if (c.out !== null) expect(c.out).toMatch(/^\+[1-9][0-9]{7,14}$/);
  });

  it("the pgTAP file embeds exactly this fixture (in + out, same order)", () => {
    const sql = readFileSync("supabase/tests/database/062_normalize_phone.test.sql", "utf8");
    const m = sql.match(/\$fx\$(\[[\s\S]*?\])\$fx\$/);
    expect(m, "fixture block in 062").toBeTruthy();
    const embedded = JSON.parse(m![1]) as { in: string; out: string | null }[];
    expect(embedded).toEqual(cases.map((c) => ({ in: c.in, out: c.out })));
    expect(sql).toContain(`select is((select count(*)::int from phone_fixture), ${cases.length},`);
  });
});

describe("rules in plain words", () => {
  it("Kosovo: with or without the 0, +383 or 00383 -> one key", () => {
    const keys = new Set(["099 900 001", "99 900 001", "+383 99 900 001", "00383 99 900 001", "+383 099 900 001"].map(normalizePhone));
    expect([...keys]).toEqual(["+38399900001"]);
  });

  it("Albania: 06x local, without the 0, +355 / 00355 -> one key", () => {
    const keys = new Set(["0699 000 001", "699 000 001", "+355 699 000 001", "00355 0699 000 001"].map(normalizePhone));
    expect([...keys]).toEqual(["+355699000001"]);
  });

  it("isValidPhone mirrors normalizePhone", () => {
    expect(isValidPhone("099 900 001")).toBe(true);
    expect(isValidPhone("call me")).toBe(false);
    expect(isValidPhone(null)).toBe(false);
  });
});

describe("links", () => {
  it("waNumber / telHref / waLink use the same key", () => {
    expect(waNumber("0699 000 001")).toBe("355699000001");
    expect(telHref("099 900 001")).toBe("tel:+38399900001");
    expect(waLink("099 900 001", "Përshëndetje")).toBe("https://wa.me/38399900001?text=P%C3%ABrsh%C3%ABndetje");
    expect(waLink("099 900 001")).toBe("https://wa.me/38399900001");
    expect(waLink("")).toBeNull();
    expect(telHref("abc")).toBeNull();
  });
});
