import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { currentUserCan, getBusiness } from "@/lib/business";
import { rentalDays } from "@/lib/format";
import { extrasSum } from "@/lib/extras";
import { sanitizePriceRules } from "@/lib/rental-price";
import { PageHeader } from "@/components/page-header";
import { EditRentalForm } from "../edit-rental-form";
import { getT } from "@/lib/i18n/server";
import { getPageCaps } from "@/lib/page-caps";
// SEC-02 phase E: the save action lives in ./actions.ts (guarded + tested).
import { updateRentalAction } from "./actions";

export default async function EditRentalPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const t = await getT();
  const business = await getBusiness();
  const supabase = await createClient();

  const { data: rData } = await supabase.from("rentals").select("*").eq("id", params.id).maybeSingle();
  if (!rData) notFound();

  const [{ data: cars }, { data: clients }, { data: rules }, canOverride, { can }] = await Promise.all([
    supabase
      .from("vehicles")
      .select("id, make, model, plate, daily_price_cents, weekly_price_cents, monthly_price_cents")
      .eq("archived", false)
      .order("make", { ascending: true }),
    supabase.from("clients").select("id, full_name").eq("deleted", false).order("full_name", { ascending: true }),
    supabase.from("price_rules").select("id, vehicle_id, label, start_date, end_date, adjust_type, adjust_value"),
    // SEC-02 E2: without `pricing.override` the price is read-only (M1-01 mockup 3b).
    currentUserCan("pricing.override"),
    // QA SEC-02-F D-3: deposit up needs payments.record, down needs payments.refund.
    getPageCaps(),
  ]);

  return (
    <div>
      <PageHeader title={t("Edit rental")} subtitle={t("Change the booking details")} />
      <EditRentalForm
        action={updateRentalAction}
        rental={rData}
        cars={cars ?? []}
        clients={clients ?? []}
        currency={business?.currency ?? "EUR"}
        depositsEnabled={!!business?.deposits_enabled}
        rules={sanitizePriceRules(rules)}
        // Same day count as the save action (rentalDays), so the preview matches.
        storedDays={rData.open_ended ? 0 : rentalDays(rData.pickup_at, rData.return_at)}
        storedExtrasCents={extrasSum((rData as any).extras ?? [])}
        canOverride={canOverride}
        canRecordPayment={can["payments.record"]}
        canRefund={can["payments.refund"]}
      />
    </div>
  );
}
