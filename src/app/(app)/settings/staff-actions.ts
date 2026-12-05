"use server";

import { randomInt } from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorize } from "@/lib/authorize";
import { actionErrorMessage, authorizeOrRedirect, withToast } from "@/lib/action-errors";
import { logAudit } from "@/lib/audit";
import { accessDiff, buildAccessMap, checkMemberChange, isUuid, parseAccessForm, type MemberChange } from "@/lib/team-rules";

export type StaffResult = { ok?: boolean; error?: string; tempPassword?: string; email?: string };

// SEC-02 phase B: master-key actions → authorize("owner") BEFORE the admin client;
// every write is pinned to ctx.businessId.
// SEC-02 phase C (PRD M1-01 AC6/AC9/AC29): owner memberships are never changed or
// removed here (last owner → "A business needs at least one owner."); access maps
// only accept grantable keys (anything else → refused, nothing saved); every
// change is written to the activity log with before → after; writes check the
// affected rows so a no-op is never reported as saved.

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// A temp password that satisfies Supabase's policy: at least one lowercase,
// uppercase, digit and special character (12 chars, cryptographically random).
function genPassword(): string {
  const lower = "abcdefghijklmnopqrstuvwxyz";
  const upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const digits = "0123456789";
  const special = "!@#$%^&*()_+-=?.,";
  const pick = (set: string) => set[randomInt(set.length)];
  const chars = [pick(lower), pick(upper), pick(digits), pick(special)];
  const all = lower + upper + digits + special;
  for (let i = 0; i < 8; i++) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

// Owner adds a staff member: creates their login (temp password) + a membership.
export async function createStaff(_prev: StaffResult, formData: FormData): Promise<StaffResult> {
  let business: { id: string };
  let ctx: { userId: string; businessId: string };
  try {
    ctx = await authorize("owner", { action: "createStaff" });
    business = { id: ctx.businessId };
  } catch (e) {
    if ((e as any)?.code === "OWNER_ONLY") return { error: "Only the owner can add staff." };
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const name = String(formData.get("name") || "").trim();
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const phone = String(formData.get("phone") || "").trim();
  const position = String(formData.get("position") || "").trim();
  const role = String(formData.get("role") || "staff");
  if (!EMAIL_RE.test(email)) return { error: "Enter a valid email." };
  if (role !== "manager" && role !== "staff") return { error: "Invalid role." };

  const admin = createAdminClient();
  const tempPassword = genPassword();

  const { data: created, error: cErr } = await admin.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
    user_metadata: { full_name: name || null },
  });
  if (cErr || !created?.user) {
    const msg = cErr?.message || "";
    return { error: /already|exists|registered/i.test(msg) ? "That email already has an account." : (msg || "Couldn't create the account.") };
  }

  const { error: mErr } = await admin.from("business_memberships").insert({
    business_id: business.id,
    user_id: created.user.id,
    role,
    email,
    name: name || null,
    phone: phone || null,
    position: position || null,
  });
  if (mErr) {
    await admin.auth.admin.deleteUser(created.user.id); // avoid an orphan auth user
    return { error: mErr.message };
  }

  await logAudit({
    action: "member_added",
    entity: "user",
    entityId: created.user.id,
    ctx,
    metadata: { before: null, after: { role } },
  });

  revalidatePath("/team");
  return { ok: true, tempPassword, email };
}

const TEAM = "/team";

// Toast keys for refusals that happen after the owner check passed.
function memberToast(c: Exclude<MemberChange, "ok">): string {
  return c === "last_owner" ? "last_owner" : c === "owner_member" ? "owner_member" : "failed";
}

type Admin = ReturnType<typeof createAdminClient>;
type Target = { id: string; role: string; permissions: unknown };

// Loads the membership (pinned to the caller's business) and applies the
// owner rules. Returns the row, or the toast key to redirect with.
async function loadTarget(admin: Admin, businessId: string, membershipId: string): Promise<{ target: Target } | { toast: string }> {
  if (!isUuid(membershipId)) return { toast: "failed" };
  const t = await admin
    .from("business_memberships")
    .select("id, role, permissions")
    .eq("id", membershipId)
    .eq("business_id", businessId)
    .maybeSingle();
  if (t.error) return { toast: "failed" };
  let owners = 0;
  if ((t.data as any)?.role === "owner") {
    const o = await admin.from("business_memberships").select("id").eq("business_id", businessId).eq("role", "owner");
    if (o.error || !Array.isArray(o.data)) return { toast: "failed" };
    owners = o.data.length;
  }
  const c = checkMemberChange(t.data as any, owners);
  if (c !== "ok") return { toast: memberToast(c) };
  return { target: t.data as Target };
}

// Change a member's role (never an owner — AC9).
export async function updateStaffRole(formData: FormData) {
  const ctx = await authorizeOrRedirect("owner", TEAM, { action: "updateStaffRole" });
  const membershipId = String(formData.get("membership_id") || "");
  const role = String(formData.get("role") || "");
  if (!membershipId || (role !== "manager" && role !== "staff")) redirect(withToast(TEAM, "failed"));
  const admin = createAdminClient();
  const r = await loadTarget(admin, ctx.businessId, membershipId);
  if ("toast" in r) redirect(withToast(TEAM, r.toast));
  const before = r.target.role;
  if (before === role) {
    revalidatePath(TEAM);
    return;
  }
  const { data, error } = await admin
    .from("business_memberships")
    .update({ role })
    .eq("id", membershipId)
    .eq("business_id", ctx.businessId)
    .neq("role", "owner")
    .select("id");
  if (error || !Array.isArray(data) || data.length === 0) redirect(withToast(TEAM, "failed"));
  await logAudit({
    action: "member_role_changed",
    entity: "membership",
    entityId: membershipId,
    ctx,
    metadata: { before: { role: before }, after: { role } },
  });
  revalidatePath(TEAM);
}

