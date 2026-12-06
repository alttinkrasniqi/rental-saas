import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authorize, isAuthzError } from "@/lib/authorize";
import { toastKeyFor, withToast } from "@/lib/action-errors";
import { logAudit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { EXPORT_TABLES, exportTable, fetchAll, type ExportTable } from "@/lib/export-tables";

export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

function stamp(): string {
  return new Date().toISOString().slice(0, 10);
}

// GET /export                         -> full JSON backup: every table in EXPORT_TABLES
// GET /export?format=csv&table=<name> -> one table as CSV (whitelist; unknown table → 400)
// SEC-02 E (PDR-0008 D3d) + SEC-03: owner-only, never grantable; complete (paged),
// CSV-safe (src/lib/csv.ts) and audited with counts only. A failed page fails the
// whole export (redirect to Settings with a toast) — never a silent partial backup.
export async function GET(request: NextRequest) {
  let ctx;
  try {
    ctx = await authorize("owner", { action: "export" });
  } catch (e) {
    const code = isAuthzError(e) ? e.code : "CHECK_FAILED";
    if (code === "UNAUTHENTICATED") return NextResponse.redirect(new URL("/login", request.url));
    return NextResponse.redirect(new URL(withToast("/settings", toastKeyFor(code)), request.url));
  }
  const bid = ctx.businessId;
  if (!bid) return NextResponse.redirect(new URL(withToast("/settings", "forbidden"), request.url));

  const format = request.nextUrl.searchParams.get("format") === "csv" ? "csv" : "json";
  let tables: readonly ExportTable[] = EXPORT_TABLES;
  if (format === "csv") {
    const one = exportTable(request.nextUrl.searchParams.get("table"));
    if (!one) return new NextResponse("Unknown table", { status: 400 });
    tables = [one];
  }

  const supabase = await createClient();
  // Explicit tenant filter on every query, on top of RLS.
  const read = (tb: ExportTable) =>
    fetchAll<Row>(tb.name, (from, to) =>
      supabase.from(tb.name).select(tb.columns).eq(tb.scope, bid).order(tb.order, { ascending: true }).range(from, to) as unknown as PromiseLike<{
        data: unknown[] | null;
        error: unknown;
      }>,
    );

  const data: Record<string, Row[]> = {};
  try {
    for (const tb of tables) data[tb.name] = await read(tb);
  } catch (e) {
    console.warn("[export]", { business: bid, failed: e instanceof Error ? e.message : "unknown" });
    return NextResponse.redirect(new URL(withToast("/settings", "export_failed"), request.url));
  }

  const row_counts: Record<string, number> = {};
  for (const tb of tables) row_counts[tb.name] = data[tb.name].length;
  await logAudit({
    action: "data_exported",
    ctx,
    metadata: { format, tables: tables.map((tb) => tb.name), row_counts },
  });

  if (format === "csv") {
    const tb = tables[0];
    const fixed = tb.columns === "*" ? undefined : tb.columns.split(",");
    return new NextResponse(toCsv(data[tb.name], fixed), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="menaxhorentin-${tb.name}-${stamp()}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const bundle = {
    exported_at: new Date().toISOString(),
    format_version: 2,
    business_id: bid,
    row_counts,
    tables: data,
  };
  return new NextResponse(JSON.stringify(bundle, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="menaxhorentin-backup-${stamp()}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
