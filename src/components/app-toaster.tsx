"use client";

import { Suspense, useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Toaster, toast } from "sonner";
import { useT } from "@/lib/i18n/provider";

// Messages shown after a server action redirects with ?toast=<key>.
const MESSAGES: Record<string, string> = {
  saved: "Changes saved",
  created: "Created successfully",
  deleted: "Deleted successfully",
  restored: "Restored",
  archived: "Archived",
  payment: "Payment recorded",
  refund: "Saved to the history",
  deposit: "Deposit updated",
  returned: "Marked as returned",
  handover: "Car handed over",
  voided: "Voided — it no longer counts in totals",
};

// Error messages for ?toast=<key> (the action failed; nothing was changed).
const ERRORS: Record<string, string> = {
  failed: "That didn't work and nothing was changed. Please try again.",
  // SEC-02 refusals (authorizeOrRedirect → ?toast=forbidden | owner_only; Team rules AC9).
  forbidden: "You're not allowed to do this. If you need it, ask the owner.",
  owner_only: "Only the owner can do this.",
  last_owner: "A business needs at least one owner.",
  owner_member: "Owners can't be changed or removed here.",
  // SEC-02 D — money actions (nothing was changed).
  not_found: "This record was not found.",
  invalid_amount: "Enter a valid amount greater than zero.",
  invalid_date: "Enter a valid date.",
  refund_over: "You can't refund more than was paid. Nothing was changed.",
  deposit_over: "That is more than the deposit still held. Nothing was changed.",
  cancel_paid: "This booking already has payments or a deposit, so you can't cancel it. Ask the owner.",
  not_cancellable: "This booking can no longer be cancelled.",
  // DAT-01 2a: cancelling needs a reason (kept with the booking's history).
  cancel_reason: "Write a short reason for cancelling. Nothing was changed.",
  // DAT-01 2b: voiding an expense/fine needs a reason.
  void_reason: "Write a short reason for voiding (up to 500 characters). Nothing was changed.",
  already_voided: "This was already voided. Nothing was changed.",
  payment_failed: "The rental was created, but the payment was not saved. Record it again.",
  // SEC-03: a page of the export failed → nothing downloaded (no partial backup).
  export_failed: "The export didn't finish, so nothing was downloaded. Please try again.",
};

function Flash() {
  const t = useT();
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const key = sp.get("toast");

  useEffect(() => {
    if (!key) return;
    const msg = MESSAGES[key];
    if (msg) toast.success(t(msg));
    else if (ERRORS[key]) toast.error(t(ERRORS[key]));
    // Strip the ?toast param so it doesn't re-fire on refresh/back.
    const next = new URLSearchParams(Array.from(sp.entries()));
    next.delete("toast");
    const qs = next.toString();
    router.replace(pathname + (qs ? `?${qs}` : ""), { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, pathname]);

  return null;
}

export function AppToaster() {
  return (
    <>
      <Toaster richColors position="top-center" toastOptions={{ style: { fontFamily: "inherit" } }} />
      <Suspense fallback={null}>
        <Flash />
      </Suspense>
    </>
  );
}
