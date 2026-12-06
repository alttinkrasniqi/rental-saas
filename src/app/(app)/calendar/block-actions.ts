"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorize, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import { parseIsoDate } from "@/lib/money-rules";
import { getT } from "@/lib/i18n/server";

export type BlockState = { error?: string };

const FAILED = "That didn't work and nothing was changed. Please try again.";

// SEC-02 E (plan §4.5 row 1, PDR-0008 D8): maintenance blocks need the `cars`
// section (agents see the calendar but can't block cars); the car / block id
// from the browser must belong to the caller's business.
async function guard(action: string, table: "vehicles" | "maintenance_blocks", id: string): Promise<{ ctx: AuthzContext } | { error: string }> {
  try {
    const ctx = await authorize("cars", { action });
    await ctx.assertOwns(table, id);
    return { ctx };
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
}

// Create a maintenance block for a car over an inclusive date range. Rejects if
// the car already has an open booking in that window — you don't take a rented
// car in for service without dealing with the booking first.
export async function createMaintenanceBlock(formData: FormData): Promise<BlockState> {
  const vehicleId = String(formData.get("vehicle_id") || "");
  const g = await guard("createMaintenanceBlock", "vehicles", vehicleId);
  if ("error" in g) return { error: g.error };
  const { ctx } = g;
  const supabase = await createClient();
  const t = await getT();

  const startRaw = String(formData.get("start_date") || "").trim();
  const endRaw = String(formData.get("end_date") || "").trim() || startRaw;
  const reason = String(formData.get("reason") || "").trim().slice(0, 300) || null;

  if (!startRaw) return { error: t("Please choose the days to block.") };
  const start = parseIsoDate(startRaw);
  const end = parseIsoDate(endRaw);
  if (!start || !end) return { error: t("Enter a valid date.") };
  if (end < start) return { error: t("The end date must be on or after the start date.") };

  // Don't block a car that is booked during the window.
  const { data: ov, error: ovErr } = await supabase
    .from("rentals")
    .select("id")
    .eq("vehicle_id", vehicleId)
    .eq("business_id", ctx.businessId)
    .in("status", ["ACTIVE", "RESERVED"])
    .lt("pickup_at", `${end}T23:59:59`)
    .gt("return_at", `${start}T00:00:00`);
  if (ovErr) return { error: t(FAILED) };
  if (ov && ov.length > 0) return { error: t("This car has a booking in those days. Free it first, or pick other days.") };

  const { error } = await supabase.from("maintenance_blocks").insert({
    business_id: ctx.businessId,
    vehicle_id: vehicleId,
    start_date: start,
    end_date: end,
    reason,
  });
  if (error) {
    console.error("[blocks] create failed:", error.code);
    return { error: t(FAILED) };
  }

  revalidatePath("/calendar");
  revalidatePath("/cars");
  revalidatePath("/dashboard");
  return {};
}

export async function deleteMaintenanceBlock(formData: FormData): Promise<BlockState> {
  const id = String(formData.get("id") || "");
  const g = await guard("deleteMaintenanceBlock", "maintenance_blocks", id);
  if ("error" in g) return { error: g.error };
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("maintenance_blocks")
    .delete()
    .eq("id", id)
    .eq("business_id", g.ctx.businessId)
    .select("id");
  if (error || !Array.isArray(data) || data.length !== 1) {
    if (error) console.error("[blocks] delete failed:", error.code);
    return { error: (await getT())(FAILED) };
  }

  revalidatePath("/calendar");
  revalidatePath("/cars");
  revalidatePath("/dashboard");
  return {};
}
