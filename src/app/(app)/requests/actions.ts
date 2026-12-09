"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorize, isAuthzError, type AuthzContext } from "@/lib/authorize";
import { logAudit } from "@/lib/audit";
import { actionErrorMessage } from "@/lib/action-errors";
import { getT } from "@/lib/i18n/server";
import { notifyBookingConfirmed } from "@/lib/notify";
import { formatMoney } from "@/lib/format";
import { bookingDay, maintenanceBlocksFor } from "@/lib/rental-guards.server";
import { normalizePhone } from "@/lib/phone";
import { REQUEST_ACTION_MESSAGES, requestCodeForDb, type RequestActionCode } from "@/lib/booking-requests";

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

// =============================================================================
// BKG-01b / BKG-02 (PRs 3.13 + 3.14, PDR-0007 incl. founder addendum F1):
// decisions on BOOKING REQUESTS (table booking_requests). The two functions
// above (approveRequest / declineRequest) stay for OLD unapproved online rentals
// until the founder's count F4 is 0 (PR 3.15 removes them).
//
// Every action: authorize(capability) -> the id belongs to this business
// (assertOwns, RLS client) -> input checked -> ONE database function, which
// re-checks the permission (has_perm), the tenant and the state under the car
// lock and answers {ok, code}. The app never writes these tables itself.
// Result: { ok, code, error? } — `code` is stable (RequestActionCode in
// src/lib/booking-requests.ts), `error` is the translated text of a refusal.
// =============================================================================

export type RequestActionResult = {
  ok: boolean;
  code: RequestActionCode;
  /** Translated message for a refusal (absent on success). */
  error?: string;
  /** approve: the new rental. */
  rentalId?: string;
  /** approve: a new client was created (otherwise the existing one with the same phone was used). */
  clientCreated?: boolean;
  /** approve: the confirmation email was sent (only after ok, only if the customer left an email). */
  emailSent?: boolean;
  /** approve: the discount code had reached its limit meanwhile (price honoured, PDR-0007 rule 5). */
  promoOverLimit?: boolean;
  /** block: live holds that ended because of the block. */
  holdsReleased?: number;
};

const MAX_CENTS = 2_147_483_647;

async function refused(code: RequestActionCode): Promise<RequestActionResult> {
  return { ok: false, code, error: (await getT())(REQUEST_ACTION_MESSAGES[code]) };
}

type Guarded = { ctx: AuthzContext } | { result: RequestActionResult };

// The authorize(...) call is written in each action with its capability literal
// (scripts/check-authorize.mjs reads it there); this helper awaits it, checks the
// id and turns a refusal into a result.
async function guardFor(
  pending: Promise<AuthzContext>,
  owns?: { table: "booking_requests" | "blocked_phones"; id: unknown },
): Promise<Guarded> {
  try {
    const ctx = await pending;
    if (owns) await ctx.assertOwns(owns.table, owns.id);
    return { ctx };
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error === null) throw e;
    const code: RequestActionCode = isAuthzError(e) && e.code === "NOT_FOUND" ? "not_found" : "forbidden";
    return { result: { ok: false, code, error } };
  }
}

type DbAnswer = { ok?: unknown; code?: unknown; [k: string]: unknown };

async function callFn(fn: string, args: Record<string, unknown>): Promise<DbAnswer | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    console.error(`[requests] ${fn} failed:`, error.code ?? "unknown"); // SQLSTATE only
    return null;
  }
  return data && typeof data === "object" ? (data as DbAnswer) : null;
}

/**
 * Approve a booking request (requests.decide). The database creates the rental
 * at the QUOTED price in one step (car lock, re-check, find-or-create client by
 * phone, discount code counted here). A different total needs pricing.override
 * AND a reason. The confirmation email is sent ONLY when the database said
 * ok:true (#42: a second click gets already_handled and no second email).
 */
export async function approveOnlineRequest(
  id: string,
  input?: { totalCents?: number | null; overrideReason?: string | null } | null,
): Promise<RequestActionResult> {
  const g = await guardFor(authorize("requests.decide", { action: "approveOnlineRequest" }), { table: "booking_requests", id });
  if ("result" in g) return g.result;
  const { ctx } = g;
  const business = ctx.business;
  try {
    const supabase = await createClient();
    const { data: req, error: readErr } = await supabase
      .from("booking_requests")
      .select("id, quoted_total_cents, email, pickup_at, return_at, vehicle:vehicles(make, model, plate)")
      .eq("id", id)
      .eq("business_id", ctx.businessId)
      .maybeSingle();
    if (readErr || !req) return refused(readErr ? "failed" : "not_found");
    const r = req as any;

    const total = input?.totalCents ?? null;
    const reason = typeof input?.overrideReason === "string" ? input.overrideReason.trim() : "";
    if (total !== null) {
      if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 || total > MAX_CENTS) return refused("invalid_price");
      if (total !== r.quoted_total_cents) {
        if (!ctx.can("pricing.override")) return refused("override_forbidden");
        if (!reason || reason.length > 500) return refused("override_reason_required");
      }
    }

    const res = await callFn("approve_online_request", {
      p_request_id: id,
      p_total_cents: total,
      p_override_reason: reason || null,
    });
    if (!res) return refused("failed");
    if (res.ok !== true) return refused(requestCodeForDb(res.code));

    let emailSent = false;
    if (r.email) {
      try {
        const v = r.vehicle;
        await notifyBookingConfirmed({
          to: r.email,
          replyTo: business.email || undefined,
          businessName: business.name,
          businessPhone: business.phone,
          carName: v ? `${v.make} ${v.model}` : undefined,
          plate: v?.plate,
          from: r.pickup_at,
          to_date: r.return_at,
          totalText: typeof res.total_cents === "number" ? formatMoney(res.total_cents, business.currency || "EUR") : null,
          openEnded: false,
          businessId: business.id,
        });
        emailSent = true;
      } catch {
        console.error("[requests] confirmation email failed");
      }
    }
    refresh();
    return {
      ok: true,
      code: "approved",
      rentalId: typeof res.rental_id === "string" ? res.rental_id : undefined,
      clientCreated: res.client_created === true,
      promoOverLimit: res.promo_over_limit === true,
      emailSent,
    };
  } catch (e) {
    console.error("[requests] approve failed:", e instanceof Error ? e.name : typeof e);
    return refused("failed");
  }
}

