"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";

export type CarDetails = {
  year: number | null;
  color: string | null;
  fuel_type: string | null;
  transmission: string | null;
  seats: number | null;
  doors: number | null;
  daily_price_cents: number;
  description: string | null;
};

// SECURITY (SEC-02 phase B): master key → authorize("website") + assertOwns("vehicles")
// (RLS client) BEFORE the admin client; the write is also pinned to ctx.businessId.
export async function saveCarDetails(
  vehicleId: string,
  d: CarDetails
): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!vehicleId) return { ok: false, error: "Missing car." };
    const ctx = await authorize("website", { action: "saveCarDetails" });
    await ctx.assertOwns("vehicles", vehicleId);
    const business = { id: ctx.businessId };
    const admin = createAdminClient();

    const { data: updated, error } = await admin
      .from("vehicles")
      .update({
        year: d.year,
        color: d.color,
        fuel_type: d.fuel_type,
        transmission: d.transmission,
        seats: d.seats,
        doors: d.doors,
        daily_price_cents: d.daily_price_cents,
        description: d.description,
      })
      .eq("id", vehicleId)
      .eq("business_id", business.id)
      .select("id")
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (!updated) return { ok: false, error: "That car was not found." };

    revalidatePath("/s/[slug]", "page");
    revalidatePath("/website");
    return { ok: true };
  } catch (e: any) {
    const authzMsg = await actionErrorMessage(e);
    if (authzMsg) return { ok: false, error: authzMsg };
    if (e?.message === "NO_BUSINESS") return { ok: false, error: "Please sign in again." };
    return { ok: false, error: e?.message || "Save failed." };
  }
}
