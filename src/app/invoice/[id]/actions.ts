"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorize, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import { logAudit } from "@/lib/audit";
import { getT } from "@/lib/i18n/server";

// Assigns the next sequential invoice number for this business (no gaps) and
// stamps the issue time. Idempotent: if already issued, it keeps the number.
// SEC-02 D (PDR-0008): `finance.write`; the rental must be this business's.
// The number is written only while the rental still has none (compare-and-set),
// so a double click can't give one rental two numbers.
export async function issueInvoice(rentalId: string): Promise<{ ok?: boolean; error?: string }> {
  let ctx: AuthzContext;
  try {
    ctx = await authorize("finance.write", { action: "issueInvoice" });
    await ctx.assertOwns("rentals", rentalId);
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { ok: false, error };
    throw e;
  }
  const t = await getT();
  const supabase = await createClient();

  const { data: r, error: readErr } = await supabase
    .from("rentals")
    .select("invoice_no")
    .eq("id", rentalId)
    .eq("business_id", ctx.businessId)
    .maybeSingle();
  if (readErr) return { ok: false, error: t("That didn't work and nothing was changed. Please try again.") };
  if (!r) return { ok: false, error: t("This record was not found.") };
  if (r.invoice_no != null) return { ok: true };

  const { data: last, error: lastErr } = await supabase
    .from("rentals")
    .select("invoice_no")
    .eq("business_id", ctx.businessId)
    .not("invoice_no", "is", null)
    .order("invoice_no", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (lastErr) return { ok: false, error: t("That didn't work and nothing was changed. Please try again.") };
  const next = (last?.invoice_no ?? 0) + 1;

  const { data: upd, error } = await supabase
    .from("rentals")
    .update({ invoice_no: next, invoice_issued_at: new Date().toISOString() })
    .eq("id", rentalId)
    .eq("business_id", ctx.businessId)
    .is("invoice_no", null)
    .select("id");
  if (error) return { ok: false, error: t("That didn't work and nothing was changed. Please try again.") };
  if (!Array.isArray(upd) || upd.length === 0) {
    // Issued in the meantime (e.g. a double click) — keep that number.
    return { ok: true };
  }

  await logAudit({ action: "invoice_issued", entity: "rental", entityId: rentalId, ctx, metadata: { invoice_no: next } });
  revalidatePath(`/invoice/${rentalId}`);
  return { ok: true };
}
