"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { authorize, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage, authorizeOrRedirect, ownsOrRedirect, withToast } from "@/lib/action-errors";
import { getT } from "@/lib/i18n/server";
import { numberToCents } from "@/lib/format";
import type { VehicleStatus } from "@/lib/types";
import { isManualCarStatus } from "@/lib/availability";

export type VehicleFormState = { error?: string };

function intOrNull(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = parseInt(s, 10);
  return Number.isNaN(n) ? null : n;
}

function moneyToCents(v: FormDataEntryValue | null): number {
  const s = String(v ?? "").trim().replace(",", ".");
  if (!s) return 0;
  const n = Number(s);
  return Number.isNaN(n) ? 0 : numberToCents(n);
}

function dateOrNull(v: FormDataEntryValue | null): string | null {
  const s = String(v ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function centsOrNull(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim().replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isNaN(n) ? null : numberToCents(n);
}

function parseVehicle(formData: FormData) {
  return {
    make: String(formData.get("make") || "").trim(),
    model: String(formData.get("model") || "").trim(),
    year: intOrNull(formData.get("year")),
    plate: String(formData.get("plate") || "").trim().toUpperCase(),
    vin: String(formData.get("vin") || "").trim().toUpperCase() || null,
    color: String(formData.get("color") || "").trim() || null,
    fuel_type: String(formData.get("fuel_type") || "").trim() || null,
    transmission: String(formData.get("transmission") || "").trim() || null,
    mileage: intOrNull(formData.get("mileage")),
    seats: intOrNull(formData.get("seats")),
    doors: intOrNull(formData.get("doors")),
    daily_price_cents: moneyToCents(formData.get("daily_price")),
    weekly_price_cents: centsOrNull(formData.get("weekly_price")),
    monthly_price_cents: centsOrNull(formData.get("monthly_price")),
    status: (String(formData.get("status") || "AVAILABLE") as VehicleStatus),
    insurance_expiry: dateOrNull(formData.get("insurance_expiry")),
    registration_expiry: dateOrNull(formData.get("registration_expiry")),
    inspection_expiry: dateOrNull(formData.get("inspection_expiry")),
    service_due: dateOrNull(formData.get("service_due")),
    service_interval_km: intOrNull(formData.get("service_interval_km")),
    last_service_km: intOrNull(formData.get("last_service_km")),
    notes: String(formData.get("notes") || "").trim() || null,
  };
}

// SEC-02 E (plan §4.5 row 3, PDR-0008): every car action needs the `cars`
// section; every car id from the browser must belong to the caller's business.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FAILED = "That didn't work and nothing was changed. Please try again.";
// ADR-0005 (VEH-00a): only manual holds are stored. AVAILABLE = "no hold".
// A stale RENTED / RESERVED sent by the car form (an old tab) means "no hold";
// anything else is refused. setVehicleStatus refuses RENTED / RESERVED.
const CALCULATED_ONLY: readonly string[] = ["RENTED", "RESERVED"];
function manualStatusFromForm(raw: string): VehicleStatus | null {
  if (isManualCarStatus(raw)) return raw;
  if (CALCULATED_ONLY.includes(raw)) return "AVAILABLE";
  return null;
}

async function saveFailed(where: string, error: { code?: string; message?: string } | null): Promise<VehicleFormState> {
  const t = await getT();
  if (error && (error.code === "23505" || /duplicate|unique/i.test(error.message ?? ""))) {
    return { error: t("A car with this plate already exists.") };
  }
  console.error(`[cars] ${where} failed:`, error?.code ?? "no row");
  return { error: t(FAILED) };
}

export async function createVehicle(
  _prev: VehicleFormState,
  formData: FormData
): Promise<VehicleFormState> {
  let ctx: AuthzContext;
  try {
    ctx = await authorize("cars", { action: "createVehicle" });
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const data = parseVehicle(formData);

  if (!data.make || !data.model) return { error: "Make and model are required." };
  if (!data.plate) return { error: "Registration plate is required." };
  data.status = manualStatusFromForm(data.status) ?? "AVAILABLE";

  const supabase = await createClient();
  const { error } = await supabase.from("vehicles").insert({
    business_id: ctx.businessId,
    ...data,
  });
  if (error) return saveFailed("create", error);

  revalidatePath("/cars");
  redirect("/cars?toast=created");
}

export async function updateVehicle(
  _prev: VehicleFormState,
  formData: FormData
): Promise<VehicleFormState> {
  const id = String(formData.get("id") || "");
  let ctx: AuthzContext;
  try {
    ctx = await authorize("cars", { action: "updateVehicle" });
    await ctx.assertOwns("vehicles", id);
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }

  const data = parseVehicle(formData);
  if (!data.make || !data.model) return { error: "Make and model are required." };
  if (!data.plate) return { error: "Registration plate is required." };
  const manual = manualStatusFromForm(data.status);
  if (!manual) return saveFailed("update", null);
  data.status = manual;

  const supabase = await createClient();
  const { data: updated, error } = await supabase
    .from("vehicles")
    .update({ ...data, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .select("id");
  if (error || !Array.isArray(updated) || updated.length !== 1) return saveFailed("update", error);

  revalidatePath("/cars");
  revalidatePath(`/cars/${id}`);
  redirect(`/cars/${id}?toast=saved`);
}

// Called from the car page's status buttons (not a form): refusals redirect
// back to the car with a toast.
export async function setVehicleStatus(id: string, status: VehicleStatus) {
  const back = typeof id === "string" && UUID_RE.test(id) ? `/cars/${id}` : "/cars";
  const ctx = await authorizeOrRedirect("cars", back, { action: "setVehicleStatus" });
  await ownsOrRedirect(ctx, "vehicles", id, back);
  if (!isManualCarStatus(status)) redirect(withToast(back, "failed"));
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("vehicles")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .select("id");
  if (error || !Array.isArray(data) || data.length !== 1) redirect(withToast(back, "failed"));
  revalidatePath("/cars");
  revalidatePath(`/cars/${id}`);
}

export async function archiveVehicle(formData: FormData) {
  const id = String(formData.get("id") || "");
  const back = UUID_RE.test(id) ? `/cars/${id}` : "/cars";
  const ctx = await authorizeOrRedirect("cars", back, { action: "archiveVehicle" });
  await ownsOrRedirect(ctx, "vehicles", id, back);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("vehicles")
    .update({ archived: true, status: "UNAVAILABLE", updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .select("id");
  if (error || !Array.isArray(data) || data.length !== 1) redirect(withToast(back, "failed"));
  revalidatePath("/cars");
  redirect("/cars?toast=archived");
}
