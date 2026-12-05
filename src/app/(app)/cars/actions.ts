"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireBusiness } from "@/lib/business";
import { numberToCents } from "@/lib/format";
import type { VehicleStatus } from "@/lib/types";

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

export async function createVehicle(
  _prev: VehicleFormState,
  formData: FormData
): Promise<VehicleFormState> {
  const business = await requireBusiness();
  const data = parseVehicle(formData);

  if (!data.make || !data.model) return { error: "Make and model are required." };
  if (!data.plate) return { error: "Registration plate is required." };

  const supabase = await createClient();
  const { error } = await supabase.from("vehicles").insert({
    business_id: business.id,
    ...data,
  });
  if (error) return { error: error.message };

  revalidatePath("/cars");
  redirect("/cars?toast=created");
}

export async function updateVehicle(
  _prev: VehicleFormState,
  formData: FormData
): Promise<VehicleFormState> {
  await requireBusiness();
  const id = String(formData.get("id") || "");
  if (!id) return { error: "Missing vehicle id." };

  const data = parseVehicle(formData);
  if (!data.make || !data.model) return { error: "Make and model are required." };
  if (!data.plate) return { error: "Registration plate is required." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("vehicles")
    .update({ ...data, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { error: error.message };

  revalidatePath("/cars");
  revalidatePath(`/cars/${id}`);
  redirect(`/cars/${id}?toast=saved`);
}

export async function setVehicleStatus(id: string, status: VehicleStatus) {
  await requireBusiness();
  const supabase = await createClient();
  await supabase
    .from("vehicles")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id);
  revalidatePath("/cars");
  revalidatePath(`/cars/${id}`);
}

export async function archiveVehicle(formData: FormData) {
  await requireBusiness();
  const id = String(formData.get("id") || "");
  if (!id) return;
  const supabase = await createClient();
  await supabase
    .from("vehicles")
    .update({ archived: true, status: "UNAVAILABLE", updated_at: new Date().toISOString() })
    .eq("id", id);
  revalidatePath("/cars");
  redirect("/cars?toast=archived");
}
