"use client";

import { useState } from "react";
import { Ban } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/submit-button";
import { useT } from "@/lib/i18n/provider";

// DAT-01 2b (ADR-0006): "void" instead of delete for expenses and fines.
// A small trigger opens an inline form that asks for a reason (required,
// ≤ 500 characters) and confirms before firing the server action. The server
// re-checks everything (permission, own business, reason).
//
// Renders two siblings (trigger + full-width panel) so it can sit inside a
// flex-wrap row: the panel takes its own line under the row.
export function VoidButton({
  action,
  id,
  confirmMessage,
  submitLabel,
}: {
  action: (formData: FormData) => void | Promise<void>;
  id: string;
  confirmMessage: string; // already translated
  submitLabel: string; // already translated
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const fieldId = `void-reason-${id}`;
  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={submitLabel}
          title={submitLabel}
          className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
        >
          <Ban className="h-4 w-4" />
          {t("Void")}
        </button>
      )}
      {open && (
        <form
          action={action}
          onSubmit={(e) => {
            if (!window.confirm(confirmMessage)) e.preventDefault();
          }}
          className="grid basis-full gap-3 rounded-md border border-border p-3"
        >
          <input type="hidden" name="id" value={id} />
          <div className="space-y-1.5">
            <Label htmlFor={fieldId}>{t("Reason for voiding")}</Label>
            <Textarea id={fieldId} name="reason" required maxLength={500} placeholder={t("e.g. entered twice by mistake")} />
          </div>
          <p className="text-xs text-muted-foreground">
            {t("Nothing is deleted — it stays in your records as voided and no longer counts in totals.")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <SubmitButton variant="destructive">{submitLabel}</SubmitButton>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {t("Close")}
            </Button>
          </div>
        </form>
      )}
    </>
  );
}