// Remove a member (never an owner — AC9). Keeps the auth account; just revokes access.
export async function removeStaff(formData: FormData) {
  const ctx = await authorizeOrRedirect("owner", TEAM, { action: "removeStaff" });
  const membershipId = String(formData.get("membership_id") || "");
  if (!membershipId) redirect(withToast(TEAM, "failed"));
  const admin = createAdminClient();
  const r = await loadTarget(admin, ctx.businessId, membershipId);
  if ("toast" in r) redirect(withToast(TEAM, r.toast));
  const { data, error } = await admin
    .from("business_memberships")
    .delete()
    .eq("id", membershipId)
    .eq("business_id", ctx.businessId)
    .neq("role", "owner")
    .select("id");
  if (error || !Array.isArray(data) || data.length === 0) redirect(withToast(TEAM, "failed"));
  await logAudit({
    action: "member_removed",
    entity: "membership",
    entityId: membershipId,
    ctx,
    metadata: { before: { role: r.target.role, permissions: r.target.permissions ?? null }, after: null },
  });
  revalidatePath(TEAM);
}

// Owner sets exactly what a member can access (checkbox map). Only grantable
// keys (sections + the six switches); a crafted owner-only key refuses the save (AC6).
export async function updateStaffPermissions(formData: FormData) {
  const ctx = await authorizeOrRedirect("owner", TEAM, { action: "updateStaffPermissions" });
  const membershipId = String(formData.get("membership_id") || "");
  if (!membershipId) redirect(withToast(TEAM, "failed"));
  // QA-C D-1: pin the membership to the caller's business BEFORE anything is
  // logged, so a foreign membership id never lands in this business's log.
  const admin = createAdminClient();
  const r = await loadTarget(admin, ctx.businessId, membershipId);
  if ("toast" in r) redirect(withToast(TEAM, r.toast));
  const parsed = parseAccessForm(formData.entries(), "perm_");
  if (!parsed.ok) {
    await logAudit({
      action: "permission_change_refused",
      entity: "membership",
      entityId: r.target.id,
      ctx,
      metadata: { rejected: parsed.rejected.slice(0, 20).map((k) => k.slice(0, 40)) },
    });
    redirect(withToast(TEAM, "failed"));
  }
  const perms = buildAccessMap(parsed, r.target.permissions);
  const diff = accessDiff(r.target.permissions, perms);
  const { data, error } = await admin
    .from("business_memberships")
    .update({ permissions: perms })
    .eq("id", membershipId)
    .eq("business_id", ctx.businessId)
    .neq("role", "owner")
    .select("id");
  if (error || !Array.isArray(data) || data.length === 0) redirect(withToast(TEAM, "failed"));
  if (Object.keys(diff.after).length > 0) {
    await logAudit({
      action: "member_permissions_changed",
      entity: "membership",
      entityId: membershipId,
      ctx,
      metadata: { role: r.target.role, ...diff },
    });
  }
  revalidatePath(TEAM);
}

// Owner edits the DEFAULT access for the Manager and Staff roles (applies to
// everyone in that role unless a member has a per-person override). Owner is
// always full access; Team & billing stays owner-only, so neither is editable.
export async function updateRoleDefaults(formData: FormData) {
  const ctx = await authorizeOrRedirect("owner", TEAM, { action: "updateRoleDefaults" });
  const m = parseAccessForm(formData.entries(), "m_");
  const s = parseAccessForm(formData.entries(), "s_");
  if (!m.ok || !s.ok) {
    const rejected = [...(m.ok ? [] : m.rejected), ...(s.ok ? [] : s.rejected)];
    await logAudit({
      action: "permission_change_refused",
      entity: "role_defaults",
      ctx,
      metadata: { rejected: rejected.slice(0, 20).map((k) => k.slice(0, 40)) },
    });
    redirect(withToast(TEAM, "failed"));
  }
  const admin = createAdminClient();
  const cur = await admin.from("role_permissions").select("role, permissions").eq("business_id", ctx.businessId);
  if (cur.error) redirect(withToast(TEAM, "failed"));
  const stored = (role: string) =>
    (Array.isArray(cur.data) ? (cur.data as any[]) : []).find((row) => row && row.role === role)?.permissions ?? null;
  const next = { manager: buildAccessMap(m, stored("manager")), staff: buildAccessMap(s, stored("staff")) };
  const now = new Date().toISOString();
  const { data, error } = await admin
    .from("role_permissions")
    .upsert(
      [
        { business_id: ctx.businessId, role: "manager", permissions: next.manager, updated_at: now },
        { business_id: ctx.businessId, role: "staff", permissions: next.staff, updated_at: now },
      ],
      { onConflict: "business_id,role" }
    )
    .select("role");
  if (error || !Array.isArray(data) || data.length !== 2) redirect(withToast(TEAM, "failed"));
  for (const role of ["manager", "staff"] as const) {
    const diff = accessDiff(stored(role), next[role]);
    if (Object.keys(diff.after).length > 0) {
      await logAudit({ action: "role_defaults_changed", entity: "role_defaults", ctx, metadata: { role, ...diff } });
    }
  }
  revalidatePath(TEAM);
  revalidatePath("/dashboard");
}
