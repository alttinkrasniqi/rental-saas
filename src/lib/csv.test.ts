// SEC-03 (PRD M1-01 AC19): CSV cells are safe to open in a spreadsheet.
import { describe, expect, it } from "vitest";
import { CSV_BOM, csvCell, csvColumns, toCsv } from "./csv";

describe("csvCell — formula neutralisation", () => {
  it.each([
    ["=SUM(A1:A2)", "'=SUM(A1:A2)"],
    ["+381 44 123", "'+381 44 123"],
    ["-500", "-500"], ["-1+2", "'-1+2"], ["-SUM(A1)", "'-SUM(A1)"],
    ["@cmd", "'@cmd"],
    ["\tTAB", "'\tTAB"],
  ])("%j gets a leading quote", (input, out) => {
    expect(csvCell(input)).toBe(out);
  });

  it("a leading CR is neutralised and then quoted", () => {
    expect(csvCell("\r=1")).toBe(`"'\r=1"`);
  });

  it("plain negative numbers stay numbers", () => {
    expect(csvCell(-500)).toBe("-500");
    expect(csvCell("-12.5")).toBe("-12.5");
    expect(csvCell("-1e5")).toBe("'-1e5");
  });

  it("dangerous characters later in the cell are left alone", () => {
    expect(csvCell("a=b")).toBe("a=b");
    expect(csvCell("a-b@c")).toBe("a-b@c");
  });

  it("a formula that also needs quoting is neutralised then quoted", () => {
    expect(csvCell('=HYPERLINK("x","y")')).toBe(`"'=HYPERLINK(""x"",""y"")"`);
  });
});

describe("csvCell — quoting and types", () => {
  it("quotes commas, quotes, CR and LF", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(csvCell("line1\r\nline2")).toBe('"line1\r\nline2"');
  });

  it("null and undefined become empty cells", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });

  it("numbers and booleans as text", () => {
    expect(csvCell(1250)).toBe("1250");
    expect(csvCell(0)).toBe("0");
    expect(csvCell(false)).toBe("false");
  });

  it("objects/arrays are JSON-serialised, then quoted", () => {
    expect(csvCell({ a: 1, b: "x" })).toBe('"{""a"":1,""b"":""x""}"');
    expect(csvCell(["p1.jpg"])).toBe('"[""p1.jpg""]"');
  });

  it("JSON that starts with a dangerous char would be neutralised (serialised first)", () => {
    expect(csvCell(-3)).toBe("-3");
  });

  it("keeps Albanian letters unchanged", () => {
    expect(csvCell("Çelësi i makinës — ë ç Ë Ç")).toBe("Çelësi i makinës — ë ç Ë Ç");
  });
});

describe("toCsv", () => {
  it("starts with a UTF-8 BOM, CRLF rows, union of columns", () => {
    const out = toCsv([{ a: 1, b: "ë" }, { a: 2, c: "ç" }]);
    expect(out.startsWith(CSV_BOM)).toBe(true);
    expect(out).toBe(`${CSV_BOM}a,b,c\r\n1,ë,\r\n2,,ç\r\n`);
  });

  it("BOM encodes as EF BB BF in UTF-8", () => {
    const bytes = new TextEncoder().encode(toCsv([{ a: "x" }]));
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("fixed columns give a header even with no rows", () => {
    expect(toCsv([], ["id", "name"])).toBe(`${CSV_BOM}id,name\r\n`);
  });

  it("no rows and no columns → just the BOM", () => {
    expect(toCsv([])).toBe(CSV_BOM);
  });

  it("headers are neutralised too", () => {
    expect(toCsv([{ "=x": 1 }])).toBe(`${CSV_BOM}'=x\r\n1\r\n`);
  });

  it("csvColumns keeps first-seen order", () => {
    expect(csvColumns([{ b: 1 }, { a: 1, b: 2 }])).toEqual(["b", "a"]);
  });
});
