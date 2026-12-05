"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorize } from "@/lib/authorize";
import { actionErrorMessage, authorizeOrRedirect } from "@/lib/action-errors";

export type ProfileResult = { ok?: boolean; error?: string };
export type AvatarResult = { ok?: boolean; error?: string; url?: string };

// SEC-02 phase B: master-key actions → authorize("member") BEFORE the admin
// client; every write is pinned to user_id = ctx.userId AND business_id =
// ctx.businessId (from the guard, never from the form).
async function guardMember(action: string): Promise<{ ctx?: { userId: string; businessId: string }; error?: string }> {
  try {
    const ctx = await authorize("member", { action });
    return { ctx: { userId: ctx.userId, businessId: ctx.businessId } };
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
}

// A member edits their OWN details (name, phone, position). Scoped to the
// current user's membership row, so no one can touch another member's data.
export async function updateMyProfile(_prev: ProfileResult, formData: FormData): Promise<ProfileResult> {
  const g = await guardMember("updateMyProfile");
  if (!g.ctx) return { error: g.error };
  const user = { id: g.ctx.userId };
  const business = { id: g.ctx.businessId };

  const name = String(formData.get("name") || "").trim();
  const phone = String(formData.get("phone") || "").trim();
  const position = String(formData.get("position") || "").trim();

  const admin = createAdminClient();
  const { error } = await admin
    .from("business_memberships")
    .update({ name: name || null, phone: phone || null, position: position || null })
    .eq("business_id", business.id)
    .eq("user_id", user.id);
  if (error) return { error: "Couldn't save your profile." };

  // Keep the auth display name in sync (used elsewhere in the app).
  await admin.auth.admin.updateUserById(user.id, { user_metadata: { full_name: name || null } });

  revalidatePath("/profile");
  revalidatePath("/team");
  return { ok: true };
}

// Upload a profile photo into avatars/<uid>/… and store its public URL.
export async function uploadAvatar(_prev: AvatarResult, formData: FormData): Promise<AvatarResult> {
  const g = await guardMember("uploadAvatar");
  if (!g.ctx) return { error: g.error };
  const user = { id: g.ctx.userId };
  const business = { id: g.ctx.businessId };

  const file = formData.get("file") as File | null;
  if (!file || typeof file === "string" || file.size === 0) return { error: "Couldn't upload the photo." };
  if (file.size > 5 * 1024 * 1024) return { error: "Couldn't upload the photo." };
  if (!/^image\//.test(file.type)) return { error: "Couldn't upload the photo." };

  const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${user.id}/avatar-${Date.now()}.${ext}`;

  const admin = createAdminClient();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { error: upErr } = await admin.storage.from("avatars").upload(path, bytes, {
    contentType: file.type,
    upsert: true,
  });
  if (upErr) return { error: "Couldn't upload the photo." };

  const { data: pub } = admin.storage.from("avatars").getPublicUrl(path);
  const url = pub?.publicUrl;
  if (!url) return { error: "Couldn't upload the photo." };

  const { error: dbErr } = await admin
    .from("business_memberships")
    .update({ avatar_url: url })
    .eq("business_id", business.id)
    .eq("user_id", user.id);
  if (dbErr) return { error: "Couldn't upload the photo." };

  revalidatePath("/profile");
  revalidatePath("/team");
  return { ok: true, url };
}

// Remove the profile photo.
export async function removeAvatar(): Promise<void> {
  // Button action: refusal → back to /profile with a toast (outside any try).
  const ctx = await authorizeOrRedirect("member", "/profile", { action: "removeAvatar" });
  const user = { id: ctx.userId };
  const business = { id: ctx.businessId };
  const admin = createAdminClient();
  await admin
    .from("business_memberships")
    .update({ avatar_url: null })
    .eq("business_id", business.id)
    .eq("user_id", user.id);
  revalidatePath("/profile");
  revalidatePath("/team");
}

// The signed-in user changes their own password (Supabase enforces its policy).
export async function changeMyPassword(_prev: ProfileResult, formData: FormData): Promise<ProfileResult> {
  const password = String(formData.get("password") || "");
  const confirm = String(formData.get("confirm") || "");
  if (password.length < 8) return { error: "Use at least 8 characters, with a number and an uppercase letter." };
  if (password !== confirm) return { error: "Passwords don't match." };

  const g = await guardMember("changeMyPassword");
  if (!g.ctx) return { error: g.error };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message || "Couldn't update the password." };
  return { ok: true };
}
