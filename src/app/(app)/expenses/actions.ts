"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { authorizeOrRedirect, ownsOrRedirect, withToast } from "@/lib/action-errors";
import { logAudit } from "@/lib/audit";
import { cleanText, parseAmountCents, parseIsoDate } from "@/lib/money-rules";
import { EXPENSE_CATEGORIES, EXPENSE_METHODS } from "./constants";

const CAT_VALUES = EXPENSE_CATEGORIES.map((c) => c.value);
const METHOD_VALUES = EXPENSE_METHODS.map((m) => m.value);
const BACK = "/expenses";

// SEC-02 D (PDR-0008): adding an expense needs `finance.write` (owner/manager
// by default). Amount > 0 in cents, a real date, the car (if any) must be ours.
export async function addExpense(formData: FormData) {
  const ctx = await authorizeOrRedirect("finance.write", BACK, { action: "addExpense" });

  const amount = parseAmountCents(formData.get("amount"));
  if (!amount.ok) redirect(withToast(BACK, "invalid_amount"));
  const expenseDate = parseIsoDate(formData.get("expense_date"));
  if (!expenseDate) redirect(withToast(BACK, "invalid_date"));

  const categoryRaw = String(formData.get("category") || "other");
  const category = CAT_VALUES.includes(categoryRaw) ? categoryRaw : "other";
  const methodRaw = String(formData.get("method") || "").trim();
  const method = METHOD_VALUES.includes(methodRaw) ? methodRaw : null;
  const vehicleId = String(formData.get("vehicle_id") || "") || null;
  if (vehicleId) await ownsOrRedirect(ctx, "vehicles", vehicleId, BACK);
  const vendor = cleanText(formData.get("vendor"), 200);
  const notes = cleanText(formData.get("notes"), 1000);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("expenses")
    .insert({
      business_id: ctx.businessId,
      vehicle_id: vehicleId,
      category,
      amount_cents: amount.cents,
      expense_date: expenseDate,
      method,
      vendor,
      notes,
    })
    .select("id");
  if (error || !Array.isArray(data) || data.length !== 1) {
    console.error("[expenses] add failed:", error?.code ?? "no row");
    redirect(withToast(BACK, "failed"));
  }
  await logAudit({
    action: "expense_added",
    entity: "expense",
    entityId: (data[0] as any)?.id,
    ctx,
    metadata: { amount_cents: amount.cents, category },
  });

  revalidatePath("/expenses");
  revalidatePath("/dashboard");
  redirect("/expenses?toast=created");
}

// Hard delete — kept as-is for now but OWNER ONLY (SEC-02 D). ADR-0006 / DAT-01
// 2b replaces it with "Void" (finance.write, reason required).
export async function deleteExpense(formData: FormData) {
  const ctx = await authorizeOrRedirect("owner", BACK, { action: "deleteExpense" });
  const id = String(formData.get("id") || "");
  await ownsOrRedirect(ctx, "expenses", id, BACK);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("expenses")
    .delete()
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .select("id, amount_cents, category, expense_date");
  if (error || !Array.isArray(data) || data.length !== 1) redirect(withToast(BACK, "failed"));
  const gone = data[0] as any;
  await logAudit({
    action: "expense_deleted",
    entity: "expense",
    entityId: id,
    ctx,
    metadata: { amount_cents: gone?.amount_cents ?? null, category: gone?.category ?? null, expense_date: gone?.expense_date ?? null },
  });
  revalidatePath("/expenses");
}
