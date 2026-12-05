"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { authorize, AuthzError } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";

const BUCKET = "site";

// SEC-02 phase B: master-key actions → authorize("website") + assertOwns("vehicles")
// (RLS client) BEFORE the admin client is created.

// Confirms the car exists AND belongs to the caller's business, returning its
// current photo list. Throws "FORBIDDEN" if the car isn't theirs — so a crafted
// call can't touch photos on another business's vehicle.
async function ownedPhotos(admin: any, vehicleId: string, businessId: string): Promise<string[]> {
  const { data } = await admin
    .from("vehicles")
    .select("photos, business_id")
    .eq("id", vehicleId)
    .maybeSingle();
  if (!data || data.business_id !== businessId) throw new Error("FORBIDDEN");
  const p = data.photos;
  return Array.isArray(p) ? p : [];
}

async function savePhotos(admin: any, vehicleId: string, businessId: string, photos: string[]) {
  await admin
    .from("vehicles")
    .update({ photos })
    .eq("id", vehicleId)
    .eq("business_id", businessId);
}

export type PhotoResult = { ok: boolean; photos?: string[]; error?: string };

async function fail(e: any): Promise<PhotoResult> {
  const authzMsg = await actionErrorMessage(e);
  if (authzMsg) return { ok: false, error: authzMsg };
  if (e?.message === "NO_BUSINESS") return { ok: false, error: "Please sign in again." };
  if (e?.message === "FORBIDDEN") return { ok: false, error: "That car was not found." };
  return { ok: false, error: e?.message || "Something went wrong." };
}

export async function addCarPhoto(vehicleId: string, dataUrl: string): Promise<PhotoResult> {
  try {
    if (!vehicleId || !dataUrl) return { ok: false, error: "Missing data." };
    const ctx = await authorize("website", { action: "addCarPhoto" });
    await ctx.assertOwns("vehicles", vehicleId);
    const business = { id: ctx.businessId };
    const admin = createAdminClient();

    // Verify ownership before doing any work / upload.
    const existing = await ownedPhotos(admin, vehicleId, business.id);

    const comma = dataUrl.indexOf(",");
    const meta = comma === -1 ? "" : dataUrl.slice(0, comma);
    const b64 = comma === -1 ? dataUrl : dataUrl.slice(comma + 1);
    const isPng = /image\/png/.test(meta);
    const ext = isPng ? "png" : "jpg";
    const contentType = isPng ? "image/png" : "image/jpeg";
    const buf = Buffer.from(b64, "base64");

    if (buf.length > 6 * 1024 * 1024) return { ok: false, error: "Image too large (max ~6MB)." };

    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const path = `cars/${vehicleId}/${name}`;

    const { error: upErr } = await admin.storage
      .from(BUCKET)
      .upload(path, buf, { contentType, upsert: false });
    if (upErr) return { ok: false, error: upErr.message };

    const { data: pub } = admin.storage.from(BUCKET).getPublicUrl(path);
    const photos = [...existing, pub.publicUrl];
    await savePhotos(admin, vehicleId, business.id, photos);

    revalidatePath("/website");
    revalidatePath("/s/[slug]", "page");
    revalidatePath("/cars");
    revalidatePath(`/cars/${vehicleId}`);
    return { ok: true, photos };
  } catch (e: any) {
    return fail(e);
  }
}

export async function removeCarPhoto(vehicleId: string, url: string): Promise<PhotoResult> {
  try {
    if (!vehicleId) return { ok: false, error: "Missing car." };
    const ctx = await authorize("website", { action: "removeCarPhoto" });
    await ctx.assertOwns("vehicles", vehicleId);
    const business = { id: ctx.businessId };
    const admin = createAdminClient();

    const existing = await ownedPhotos(admin, vehicleId, business.id);
    const wasCover = existing[0] === url;
    const photos = existing.filter((u) => u !== url);
    if (wasCover) {
      // Removing the cover → the next photo becomes cover; reset focal point.
      await admin
        .from("vehicles")
        .update({ photos, cover_position: null })
        .eq("id", vehicleId)
        .eq("business_id", business.id);
    } else {
      await savePhotos(admin, vehicleId, business.id, photos);
    }

    // best-effort delete from storage — only a photo that was listed on THIS car
    // and lives under its folder, never an arbitrary file in the shared public
    // bucket (other businesses' logos and car photos live there too).
    const marker = `/object/public/${BUCKET}/`;
    const idx = typeof url === "string" ? url.indexOf(marker) : -1;
    if (idx !== -1 && existing.includes(url)) {
      const key = url.slice(idx + marker.length);
      if (key.startsWith(`cars/${vehicleId}/`) && !key.includes("..")) {
        await admin.storage.from(BUCKET).remove([key]);
      }
    }

    revalidatePath("/website");
    revalidatePath("/s/[slug]", "page");
    revalidatePath("/cars");
    revalidatePath(`/cars/${vehicleId}`);
    return { ok: true, photos };
  } catch (e: any) {
    return fail(e);
  }
}

export async function makeCoverPhoto(vehicleId: string, url: string): Promise<PhotoResult> {
  try {
    if (!vehicleId) return { ok: false, error: "Missing car." };
    const ctx = await authorize("website", { action: "makeCoverPhoto" });
    await ctx.assertOwns("vehicles", vehicleId);
    const business = { id: ctx.businessId };
    const admin = createAdminClient();

    let photos = await ownedPhotos(admin, vehicleId, business.id);
    // Only a photo already on this car can become its cover (never a URL from the browser).
    if (!photos.includes(url)) throw new AuthzError("NOT_FOUND");
    photos = [url, ...photos.filter((u) => u !== url)];
    // New cover → reset the focal point to centered.
    await admin
      .from("vehicles")
      .update({ photos, cover_position: null })
      .eq("id", vehicleId)
      .eq("business_id", business.id);

    revalidatePath("/website");
    revalidatePath("/s/[slug]", "page");
    revalidatePath("/cars");
    revalidatePath(`/cars/${vehicleId}`);
    return { ok: true, photos };
  } catch (e: any) {
    return fail(e);
  }
}

// Saves the cover photo's focal point as a CSS object-position value, e.g.
// "50% 30%". Invalid input falls back to centered.
export async function setCoverPosition(vehicleId: string, position: string): Promise<PhotoResult> {
  try {
    if (!vehicleId) return { ok: false, error: "Missing car." };
    const ctx = await authorize("website", { action: "setCoverPosition" });
    await ctx.assertOwns("vehicles", vehicleId);
    const business = { id: ctx.businessId };
    const admin = createAdminClient();

    const { data } = await admin.from("vehicles").select("business_id").eq("id", vehicleId).maybeSingle();
    if (!data || data.business_id !== business.id) throw new Error("FORBIDDEN");

    const pos = /^\d{1,3}% \d{1,3}%$/.test(position) ? position : "50% 50%";
    await admin.from("vehicles").update({ cover_position: pos }).eq("id", vehicleId).eq("business_id", business.id);

    revalidatePath("/website");
    revalidatePath("/s/[slug]", "page");
    revalidatePath("/cars");
    revalidatePath(`/cars/${vehicleId}`);
    return { ok: true };
  } catch (e: any) {
    return fail(e);
  }
}
