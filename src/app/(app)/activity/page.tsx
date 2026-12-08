import Link from "next/link";
import { formatMoney } from "@/lib/format";
import { authorizeOrRedirect } from "@/lib/action-errors";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/page-header";
import { getT } from "@/lib/i18n/server";
import type { TFunc } from "@/lib/i18n";
import { Card, CardContent } from "@/components/ui/card";

type AuditRow = {
  id: string;
  action: string;
  entity: string | null;
  entity_id: string | null;
  ip: string | null;
  created_at: string;
  metadata?: Record<string, unknown> | null;
};

// SEC-02 E2 (PDR-0008 D2b): a price change shows the calculated and the saved
// price and the reason, with a link to the rental.
const PRICE_ACTIONS = new Set(["price_overridden", "price_override_blocked"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function cents(v: unknown): number | null {
  return typeof v === "number" && Number.isSafeInteger(v) ? v : null;
}

// Albanian labels for the recorded actions.
const LABELS: Record<string, string> = {
  login: "Hyrje në llogari",
  login_2fa: "Hyrje (me verifikim në dy hapa)",
  logout: "Dalje",
  logout_all: "Dalje nga të gjitha pajisjet",
  password_changed: "Ndryshim fjalëkalimi",
  signup_verified: "Verifikim i regjistrimit",
  suspicious_login: "Hyrje e dyshimtë (vend i ri)",
  device_verified: "Pajisje e re e verifikuar",
  device_removed: "Pajisje e hequr",
  mfa_enabled: "Verifikimi në dy hapa u aktivizua",
  mfa_disabled: "Verifikimi në dy hapa u çaktivizua",
  settings_updated: "Cilësimet u përditësuan",
  // Older rows only — DAT-01 2a removed hard deletes of rentals and cars.
  rental_deleted: "Rezervim i fshirë",
  car_deleted: "Makinë e fshirë",
  // DAT-01 2a — cancelled, kept (the reason is stored in the row metadata).
  rental_cancelled: "Rezervim i anuluar (me arsye)",
  request_declined: "Kërkesë online e refuzuar",
  // DAT-01 2b — expenses/fines are voided, never deleted (reason kept in the row).
  expense_voided: "Shpenzim i anuluar (me arsye)",
  fine_voided: "Gjobë e anuluar (me arsye)",
  // Older rows only — before DAT-01 2b expenses/fines could be deleted by the owner.
  expense_deleted: "Shpenzim i fshirë",
  fine_deleted: "Gjobë e fshirë",
  // SEC-02 C — Team changes (before → after kept in the row, PRD AC29)
  member_added: "Anëtar i ri në ekip",
  member_role_changed: "Roli i një anëtari u ndryshua",
  member_removed: "Anëtar i hequr nga ekipi",
  member_permissions_changed: "Lejet e një anëtari u ndryshuan",
  role_defaults_changed: "Lejet e roleve u ndryshuan",
  permission_change_refused: "Ndryshim lejesh i refuzuar",
  permission_denied: "Veprim i refuzuar (pa leje)",
  // SEC-02 E2 — prices (PRD M1-01 AC12)
  price_overridden: "Çmim i ndryshuar me dorë (me arsye)",
  price_override_blocked: "Çmim i shkruar pa leje — u ruajt çmimi i llogaritur",
  rental_money_edited: "Ndryshim i çmimit ose depozitës së një rezervimi",
};

function fmt(s: string): string {
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return d.toLocaleString("sq-AL", { timeZone: "Europe/Tirane", dateStyle: "medium", timeStyle: "short" });
}

export default async function ActivityPage() {
  // SEC-06 (known issue #30): owner + manager only. The proxy already sends
  // others away (permissions.ts `/activity` → "manager"); this is the server
  // check of the page itself (defence in depth). Fails closed: refused or
  // unreadable → /dashboard with a "not allowed" toast; signed out → /login.
  // Must stay outside any try/catch (redirect works by throwing).
  const ctx = await authorizeOrRedirect("manager", "/dashboard", { action: "activityPage" });
  const business = ctx.business;
  const t = await getT();

  const supabase = await createClient();
  let rows: AuditRow[] = [];
  try {
    const { data } = await supabase
      .from("audit_log")
      .select("id, action, entity, entity_id, ip, created_at, metadata")
      .eq("business_id", business.id)
      .order("created_at", { ascending: false })
      .limit(100);
    rows = (data as AuditRow[]) ?? [];
  } catch {
    rows = [];
  }

  return (
    <div>
      <PageHeader title={t("Activity")} subtitle={t("Recent security and account activity")} />

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("No activity recorded yet.")}</p>
      ) : (
        <Card>
          <CardContent className="divide-y divide-border p-0">
            {rows.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{LABELS[r.action] ?? r.action}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {fmt(r.created_at)}
                    {r.ip ? ` · ${r.ip}` : ""}
                  </p>
                  {PRICE_ACTIONS.has(r.action) && r.metadata && <PriceDetail r={r} currency={business.currency || "EUR"} t={t} />}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function PriceDetail({ r, currency, t }: { r: AuditRow; currency: string; t: TFunc }) {
  const m = r.metadata ?? {};
  const calc = cents(m.calculated_total_cents) ?? 0;
  const calcDay = cents(m.calculated_daily_cents) ?? 0;
  const typed = cents(m.typed_total_cents) ?? 0;
  const typedDay = cents(m.typed_daily_cents) ?? 0;
  const reason = typeof m.reason === "string" ? m.reason : "";
  // Open-ended rentals have no total yet: show the day price instead.
  const show = (total: number, day: number) => (total > 0 ? formatMoney(total, currency) : `${formatMoney(day, currency)}${t("/day")}`);
  const savedLabel = r.action === "price_overridden" ? t("Saved price") : t("Typed price (ignored)");
  return (
    <div className="mt-1 space-y-0.5 text-xs">
      <p>
        {t("Calculated price")}: <span className="font-medium">{show(calc, calcDay)}</span> · {savedLabel}:{" "}
        <span className="font-medium">{show(typed, typedDay)}</span>
      </p>
      {reason && <p className="break-words text-muted-foreground">“{reason}”</p>}
      {r.entity === "rental" && r.entity_id && UUID_RE.test(r.entity_id) && (
        <Link href={`/rentals/${r.entity_id}`} className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline">
          {t("Open rental")}
        </Link>
      )}
    </div>
  );
}
