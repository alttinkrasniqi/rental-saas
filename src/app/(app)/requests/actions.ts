"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorize, type AuthzContext } from "@/lib/authorize";
import { logAudit } from "@/lib/audit";
import { actionErrorMessage } from "@/lib/action-errors";
import { getT } from "@/lib/i18n/server";
import { notifyBookingConfirmed } from "@/lib/notify";
import { formatMoney } from "@/lib/format";
import { bookingDay, maintenanceBlocksFor } from "@/lib/rental-guards.server";

// SECURITY (SEC-02 E, PDR-0008): these back the Approve / Decline buttons and
// need the `requests.decide` switch (owner, manager and agent by default; the
// owner can switch it off per person). The request id must belong to the
// caller's business (assertOwns), and both are restricted to online requests so
// a crafted call can never cancel or flip a normal manual rental. (Known issue
// #43: the old comment said "owner only", which was never true.)

const FAILED = "That didn't work and nothing was changed. Please try again.";
const APPROVE_MAINTENANCE_MSG =
  "This car is blocked for maintenance on those days. Move the maintenance or decline the request.";

async function guard(action: string, id: string): Promise<{ ctx: AuthzContext } | { error: string }> {
  try {
    const ctx = await authorize("requests.decide", { action });
    await ctx.assertOwns("rentals", id);
    return { ctx };
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
}

function refresh() {
  revalidatePath("/requests");
  revalidatePath("/s/[slug]", "page");
  revalidatePath("/dashboard");
  revalidatePath("/rentals");
  revalidatePath("/calendar");
}

// Approve: confirm the online booking (it becomes a normal rental).
export async function approveRequest(id: string): Promise<{ ok: boolean; error?: string }> {
  const g = await guard("approveRequest", id);
  if ("error" in g) return { ok: false, error: g.error };
  const business = g.ctx.business;
  try {
    const supabase = await createClient();

    // VEH-00a (#41, ADR-0005): a maintenance block added after the request came
    // in must stop the approval. Checked on Europe/Tirane local days.
    const { data: req, error: readErr } = await supabase
      .from("rentals")
      .select("vehicle_id, pickup_at, return_at, open_ended")
      .eq("id", id)
      .eq("business_id", business.id)
      .eq("source", "online")
      .maybeSingle();
    if (readErr || !req) {
      if (readErr) console.error("[requests] approve read failed:", readErr.code);
      return { ok: false, error: (await getT())(FAILED) };
    }
    const r0 = req as { vehicle_id: string | null; pickup_at: string; return_at: string; open_ended: boolean | null };
    if (r0.vehicle_id) {
      const fromDay = bookingDay(null, r0.pickup_at);
      const toDay = r0.open_ended ? fromDay : bookingDay(null, r0.return_at);
      const maint = await maintenanceBlocksFor(supabase, business.id, r0.vehicle_id, fromDay, toDay);
      if (maint.blocked) return { ok: false, error: (await getT())(APPROVE_MAINTENANCE_MSG) };
    }

    const { data: changed, error } = await supabase
      .from("rentals")
      .update({ approved: true })
      .eq("id", id)
      .eq("business_id", business.id)
      .eq("source", "online")
      .select("id");
    if (error || !Array.isArray(changed) || changed.length !== 1) {
      if (error) console.error("[requests] approve failed:", error.code);
      return { ok: false, error: (await getT())(FAILED) };
    }

    // Best-effort confirmation email to the client.
    try {
      const { data: r } = await supabase
        .from("rentals")
        .select("pickup_at, return_at, total_cents, open_ended, vehicle:vehicles(make, model, plate), client:clients(email)")
        .eq("id", id)
        .single();
      const row = r as any;
      const email = row?.client?.email;
      if (email) {
        const v = row.vehicle;
        await notifyBookingConfirmed({
          to: email,
          replyTo: business.email || undefined,
          businessName: business.name,
          businessPhone: business.phone,
          carName: v ? `${v.make} ${v.model}` : undefined,
          plate: v?.plate,
          from: row.pickup_at,
          to_date: row.return_at,
          totalText: row.open_ended ? null : row.total_cents ? formatMoney(row.total_cents, business.currency || "EUR") : null,
          openEnded: !!row.open_ended,
          businessId: business.id,
        });
      }
    } catch {}

    refresh();
    return { ok: true };
  } catch (e) {
    console.error("[requests] failed:", e instanceof Error ? e.name : typeof e);
    return { ok: false, error: (await getT())(FAILED) };
  }
}

// Decline (DAT-01 2a, ADR-0006): the online request is CANCELLED, not deleted —
// the record stays (the rentals list hides unapproved online rows). Only a
// still-pending request qualifies: online, not approved, RESERVED, nothing paid,
// no deposit recorded (#82). Anything else updates zero rows and is refused
// (cancel it from its page).
// VEH-00a (#29): nothing is written to the car — its badge is calculated from
// open rentals, so a declined request frees it automatically.
const DECLINE_NOT_PENDING =
  "This booking is already approved or has payments. Cancel it from the booking page instead.";

export async function declineRequest(id: string, reason?: string | null): Promise<{ ok: boolean; error?: string }> {
  const g = await guard("declineRequest", id);
  if ("error" in g) return { ok: false, error: g.error };
  const business = g.ctx.business;
  const why = typeof reason === "string" && reason.trim() ? reason.trim().slice(0, 500) : null;
  const now = new Date().toISOString();
  try {
    const supabase = await createClient();
    const { data: changed, error } = await supabase
      .from("rentals")
      .update({ status: "CANCELLED", updated_at: now, cancel_reason: why, cancelled_by: g.ctx.userId, cancelled_at: now })
      .eq("id", id)
      .eq("business_id", business.id)
      .eq("source", "online")
      .eq("approved", false)
      .eq("status", "RESERVED")
      .eq("paid_cents", 0)
      .eq("deposit_cents", 0) // #82: a recorded deposit means money is involved -> cancel from the rental page
      .select("id");
    if (error) {
      console.error("[requests] decline failed:", error.code);
      return { ok: false, error: (await getT())(FAILED) };
    }
    if (!Array.isArray(changed) || changed.length !== 1) {
      return { ok: false, error: (await getT())(DECLINE_NOT_PENDING) };
    }
    await logAudit({
      action: "request_declined",
      entity: "rental",
      entityId: id,
      ctx: g.ctx,
      metadata: { reason: why },
    });
    refresh();
    return { ok: true };
  } catch (e) {
    console.error("[requests] failed:", e instanceof Error ? e.name : typeof e);
    return { ok: false, error: (await getT())(FAILED) };
  }
}
