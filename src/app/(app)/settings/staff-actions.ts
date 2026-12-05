"use server";

import { randomInt } from "crypto";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorize } from "@/lib/authorize";
import { actionErrorMessage, authorizeOrRedirect } from "@/lib/action-errors";
import { PERMISSIONS } from "@/lib/permissions";

export type StaffResult = { ok?: boolean; error?: string; tempPassword?: string; email?: string };

// SEC-02 phase B: master-key actions → authorize("owner") BEFORE the admin client;
// every write is pinned to ctx.businessId. (Last-owner rule, owner-only keys and
// before/after logging come in phase C.)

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
  try {
    const ctx = await authorize("owner", { action: "createStaff" });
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

  revalidatePath("/team");
  return { ok: true, tempPassword, email };
}

// Change a member's role (never an owner).
export async function updateStaffRole(formData: FormData) {
  const ctx = await authorizeOrRedirect("owner", "/team", { action: "updateStaffRole" });
  const business = { id: ctx.businessId };
  const membershipId = String(formData.get("membership_id") || "");
  const role = String(formData.get("role") || "");
  if (!membershipId || (role !== "manager" && role !== "staff")) return;
  const admin = createAdminClient();
  await admin
    .from("business_memberships")
    .update({ role })
    .eq("id", membershipId)
    .eq("business_id", business.id)
    .neq("role", "owner");
  revalidatePath("/team");
}

// Remove a member (never an owner). Keeps the auth account; just revokes access.
export async function removeStaff(formData: FormData) {
  const ctx = await authorizeOrRedirect("owner", "/team", { action: "removeStaff" });
  const business = { id: ctx.businessId };
  const membershipId = String(formData.get("membership_id") || "");
  if (!membershipId) return;
  const admin = createAdminClient();
  await admin
    .from("business_memberships")
    .delete()
    .eq("id", membershipId)
    .eq("business_id", business.id)
    .neq("role", "owner");
  revalidatePath("/team");
}

// Owner sets exactly what a member can access (checkbox map).
export async function updateStaffPermissions(formData: FormData) {
  const ctx = await authorizeOrRedirect("owner", "/team", { action: "updateStaffPermissions" });
  const business = { id: ctx.businessId };
  const membershipId = String(formData.get("membership_id") || "");
  if (!membershipId) return;
  const perms: Record<string, boolean> = {};
  for (const k of PERMISSIONS) perms[k] = formData.get(`perm_${k}`) === "on";
  const admin = createAdminClient();
  await admin
    .from("business_memberships")
    .update({ permissions: perms })
    .eq("id", membershipId)
    .eq("business_id", business.id)
    .neq("role", "owner");
  revalidatePath("/team");
}

// Owner edits the DEFAULT access for the Manager and Staff roles (applies to
// everyone in that role unless a member has a per-person override). Owner is
// always full access; Team & billing stays owner-only, so neither is editable.
export async function updateRoleDefaults(formData: FormData) {
  const ctx = await authorizeOrRedirect("owner", "/team", { action: "updateRoleDefaults" });
  const business = { id: ctx.businessId };
  const build = (prefix: string) => {
    const p: Record<string, boolean> = {};
    for (const k of PERMISSIONS) p[k] = formData.get(`${prefix}_${k}`) === "on";
    return p;
  };
  const admin = createAdminClient();
  await admin
    .from("role_permissions")
    .upsert(
      [
        { business_id: business.id, role: "manager", permissions: build("m"), updated_at: new Date().toISOString() },
        { business_id: business.id, role: "staff", permissions: build("s"), updated_at: new Date().toISOString() },
      ],
      { onConflict: "business_id,role" }
    );
  revalidatePath("/team");
  revalidatePath("/dashboard");
}
