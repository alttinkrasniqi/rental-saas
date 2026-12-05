"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { authorizeOrRedirect, withToast } from "@/lib/action-errors";
import { issueInvoice } from "@/app/invoice/[id]/actions";

// Issue an invoice (assign the next number) straight from the register, without
// opening the document. Delegates to the existing issueInvoice so numbering
// stays in one place. SEC-02 D: its own `finance.write` check first (issueInvoice
// checks again and verifies the rental is this business's).
export async function issueFromRegister(formData: FormData) {
  await authorizeOrRedirect("finance.write", "/invoices", { action: "issueFromRegister" });
  const rentalId = String(formData.get("rental_id") || "");
  const r = await issueInvoice(rentalId);
  if (!r.ok) redirect(withToast("/invoices", "failed"));
  revalidatePath("/invoices");
}
