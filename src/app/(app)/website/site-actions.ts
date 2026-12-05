"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import type { SiteSettings } from "@/lib/site";

// SECURITY (SEC-02 phase B, F-4): master key → authorize("website") BEFORE the
// admin client. The business comes from the guard (never from the browser); the
// admin client writes ONLY site_settings for that business and ONLY the public
// contact columns phone/email/address on businesses (documented master-key
// exception, ADR-0003 §4). site_settings has no RLS policy of its own yet.
export async function saveSite(
  settings: SiteSettings,
  contact: { phone: string; email: string; address: string }
): Promise<{ ok: boolean; error?: string }> {
  try {
    const ctx = await authorize("website", { action: "saveSite" });
    const id = ctx.businessId;
    const admin = createAdminClient();

    const { error: e1 } = await admin.from("site_settings").upsert({
      business_id: id,
      data: settings,
      updated_at: new Date().toISOString(),
    });
    if (e1) return { ok: false, error: e1.message };

    const { error: e2 } = await admin
      .from("businesses")
      .update({
        phone: contact.phone || null,
        email: contact.email || null,
        address: contact.address || null,
      })
      .eq("id", id);
    if (e2) return { ok: false, error: e2.message };

    revalidatePath("/s/[slug]", "page");
    revalidatePath("/website");
    return { ok: true };
  } catch (e: any) {
    const authzMsg = await actionErrorMessage(e);
    if (authzMsg) return { ok: false, error: authzMsg };
    if (e?.message === "NO_BUSINESS") return { ok: false, error: "Please sign in again." };
    return { ok: false, error: e?.message || "Save failed." };
  }
}
