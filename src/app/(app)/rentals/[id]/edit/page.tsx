import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getBusiness } from "@/lib/business";
import { PageHeader } from "@/components/page-header";
import { EditRentalForm } from "../edit-rental-form";
import { getT } from "@/lib/i18n/server";
// SEC-02 phase E: the save action lives in ./actions.ts (guarded + tested).
import { updateRentalAction } from "./actions";

export default async function EditRentalPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const t = await getT();
  const business = await getBusiness();
  const supabase = await createClient();

  const { data: rData } = await supabase.from("rentals").select("*").eq("id", params.id).maybeSingle();
  if (!rData) notFound();

  const [{ data: cars }, { data: clients }] = await Promise.all([
    supabase
      .from("vehicles")
      .select("id, make, model, plate, daily_price_cents")
      .eq("archived", false)
      .order("make", { ascending: true }),
    supabase.from("clients").select("id, full_name").eq("deleted", false).order("full_name", { ascending: true }),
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
      />
    </div>
  );
}
