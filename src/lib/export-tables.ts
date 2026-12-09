// SEC-03 (PRD M1-01 AC17/AC18, M1-step2-plan §5): the ONE list of tables in a
// data export, and the paging loop that reads them completely. Pure — no Next or
// Supabase imports; the route injects the page fetcher.
//
// Verified against supabase/checks/expected/2026-12-09c/F1.csv (live-schema
// fingerprint, re-checked 2026-12-10 for BKG-01b): every table below exists and has a `business_id`
// column (rental_extras is the business's extras catalogue, keyed by
// business_id — not by rental). `businesses` is scoped by its own `id`.
//
// Excluded on purpose (security telemetry / no business data):
//   trusted_devices, login_locations, rate_limits.
// Not a table in the live schema (so nothing to export): deposit_ledger,
// loyalty — their SQL files only add columns/functions to the tables below.

export type ExportTable = {
  /** Table name; also the `?table=` value and the JSON key. */
  name: string;
  /** English i18n key for the settings link. */
  label: string;
  /** Column that pins the rows to the caller's business. */
  scope: "business_id" | "id";
  /** Unique, always-present column for a stable page order. */
  order: string;
  /** PostgREST select list. */
  columns: string;
};

const t = (name: string, label: string, extra: Partial<ExportTable> = {}): ExportTable => ({
  name,
  label,
  scope: "business_id",
  order: "id",
  columns: "*",
  ...extra,
});

export const EXPORT_TABLES: readonly ExportTable[] = [
  t("businesses", "Business details (CSV)", { scope: "id" }),
  t("site_settings", "Website settings (CSV)", { order: "business_id" }),
  t("vehicles", "Cars (CSV)"), // incl. archived
  t("clients", "Clients (CSV)"), // incl. deleted
  t("rentals", "Rentals (CSV)"), // all statuses
  t("payments", "Payments (CSV)"),
  t("deposit_transactions", "Deposit history (CSV)"),
  t("expenses", "Expenses (CSV)"),
  t("traffic_fines", "Traffic fines (CSV)"),
  t("rental_extras", "Extras (CSV)"),
  t("price_rules", "Price rules (CSV)"),
  t("promo_codes", "Promo codes (CSV)"),
  t("maintenance_blocks", "Maintenance blocks (CSV)"),
  t("rental_conditions", "Car condition reports (CSV)"), // data + photo file names, not the files
  t("leads", "Leads (CSV)"),
  t("reviews", "Reviews (CSV)"),
  t("email_log", "Email log (CSV)"),
  t("audit_log", "Activity log (CSV)"),
  // Team: name, role and contact fields only. user_id is kept (not a secret) so
  // audit_log.user_id / email_log.user_id can be matched to a person.
  t("business_memberships", "Team (CSV)", {
    columns: "id,business_id,user_id,role,name,email,phone,position,permissions,created_at",
  }),
  t("role_permissions", "Role permissions (CSV)"),
  // BKG-01b/02 (PDR-0007): web requests (all states, never deleted) and the
  // business's blocked numbers (incl. unblocked rows). client_ip_hash is left
  // out: a keyed hash for abuse limits, not business data (like rate_limits).
  t("booking_requests", "Online requests (CSV)", {
    columns:
      "id,business_id,vehicle_id,status,source,customer_name,phone,phone_normalized,email,customer_note,client_id,pickup_at,return_at," +
      "quoted_total_cents,quote,hold_until,no_hold_reason,hold_released_at,hold_released_by,decided_at,decided_by,decline_kind," +
      "decline_reason,rental_id,approved_total_cents,price_override_reason,created_at,updated_at",
  }),
  t("blocked_phones", "Blocked numbers (CSV)"),
];

export const EXPORT_EXCLUDED = ["trusted_devices", "login_locations", "rate_limits"] as const;

/** Whitelist lookup for `?table=`; null for anything not in the list. */
export function exportTable(name: string | null | undefined): ExportTable | null {
  if (!name) return null;
  return EXPORT_TABLES.find((x) => x.name === name) ?? null;
}

export const EXPORT_PAGE_SIZE = 1000;
/** Safety stop: 5,000 pages × 1,000 = 5M rows per table. */
export const EXPORT_MAX_PAGES = 5000;

export type PageResult = { data: unknown[] | null; error: unknown };
/** Fetch rows [from, to] (inclusive, like PostgREST .range()). */
export type PageFetcher = (from: number, to: number) => PromiseLike<PageResult>;

export class ExportFetchError extends Error {
  constructor(public table: string, public page: number) {
    super(`export: page ${page} of ${table} failed`);
    this.name = "ExportFetchError";
  }
}

/**
 * Reads every row by pages. The next page starts after the rows actually
 * received, and the loop stops on an EMPTY page — so it is complete even if the
 * API's row cap is smaller than `pageSize` (a short page is not trusted as the
 * end). Any failed page throws — an export must never be a silent partial backup.
 */
export async function fetchAll<T = Record<string, unknown>>(
  table: string,
  fetchPage: PageFetcher,
  pageSize: number = EXPORT_PAGE_SIZE,
): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < EXPORT_MAX_PAGES; page++) {
    const from = out.length;
    let res: PageResult;
    try {
      res = await fetchPage(from, from + pageSize - 1);
    } catch {
      throw new ExportFetchError(table, page);
    }
    if (!res || res.error || !Array.isArray(res.data)) throw new ExportFetchError(table, page);
    if (res.data.length === 0) return out;
    out.push(...(res.data as T[]));
  }
  throw new ExportFetchError(table, EXPORT_MAX_PAGES);
}
