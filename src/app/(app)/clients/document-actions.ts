"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import { DOCS_BUCKET, signClientDocs, type StoredDoc, type SignedDoc } from "@/lib/client-docs";

// SEC-02 phase B: master-key actions. authorize() + assertOwns("clients") (RLS
// client) run BEFORE the admin client is created. Adding a document: rentals or
// clients section (agents add ID photos at handover); removing: owner/manager only.

export type DocResult = { ok: boolean; documents?: SignedDoc[]; error?: string };

// Confirms the client exists AND belongs to the caller's business, returning its
// current stored document list. Throws "FORBIDDEN" otherwise.
async function ownedDocs(admin: any, clientId: string, businessId: string): Promise<StoredDoc[]> {
  const { data } = await admin.from("clients").select("documents, business_id").eq("id", clientId).maybeSingle();
  if (!data || data.business_id !== businessId) throw new Error("FORBIDDEN");
  const d = data.documents;
  return Array.isArray(d) ? d : [];
}

async function saveDocs(admin: any, clientId: string, businessId: string, documents: StoredDoc[]) {
  await admin.from("clients").update({ documents }).eq("id", clientId).eq("business_id", businessId);
}

async function fail(e: any): Promise<DocResult> {
  const authzMsg = await actionErrorMessage(e);
  if (authzMsg) return { ok: false, error: authzMsg };
  if (e?.message === "NO_BUSINESS") return { ok: false, error: "Please sign in again." };
  if (e?.message === "FORBIDDEN") return { ok: false, error: "That client was not found." };
  return { ok: false, error: e?.message || "Something went wrong." };
}

export async function addClientDocument(clientId: string, dataUrl: string, label: string): Promise<DocResult> {
  try {
    if (!clientId || !dataUrl) return { ok: false, error: "Missing data." };
    const ctx = await authorize(["rentals", "clients"], { action: "addClientDocument" });
    await ctx.assertOwns("clients", clientId);
    const business = { id: ctx.businessId };
    const admin = createAdminClient();

    const existing = await ownedDocs(admin, clientId, business.id);

    const comma = dataUrl.indexOf(",");
    const meta = comma === -1 ? "" : dataUrl.slice(0, comma);
    const b64 = comma === -1 ? dataUrl : dataUrl.slice(comma + 1);
    const isPng = /image\/png/.test(meta);
    const ext = isPng ? "png" : "jpg";
    const contentType = isPng ? "image/png" : "image/jpeg";
    const buf = Buffer.from(b64, "base64");

    if (buf.length > 6 * 1024 * 1024) return { ok: false, error: "Image too large (max ~6MB)." };
    if (existing.length >= 20) return { ok: false, error: "Too many documents (max 20)." };

    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const path = `${business.id}/${clientId}/${name}`;

    // PRIVATE bucket — never getPublicUrl here.
    const { error: upErr } = await admin.storage.from(DOCS_BUCKET).upload(path, buf, { contentType, upsert: false });
    if (upErr) return { ok: false, error: upErr.message };

    const safeLabel = ["id", "license", "other"].includes(label) ? label : "other";
    const documents: StoredDoc[] = [...existing, { path, label: safeLabel }];
    await saveDocs(admin, clientId, business.id, documents);

    revalidatePath(`/clients/${clientId}`);
    return { ok: true, documents: await signClientDocs(documents) };
  } catch (e: any) {
    return fail(e);
  }
}

export async function removeClientDocument(clientId: string, path: string): Promise<DocResult> {
  try {
    if (!clientId) return { ok: false, error: "Missing client." };
    const ctx = await authorize("manager", { action: "removeClientDocument" });
    await ctx.assertOwns("clients", clientId);
    const business = { id: ctx.businessId };
    const admin = createAdminClient();

    const existing = await ownedDocs(admin, clientId, business.id);
    const documents = existing.filter((d) => d.path !== path);
    await saveDocs(admin, clientId, business.id, documents);

    // best-effort delete from storage — only a file that was listed on THIS
    // client and lives under this business/client folder, never an arbitrary path.
    const listed = !!path && existing.some((d) => d?.path === path);
    if (listed && !path.includes("..") && path.startsWith(`${business.id}/${clientId}/`)) {
      await admin.storage.from(DOCS_BUCKET).remove([path]);
    }

    revalidatePath(`/clients/${clientId}`);
    return { ok: true, documents: await signClientDocs(documents) };
  } catch (e: any) {
    return fail(e);
  }
}
