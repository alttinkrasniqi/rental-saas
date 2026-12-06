"use server";

// SEC-02 phase E (plan §4.5 row 17, F-2, known issue #31, QA-D-3). Moved out of
// edit/page.tsx (it was an inline "use server" function with no business or
// role check) so it can be tested.
//
// Order: authorize("rentals") → the rental, car and client must be this
// business's → money fields checked by editMoneyNeeds (rental-edit-rules.ts):
// a changed rate/typed total needs `pricing.override`, a raised deposit
// `payments.record`, a lowered deposit `payments.refund`, and the deposit can
// never go below what was already returned or kept.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorize, isAuthzError, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import { logAudit } from "@/lib/audit";
import { rentalDays } from "@/lib/format";
import { isOverlapViolation } from "@/lib/db-errors";
import { extrasSum } from "@/lib/extras";
import { parseOptionalAmountCents, sumCents } from "@/lib/money-rules";
import { editMoneyNeeds } from "@/lib/rental-edit-rules";
import type { Switch } from "@/lib/permissions";
import { getT } from "@/lib/i18n/server";
import type { EditState } from "../edit-rental-form";

function combine(dateStr: string, timeStr: string, fallbackTime: string): Date | null {
  if (!dateStr) return null;
  const t = timeStr || fallbackTime;
  const d = new Date(`${dateStr}T${t}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// i18n keys (src/lib/i18n/dict.ts); translated on the server because the form
// renders `state.error` as-is.
const OVERLAP_MSG = "This car is already booked for those dates{who}. Pick different dates or another car.";
const SWITCH_MSG: Record<Switch, string> = {
  "pricing.override": "You're not allowed to change the price. Keep the price as it was, or ask the owner.",
  "payments.record": "You're not allowed to take a deposit. Ask the owner.",
  "payments.refund": "You're not allowed to lower the deposit. To give it back, the owner or a manager records it in the Deposit section.",
  "rentals.void": "You're not allowed to do this. If you need it, ask the owner.",
  "requests.decide": "You're not allowed to do this. If you need it, ask the owner.",
  "finance.write": "You're not allowed to do this. If you need it, ask the owner.",
};
const DEPOSIT_BELOW_MOVED = "The deposit can't be lower than what was already returned or kept. Nothing was changed.";

export async function updateRentalAction(_prev: EditState, formData: FormData): Promise<EditState> {
  const id = String(formData.get("id") || "");
  const clientId = String(formData.get("client_id") || "");
  const vehicleId = String(formData.get("vehicle_id") || "");

  let ctx: AuthzContext;
  try {
    ctx = await authorize("rentals", { action: "updateRentalAction" });
    await ctx.assertOwns("rentals", id);
    if (vehicleId) await ctx.assertOwns("vehicles", vehicleId);
    if (clientId) await ctx.assertOwns("clients", clientId);
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const t = await getT();
  if (!clientId) return { error: t("Please choose a client.") };
  if (!vehicleId) return { error: t("Please choose a car.") };

  const supabase = await createClient();
  const openEnded = !!formData.get("open_ended");

  const pickup = combine(String(formData.get("pickup_date") || ""), String(formData.get("pickup_time") || ""), "09:00");
  if (!pickup) return { error: t("Please choose a pickup date.") };

  let ret: Date;
  if (openEnded) {
    ret = pickup;
  } else {
    const parsed = combine(String(formData.get("return_date") || ""), String(formData.get("return_time") || ""), "18:00");
    if (!parsed) return { error: t("Please choose a return date (or turn on the flexible option).") };
    if (parsed <= pickup) return { error: t("The return date must be after the pickup date.") };
    ret = parsed;

    // Double-booking check, excluding this rental itself. Only OPEN rentals
    // block a car (the one availability rule, src/lib/availability.ts).
    const { data: clash } = await supabase
      .from("rentals")
      .select("id, client:clients(full_name)")
      .eq("vehicle_id", vehicleId)
      .eq("business_id", ctx.businessId)
      .in("status", ["ACTIVE", "RESERVED"])
      .neq("id", id)
      .lt("pickup_at", ret.toISOString())
      .gt("return_at", pickup.toISOString());
    if (clash && clash.length > 0) {
      const who = (clash[0] as any).client?.full_name ? ` (${(clash[0] as any).client.full_name})` : "";
      return { error: t(OVERLAP_MSG, { who }) };
    }
  }

  // Current state: money fields (for the switch rules), the stored extras (kept
  // in a recalculated total) and the car (to sync vehicle statuses).
  const [curRes, movesRes] = await Promise.all([
    supabase
      .from("rentals")
      .select("vehicle_id, status, extras, daily_rate_cents, total_cents, deposit_cents")
      .eq("id", id)
      .eq("business_id", ctx.businessId)
      .maybeSingle(),
    supabase.from("deposit_transactions").select("amount_cents").eq("rental_id", id).eq("business_id", ctx.businessId),
  ]);
  if (curRes.error || !curRes.data || movesRes.error) return { error: t("Could not save the rental. Please try again.") };
  const cur = curRes.data as any;
  const extrasCents = extrasSum((cur.extras as any) ?? []);

  // Money: parsed on the server; invalid input is refused, never read as 0.
  const rateIn = parseOptionalAmountCents(formData.get("daily_rate"));
  const totalField = String(formData.get("total") ?? "").trim();
  const totalIn = parseOptionalAmountCents(totalField);
  // The deposit field is not rendered when deposits are off and none was
  // taken: a missing field means "unchanged", an emptied field means 0.
  const depositRaw = formData.get("deposit");
  const depositIn = depositRaw === null ? { ok: true as const, cents: typeof cur.deposit_cents === "number" ? cur.deposit_cents : 0 } : parseOptionalAmountCents(depositRaw);
  if (!rateIn.ok || !totalIn.ok || !depositIn.ok) return { error: t("Enter a valid amount.") };

  const days = rentalDays(pickup, ret);
  const dailyRateCents = rateIn.cents;
  // Field left as-is = the full total the owner sees (already includes extras).
  // Field cleared = recalculate from days × rate, then re-add the stored extras.
  const totalComputed = openEnded || !totalField;
  const totalCents = openEnded ? 0 : totalField ? totalIn.cents : days * dailyRateCents + extrasCents;
  const depositCents = depositIn.cents;

  const verdict = editMoneyNeeds({
    before: { dailyRateCents: cur.daily_rate_cents, totalCents: cur.total_cents, depositCents: cur.deposit_cents },
    after: { dailyRateCents, totalCents, depositCents },
    totalComputed,
    depositMovedCents: sumCents((movesRes.data ?? []) as any[]),
  });
  if (!verdict.ok) return { error: t(DEPOSIT_BELOW_MOVED) };
  for (const sw of verdict.needs) {
    // Second guard per switch: refusals are logged for the owner like any other.
    try {
      await authorize(sw, { action: "updateRentalAction" });
    } catch (e) {
      if (isAuthzError(e) && (e.code === "FORBIDDEN" || e.code === "OWNER_ONLY")) return { error: t(SWITCH_MSG[sw]) };
      const error = await actionErrorMessage(e);
      if (error) return { error };
      throw e;
    }
  }

  const method = String(formData.get("payment_method") || "").trim().slice(0, 40) || null;
  const notes = String(formData.get("notes") || "").trim() || null;

  const { data: updated, error } = await supabase
    .from("rentals")
    .update({
      client_id: clientId,
      vehicle_id: vehicleId,
      open_ended: openEnded,
      pickup_at: pickup.toISOString(),
      return_at: ret.toISOString(),
      daily_rate_cents: dailyRateCents,
      total_cents: totalCents,
      deposit_cents: depositCents,
      payment_method: method,
      notes,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .select("id");
  if (error || !Array.isArray(updated) || updated.length !== 1) {
    // DB guard (rentals_no_overlap) caught a booking that raced past the check.
    if (isOverlapViolation(error)) return { error: t(OVERLAP_MSG, { who: "" }) };
    console.error("[rentals] edit failed:", error?.code ?? "no row");
    return { error: t("Could not save the rental. Please try again.") };
  }

  if (verdict.needs.length > 0) {
    await logAudit({
      action: "rental_money_edited",
      entity: "rental",
      entityId: id,
      ctx,
      metadata: {
        daily_rate_cents: [cur.daily_rate_cents ?? null, dailyRateCents],
        total_cents: [cur.total_cents ?? null, totalCents],
        deposit_cents: [cur.deposit_cents ?? null, depositCents],
      },
    });
  }

  // Keep vehicle statuses sensible when the booking is live and the car changed.
  if (cur.status === "ACTIVE" || cur.status === "RESERVED") {
    const now = new Date().toISOString();
    if (cur.vehicle_id && cur.vehicle_id !== vehicleId) {
      await supabase.from("vehicles").update({ status: "AVAILABLE", updated_at: now }).eq("id", cur.vehicle_id).eq("business_id", ctx.businessId);
    }
    await supabase
      .from("vehicles")
      .update({ status: cur.status === "ACTIVE" ? "RENTED" : "RESERVED", updated_at: now })
      .eq("id", vehicleId)
      .eq("business_id", ctx.businessId);
  }

  revalidatePath(`/rentals/${id}`);
  revalidatePath("/rentals");
  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  redirect(`/rentals/${id}?toast=saved`);
}
