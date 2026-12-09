"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, Loader2 } from "lucide-react";
import { useT } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";
import { dmyLocal, toastForCode } from "@/lib/request-ui";
import type { BlockedPhoneItem } from "@/lib/booking-requests.server";
import { blockRequestPhone, unblockPhone, type RequestActionResult } from "./actions";
import { RequestDialog } from "./request-dialog";

const BTN =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-semibold transition disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

// F1 addendum: numbers whose website requests are refused (owner/manager).
// Shown only to owner/manager (the page decides); unblock / block re-check
// authorize("manager") on the server.
export function BlockedNumbers({ items, error }: { items: BlockedPhoneItem[]; error: boolean }) {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<BlockedPhoneItem | null>(null);
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState("");

  async function run(key: string, fn: () => Promise<RequestActionResult>): Promise<boolean> {
    setBusy(key);
    let res: RequestActionResult;
    try {
      res = await fn();
    } catch {
      res = { ok: false, code: "failed" };
    }
    setBusy(null);
    const tt = toastForCode(res.code, res.ok);
    const text = res.ok ? t(tt.key) : res.error || t(tt.key);
    if (tt.kind === "success") toast.success(text);
    else if (tt.kind === "info") toast.info(text);
    else toast.error(text);
    if (res.ok) {
      if (res.holdsReleased && res.holdsReleased > 0) toast.info(t("Holds ended: {n}", { n: res.holdsReleased }));
      router.refresh();
    }
    return res.ok;
  }

  return (
    <section className="rounded-2xl border border-border bg-card shadow-sm" aria-labelledby="blocked-title">
      <div className="flex items-start gap-3 p-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <Ban className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="blocked-title" className="text-base font-semibold tracking-tight">
            {t("Blocked numbers")}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("Website requests from these numbers are refused politely. Bookings at the office are not affected.")}
          </p>
        </div>
      </div>
      <div className="space-y-3 border-t border-border/60 p-5">
        {error && <p className="text-sm text-rose-700 dark:text-rose-300">{t("Couldn't load the blocked numbers. Reload the page.")}</p>}
        {!error && items.length === 0 && <p className="text-sm text-muted-foreground">{t("No blocked numbers.")}</p>}
        {items.length > 0 && (
          <ul className="space-y-2">
            {items.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border/70 p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold tabular-nums">{b.phone}</p>
                  <p className="break-words text-xs text-muted-foreground">
                    {t("Blocked {date}", { date: dmyLocal(b.blockedAt) })}
                    {b.reason ? ` · ${b.reason}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  className={cn(BTN, "border border-border bg-card hover:bg-muted")}
                  onClick={() => setConfirm(b)}
                  disabled={busy !== null}
                >
                  {t("Unblock")}
                </button>
              </li>
            ))}
          </ul>
        )}

        <form
          className="space-y-2 border-t border-border/60 pt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!phone.trim()) return;
            const ok = await run("new", () => blockRequestPhone({ phone: phone.trim(), reason: reason.trim() || null }));
            if (ok) {
              setPhone("");
              setReason("");
            }
          }}
        >
          <p className="text-xs font-medium text-muted-foreground">{t("Block a number")}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="sr-only" htmlFor="block-phone">
              {t("Phone number")}
            </label>
            <input
              id="block-phone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              value={phone}
              maxLength={40}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+383 44 123 456"
              className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <label className="sr-only" htmlFor="block-reason">
              {t("Reason (optional)")}
            </label>
            <input
              id="block-reason"
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("Reason (optional)")}
              className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <button type="submit" className={cn(BTN, "border border-border bg-card hover:bg-muted")} disabled={busy !== null || !phone.trim()}>
              {busy === "new" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {t("Block number")}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">{t("Its cars on hold are freed at once.")}</p>
        </form>
      </div>

      <RequestDialog open={confirm !== null} title={t("Unblock this number?")} busy={busy !== null} onClose={() => setConfirm(null)}>
        <p className="text-sm text-muted-foreground">
          {t("{phone} can send requests from your website again.", { phone: confirm?.phone ?? "" })}
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <button type="button" className={cn(BTN, "text-muted-foreground hover:bg-muted sm:flex-1")} onClick={() => setConfirm(null)} disabled={busy !== null}>
            {t("No, go back")}
          </button>
          <button
            type="button"
            className={cn(BTN, "bg-primary text-primary-foreground hover:bg-primary/90 sm:flex-1")}
            disabled={busy !== null}
            onClick={async () => {
              if (!confirm) return;
              const ok = await run(confirm.id, () => unblockPhone(confirm.id));
              if (ok) setConfirm(null);
            }}
          >
            {busy !== null && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {t("Unblock")}
          </button>
        </div>
      </RequestDialog>
    </section>
  );
}
