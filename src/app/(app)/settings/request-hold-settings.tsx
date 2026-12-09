"use client";

import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";
import { HOLD_CAP_MAX, HOLD_CAP_MIN, HOLD_HOURS_OPTIONS } from "@/lib/booking-requests";
import { LockLine } from "@/components/lock-line";
import { SubmitButton } from "@/components/submit-button";
import { keepValues } from "@/components/keep-form-values";
import { updateRequestHoldSettings, type HoldSettingsState } from "./request-hold-actions";

// BKG-01b (PDR-0007 D10 + founder addendum F1, mockup 5b): how long a web
// request holds the car and how many cars may be held at once. Owner/manager
// only — the action re-checks authorize("manager"); others see the values.
export function RequestHoldSettings({ hours, cap, canEdit }: { hours: number; cap: number; canEdit: boolean }) {
  const t = useT();
  const [state, formAction] = useActionState(updateRequestHoldSettings, {} as HoldSettingsState);
  const [h, setH] = useState(String(hours));
  const [c, setC] = useState(String(cap));

  useEffect(() => {
    if (state.ok) toast.success(t("Saved."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const caps = Array.from({ length: HOLD_CAP_MAX - HOLD_CAP_MIN + 1 }, (_, i) => HOLD_CAP_MIN + i);

  return (
    <form action={formAction} onSubmit={keepValues(formAction)} className="space-y-4">
      <fieldset disabled={!canEdit} className="space-y-2">
        <legend className="text-sm font-semibold">{t("How long a car is held for a website request")}</legend>
        <div className="grid grid-cols-4 gap-1 rounded-2xl bg-muted/60 p-1">
          {HOLD_HOURS_OPTIONS.map((n) => (
            <label
              key={n}
              className={cn(
                "flex min-h-11 cursor-pointer items-center justify-center rounded-xl text-sm font-semibold transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                h === String(n) ? "bg-card shadow-sm ring-1 ring-black/5 dark:ring-white/10" : "text-muted-foreground",
                !canEdit && "cursor-not-allowed opacity-70",
              )}
            >
              <input type="radio" name="request_hold_hours" value={n} checked={h === String(n)} onChange={() => setH(String(n))} className="sr-only" />
              {t("{n} h", { n })}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {t("During this time other visitors see the car as taken for those dates. At the office you can always book it. Applies to new requests only. If the time ends at night (21:00–09:00), it is extended to 10:00 in the morning.")}
        </p>
      </fieldset>

      <div className="space-y-2">
        <label htmlFor="request_hold_cap" className="block text-sm font-semibold">
          {t("Most cars held at the same time")}
        </label>
        <select
          id="request_hold_cap"
          name="request_hold_cap"
          disabled={!canEdit}
          value={c}
          onChange={(e) => setC(e.target.value)}
          className="h-11 w-full max-w-[8rem] rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70"
        >
          {caps.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          {t("Protects you from fake requests. When this many cars are already held, new requests still arrive here but don't hold the car. Each phone number can hold at most 2 cars, and you can release a hold or block a number from Requests.")}
        </p>
      </div>

      {state.error && (
        <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
          {state.error}
        </p>
      )}
      {canEdit ? (
        <SubmitButton className="min-h-11">{t("Save")}</SubmitButton>
      ) : (
        <LockLine>{t("Only the owner or a manager can change this.")}</LockLine>
      )}
    </form>
  );
}
