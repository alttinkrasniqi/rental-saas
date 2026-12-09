"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MessageCircle, Phone } from "lucide-react";
import { approveRequest, declineRequest } from "./actions";
import { useT } from "@/lib/i18n/provider";
import { telHref, waLink } from "@/lib/phone";
import { dmyLocal } from "@/lib/request-ui";
import { LockLine } from "@/components/lock-line";
import { cn } from "@/lib/utils";
import type { LegacyRequestItem } from "@/lib/booking-requests.server";

const BTN =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-semibold transition disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const ICON_BTN =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-card transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

// Old online requests stored as unapproved rentals (before PR 3.13). They keep
// the old Approve / Decline (approveRequest / declineRequest) until none are
// left (PR 3.15). Tokens only (mockup D7: no yellow in the back office).
export function RequestsList({ items: initial, canDecide = false }: { items: LegacyRequestItem[]; canDecide?: boolean }) {
  const t = useT();
  const router = useRouter();
  const [items, setItems] = useState<LegacyRequestItem[]>(initial);
  const [busy, setBusy] = useState<string | null>(null);

  async function act(id: string, kind: "approve" | "decline") {
    setBusy(id);
    let r: { ok: boolean; error?: string };
    try {
      r = kind === "approve" ? await approveRequest(id) : await declineRequest(id);
    } catch {
      r = { ok: false };
    }
    setBusy(null);
    if (r.ok) {
      toast.success(t(kind === "approve" ? "Request approved. The booking is confirmed." : "Request declined. Nothing was deleted."));
      setItems((prev) => prev.filter((i) => i.id !== id));
      router.refresh();
    } else toast.error(r.error || t("Something went wrong."));
  }

  if (items.length === 0) return null;

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground">{t("Older requests")}</h2>
        <p className="text-xs text-muted-foreground">{t("Sent before the new request system. They hold the car until you decide.")}</p>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {items.map((i) => {
          const call = telHref(i.phone);
          const wa = waLink(i.phone);
          return (
            <article key={i.id} className="rounded-2xl border border-border bg-card p-4 shadow-sm">
              <p className="font-bold">
                {i.carName}
                {i.plate ? <span className="font-semibold text-muted-foreground"> · {i.plate}</span> : null}
              </p>
              <p className="text-sm text-muted-foreground">
                {dmyLocal(i.from)} → {dmyLocal(i.to)}
              </p>
              <p className="mt-2 text-sm font-semibold">{i.customer}</p>
              {(i.phone || i.email) && (
                <p className="break-words text-xs text-muted-foreground">
                  {i.phone}
                  {i.phone && i.email ? " · " : ""}
                  {i.email}
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {call && (
                  <a href={call} className={ICON_BTN} aria-label={t("Call {name}", { name: i.customer })}>
                    <Phone className="h-4 w-4" aria-hidden="true" />
                  </a>
                )}
                {wa && (
                  <a
                    href={wa}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(ICON_BTN, "text-emerald-700 dark:text-emerald-400")}
                    aria-label={t("WhatsApp to {name}", { name: i.customer })}
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  </a>
                )}
                {canDecide && (
                  <>
                    <button
                      type="button"
                      onClick={() => act(i.id, "decline")}
                      disabled={busy === i.id}
                      className={cn(BTN, "flex-1 border border-border bg-card hover:bg-muted")}
                    >
                      {t("Decline")}
                    </button>
                    <button
                      type="button"
                      onClick={() => act(i.id, "approve")}
                      disabled={busy === i.id}
                      aria-busy={busy === i.id}
                      className={cn(BTN, "flex-1 bg-primary text-primary-foreground hover:bg-primary/90")}
                    >
                      {busy === i.id ? "…" : t("Approve")}
                    </button>
                  </>
                )}
              </div>
              {!canDecide && (
                <LockLine className="mt-3">{t("Requests are approved by the owner or a manager. You can call the customer.")}</LockLine>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
