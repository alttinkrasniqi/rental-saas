"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentUser, requireBusiness } from "@/lib/business";

export type ProfileResult = { ok?: boolean; error?: string };
export type AvatarResult = { ok?: boolean; error?: string; url?: string };

// A member edits their OWN details (name, phone, position). Scoped to the
// current user's membership row, so no one can touch another member's data.
export async function updateMyProfile(_prev: ProfileResult, formData: FormData): Promise<ProfileResult> {
  const user = await getCurrentUser();
  if (!user) return { error: "Not signed in." };
  const business = await requireBusiness();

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
  const user = await getCurrentUser();
  if (!user) return { error: "Not signed in." };
  const business = await requireBusiness();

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
  const user = await getCurrentUser();
  if (!user) return;
  const business = await requireBusiness();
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

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message || "Couldn't update the password." };
  return { ok: true };
}
