import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ArrowLeft, Pencil, Phone, Mail, MapPin, Plus, Lock } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getBusiness } from "@/lib/business";
import { authorizeOrRedirect, ownsOrRedirect } from "@/lib/action-errors";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RentalStatusBadge, PaymentStatusBadge } from "@/components/status-badges";
import { ConfirmButton } from "@/components/confirm-button";
import { ClientDocuments } from "@/components/client-documents";
import { getPageCaps } from "@/lib/page-caps";
import { signClientDocs } from "@/lib/client-docs";
import { formatMoney, formatDate } from "@/lib/format";
import { getT } from "@/lib/i18n/server";

// Soft-delete: hide the client but KEEP their rentals and payments. The client
// row stays so rentals/payments can still link back to it (shown as "Deleted").
// SEC-02 E (plan §4.5 row 5): archive / restore is owner or manager by role
// (fixed, never grantable); the client id must belong to the caller's business.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function softDeleteClientAction(formData: FormData) {
  "use server";
  const id = String(formData.get("id") || "");
  const back = UUID_RE.test(id) ? `/clients/${id}` : "/clients";
  const ctx = await authorizeOrRedirect("manager", back, { action: "softDeleteClientAction" });
  await ownsOrRedirect(ctx, "clients", id, back);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("clients")
    .update({ deleted: true, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .select("id");
  // Error (e.g. the `deleted` column is missing) or 0 rows changed (not this
  // business's client / not allowed): never show a success toast.
  if (error || !data || data.length === 0) {
    if (error) console.error("[clients] soft-delete failed:", error.code);
    redirect(`${back}?toast=failed`);
  }
  revalidatePath("/clients");
  revalidatePath(`/clients/${id}`);
  redirect("/clients?toast=deleted");
}

async function restoreClientAction(formData: FormData) {
  "use server";
  const id = String(formData.get("id") || "");
  const back = UUID_RE.test(id) ? `/clients/${id}` : "/clients";
  const ctx = await authorizeOrRedirect("manager", back, { action: "restoreClientAction" });
  await ownsOrRedirect(ctx, "clients", id, back);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("clients")
    .update({ deleted: false, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .select("id");
  if (error || !data || data.length === 0) {
    if (error) console.error("[clients] restore failed:", error.code);
    redirect(`${back}?toast=failed`);
  }
  revalidatePath("/clients");
  revalidatePath(`/clients/${id}`);
  redirect(`/clients/${id}?toast=restored`);
}

export default async function ClientDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const t = await getT();
  const business = await getBusiness();
  // AC13 / D1: display only — each action re-checks with authorize().
  const { can } = await getPageCaps();
  const currency = business?.currency ?? "EUR";
  const supabase = await createClient();

  const { data: cData } = await supabase.from("clients").select("*").eq("id", params.id).maybeSingle();
  if (!cData) notFound();
  const client = cData as any;

  const { data: rData } = await supabase
    .from("rentals")
    .select("*, vehicle:vehicles(id, make, model, plate)")
    .eq("client_id", client.id)
    .order("pickup_at", { ascending: false });
  const rentals = (rData ?? []) as any[];
  const clientDocs = await signClientDocs(client.documents ?? []);

  const counted = rentals.filter((r) => r.status !== "CANCELLED");
  const totalSpent = counted.reduce((s, r) => s + (r.paid_cents ?? 0), 0);
  const contact: [React.ReactNode, string | null][] = [
    [<Phone key="p" className="h-4 w-4" />, client.phone],
    [<Mail key="m" className="h-4 w-4" />, client.email],
    [<MapPin key="a" className="h-4 w-4" />, client.address],
  ];
  const hasTextDocs = !!(client.country || client.id_number || client.license_number);

  return (
    <div className="space-y-6">
      <Link href="/clients" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> {t("Back to clients")}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold">{client.full_name}</h1>
            {client.deleted && (
              <span className="inline-flex items-center rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-medium text-rose-700">
                {t("Deleted")}
              </span>
            )}
          </div>
          <div className="mt-2 flex flex-col gap-1 text-sm text-muted-foreground">
            {contact
              .filter(([, v]) => v)
              .map(([icon, v], i) => (
                <span key={i} className="flex items-center gap-2">
                  {icon} {v}
                </span>
              ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!client.deleted && can.rentals && (
            <Link
              href={`/rentals/new?client=${client.id}`}
              className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" /> {t("New rental")}
            </Link>
          )}
          <Link
            href={`/clients/${client.id}/edit`}
            className="inline-flex h-10 items-center gap-2 rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted"
          >
            <Pencil className="h-4 w-4" /> {t("Edit")}
          </Link>
        </div>
      </div>

      {client.deleted && (
        <p className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700">
          {t("This client is deleted. Their history is kept here, but they won't appear in the active list or when creating new rentals until restored.")}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label={t("Rentals")} value={String(counted.length)} />
        <StatCard label={t("Total spent")} value={formatMoney(totalSpent, currency)} />
        <StatCard label={t("Last rental")} value={rentals[0] ? formatDate(rentals[0].pickup_at) : "—"} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("Documents")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {hasTextDocs && (
            <dl className="grid grid-cols-2 gap-y-3 text-sm sm:grid-cols-3">
              {client.country && <Info k={t("Country")} v={client.country} />}
              {client.id_number && <Info k={t("ID / Passport")} v={client.id_number} />}
              {client.license_number && <Info k={t("Driver's license")} v={client.license_number} />}
            </dl>
          )}
          <div>
            {hasTextDocs && <p className="mb-3 text-sm font-medium">{t("Document photos")}</p>}
            <ClientDocuments clientId={client.id} initial={clientDocs} canRemove={can.manager} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("Rental history")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {rentals.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("No rentals yet.")}</p>
          ) : (
            rentals.map((r) => {
              const inner = (
                <>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {r.vehicle ? `${r.vehicle.make} ${r.vehicle.model}` : t("Vehicle")}{" "}
                    <span className="text-muted-foreground">{r.vehicle?.plate}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(r.pickup_at)} → {formatDate(r.return_at)} · {formatMoney(r.total_cents, currency)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <PaymentStatusBadge paid_cents={r.paid_cents} total_cents={r.total_cents} />
                  <RentalStatusBadge status={r.status} />
                </div>
                </>
              );
              // No link into Rentals for someone without that section (D1).
              return can.rentals ? (
                <Link
                  key={r.id}
                  href={`/rentals/${r.id}`}
                  className="flex items-center justify-between gap-3 rounded-md border border-border p-3 hover:bg-muted"
                >
                  {inner}
                </Link>
              ) : (
                <div key={r.id} className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
                  {inner}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {client.notes && (
        <Card>
          <CardHeader>
            <CardTitle>{t("Notes")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{client.notes}</p>
          </CardContent>
        </Card>
      )}

      <div className="pt-2">
        {!can.manager ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t("Deleting or restoring a client is done by the owner or a manager.")}
          </p>
        ) : client.deleted ? (
          <form action={restoreClientAction}>
            <input type="hidden" name="id" value={client.id} />
            <button type="submit" className="text-sm font-medium text-emerald-700 hover:underline">
              {t("Restore this client")}
            </button>
          </form>
        ) : (
          <ConfirmButton
            action={softDeleteClientAction}
            id={client.id}
            message={t("Delete this client? Their past rentals and payments are kept — the client just moves to the 'Deleted' filter and won't appear when creating new rentals. You can restore them anytime.")}
            className="text-sm font-medium text-rose-600 hover:underline"
          >
            {t("Delete this client")}
          </ConfirmButton>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="pt-5">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-xl font-semibold">{value}</p>
      </CardContent>
    </Card>
  );
}

function Info({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="font-medium">{v}</dd>
    </div>
  );
}
