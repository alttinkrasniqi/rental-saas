// SEC-03 (PRD M1-01 AC19, M1-step2-plan §5): CSV that is safe to open in Excel /
// LibreOffice / Google Sheets. Pure — no Next or Supabase imports.
//
// - Formula injection: a cell whose first character is = + - @ TAB or CR is
//   prefixed with a single quote so the spreadsheet shows it as text instead of
//   running it (OWASP "CSV injection"). A plain number ("-500", "-12.5") is
//   left as is: it cannot be a formula, and refunds/adjustments must stay
//   numbers for the bookkeeper. Anything else starting with "-" ("-1+2",
//   "-SUM(A1)") is neutralised.
// - Quoting: cells containing , " CR or LF are wrapped in double quotes, with
//   inner quotes doubled (RFC 4180).
// - Objects/arrays (jsonb columns) are JSON-serialised first, then neutralised.
// - The file starts with a UTF-8 BOM so Excel reads ë / ç correctly.
// - Rows end with CRLF (RFC 4180).

export const CSV_BOM = "﻿";

const DANGEROUS_FIRST = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;
const NEEDS_QUOTES = /[",\r\n]/;

/** One value → one CSV cell (neutralised and quoted as needed). null/undefined → empty. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s: string;
  if (typeof value === "object") {
    try {
      s = JSON.stringify(value) ?? "";
    } catch {
      s = String(value);
    }
  } else {
    s = String(value);
  }
  if (DANGEROUS_FIRST.test(s) && !PLAIN_NUMBER.test(s)) s = "'" + s;
  if (NEEDS_QUOTES.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** The union of keys across rows, in first-seen order. */
export function csvColumns(rows: readonly Record<string, unknown>[]): string[] {
  const set = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) set.add(k);
  return Array.from(set);
}

/**
 * Rows → CSV text with a BOM. `columns` fixes the header (used when there are no
 * rows); otherwise the union of row keys is used. Headers are neutralised too.
 */
export function toCsv(rows: readonly Record<string, unknown>[], columns?: readonly string[]): string {
  const cols = columns && columns.length ? [...columns] : csvColumns(rows);
  if (!cols.length) return CSV_BOM;
  const lines = [cols.map(csvCell).join(",")];
  for (const r of rows) lines.push(cols.map((c) => csvCell(r[c])).join(","));
  return CSV_BOM + lines.join("\r\n") + "\r\n";
}