/** Decline a pending / expired request (requests.decide). Never deletes; reason optional (≤ 500). */
export async function declineOnlineRequest(id: string, reason?: string | null): Promise<RequestActionResult> {
  const g = await guardFor(authorize("requests.decide", { action: "declineOnlineRequest" }), { table: "booking_requests", id });
  if ("result" in g) return g.result;
  const why = typeof reason === "string" && reason.trim() ? reason.trim().slice(0, 500) : null;
  try {
    const res = await callFn("decline_online_request", { p_request_id: id, p_reason: why, p_walk_in: false });
    if (!res) return refused("failed");
    if (res.ok !== true) return refused(requestCodeForDb(res.code));
    refresh();
    return { ok: true, code: "declined" };
  } catch (e) {
    console.error("[requests] decline failed:", e instanceof Error ? e.name : typeof e);
    return refused("failed");
  }
}

/** End a live hold now (requests.decide, F1 addendum). The request stays pending and visible. */
export async function releaseRequestHold(id: string): Promise<RequestActionResult> {
  const g = await guardFor(authorize("requests.decide", { action: "releaseRequestHold" }), { table: "booking_requests", id });
  if ("result" in g) return g.result;
  try {
    const res = await callFn("release_hold", { p_request_id: id });
    if (!res) return refused("failed");
    if (res.ok !== true) return refused(requestCodeForDb(res.code));
    refresh();
    return { ok: true, code: "released" };
  } catch (e) {
    console.error("[requests] release failed:", e instanceof Error ? e.name : typeof e);
    return refused("failed");
  }
}

/**
 * Block a phone number for this business (owner/manager, F1 addendum): its
 * future web requests are refused politely and its live holds end now. Either
 * from a request card (`requestId`: the number is read on the server) or typed
 * (`phone`). The activity log gets ids only, never the number.
 */
export async function blockRequestPhone(input: {
  requestId?: string | null;
  phone?: string | null;
  reason?: string | null;
}): Promise<RequestActionResult> {
  const requestId = input?.requestId ?? null;
  const g = await guardFor(authorize("manager", { action: "blockRequestPhone" }), requestId !== null ? { table: "booking_requests", id: requestId } : undefined);
  if ("result" in g) return g.result;
  const { ctx } = g;
  try {
    let phone = typeof input?.phone === "string" ? input.phone.trim() : "";
    if (requestId !== null) {
      const supabase = await createClient();
      const { data, error } = await supabase
        .from("booking_requests")
        .select("phone_normalized")
        .eq("id", requestId)
        .eq("business_id", ctx.businessId)
        .maybeSingle();
      if (error || !data) return refused(error ? "failed" : "not_found");
      phone = String((data as any).phone_normalized ?? "");
    }
    if (!phone || phone.length > 40 || !normalizePhone(phone)) return refused("invalid_phone");
    const why = typeof input?.reason === "string" && input.reason.trim() ? input.reason.trim().slice(0, 500) : null;
    const res = await callFn("block_phone", { p_phone: phone, p_reason: why });
    if (!res) return refused("failed");
    if (res.ok !== true) return refused(requestCodeForDb(res.code));
    refresh();
    return {
      ok: true,
      code: res.code === "already_blocked" ? "already_blocked" : "blocked",
      holdsReleased: typeof res.holds_released === "number" ? res.holds_released : 0,
    };
  } catch (e) {
    console.error("[requests] block failed:", e instanceof Error ? e.name : typeof e);
    return refused("failed");
  }
}

/** Unblock (owner/manager). The row is kept with unblocked_at; never deleted. */
export async function unblockPhone(blockedPhoneId: string): Promise<RequestActionResult> {
  const g = await guardFor(authorize("manager", { action: "unblockPhone" }), { table: "blocked_phones", id: blockedPhoneId });
  if ("result" in g) return g.result;
  try {
    const res = await callFn("unblock_phone", { p_blocked_phone_id: blockedPhoneId });
    if (!res) return refused("failed");
    if (res.ok !== true) return refused(requestCodeForDb(res.code));
    refresh();
    return { ok: true, code: "unblocked" };
  } catch (e) {
    console.error("[requests] unblock failed:", e instanceof Error ? e.name : typeof e);
    return refused("failed");
  }
}
