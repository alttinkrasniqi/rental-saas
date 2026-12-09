"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, Check, Clock, Info, Loader2, MessageCircle, Phone, Unlock, User } from "lucide-react";
import { useT } from "@/lib/i18n/provider";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { waLink } from "@/lib/phone";
import { declineWaText } from "@/lib/booking-requests";
import type { RequestItem } from "@/lib/booking-requests.server";
import {
  approvedWaText,
  dmyHmLocal,
  dmyLocal,
  holdBadge,
  localDays,
  noHoldReasonKey,
  parseAmountToCents,
  requestButtons,
  toastForCode,
  type HoldTone,
  type RequestCaps,
} from "@/lib/request-ui";
import { LockLine } from "@/components/lock-line";
import { approveOnlineRequest, blockRequestPhone, declineOnlineRequest, releaseRequestHold, type RequestActionResult } from "./actions";
import { RequestDialog } from "./request-dialog";

const TONE: Record<HoldTone, string> = {
  warn: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  urgent: "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  neutral: "bg-muted text-muted-foreground",
};
const BADGE = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold";
const BTN = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-semibold transition disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const BTN_PRIMARY = cn(BTN, "bg-primary text-primary-foreground hover:bg-primary/90");
const BTN_SECONDARY = cn(BTN, "border border-border bg-card hover:bg-muted");
const BTN_GHOST = cn(BTN, "text-muted-foreground hover:bg-muted hover:text-foreground");
const ICON_BTN =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-card transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type Dialog =
  | { kind: "approve"; item: RequestItem }
  | { kind: "decline"; item: RequestItem }
  | { kind: "release"; item: RequestItem }
  | { kind: "block"; item: RequestItem };

type After =
  | { kind: "approved"; item: RequestItem; res: RequestActionResult }
  | { kind: "declined"; item: RequestItem };

export function RequestsBoard({
  pending,
  expired,
  decided,
  nowMs,
  caps,
  currency,
  children,
}: {
  pending: RequestItem[];
  expired: RequestItem[];
  decided: RequestItem[];
  /** Server time when the page was rendered (the countdown starts from it, then ticks). */
  nowMs: number;
  caps: RequestCaps;
  currency: string;
  /** Rendered under the open requests (old requests, blocked numbers). */
  children?: React.ReactNode;
}) {
  const t = useT();
  const router = useRouter();
  const [tab, setTab] = useState<"open" | "history">("open");
  const [now, setNow] = useState(nowMs);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [after, setAfter] = useState<After | null>(null);

  // The countdown ticks in the browser from hold_until; "expired" is worked
  // out from the time, so an open page never shows a hold that has ended.
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 30_000);
    window.addEventListener("focus", tick);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      window.removeEventListener("focus", tick);
    };
  }, []);

  const openCount = pending.length + expired.length;

  async function run(fn: () => Promise<RequestActionResult>, onOk?: (r: RequestActionResult) => void) {
    setBusy(true);
    let res: RequestActionResult;
    try {
      res = await fn();
    } catch {
      res = { ok: false, code: "failed" };
    }
    setBusy(false);
    const tt = toastForCode(res.code, res.ok);
    const text = res.ok ? t(tt.key) : res.error || t(tt.key);
    if (tt.kind === "success") toast.success(text);
    else if (tt.kind === "info") toast.info(text);
    else toast.error(text);
    if (res.ok) {
      setDialog(null);
      onOk?.(res);
      router.refresh();
    } else if (res.code === "already_handled" || res.code === "not_found" || res.code === "changed_retry") {
      setDialog(null);
      router.refresh();
    }
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("Online requests")} className="grid grid-cols-2 gap-1 rounded-2xl bg-muted/60 p-1 sm:max-w-sm">
        {(
          [
            ["open", t("Waiting ({n})", { n: openCount })],
            ["history", t("History")],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              "min-h-11 rounded-xl px-3 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tab === k ? "bg-card shadow-sm ring-1 ring-black/5 dark:ring-white/10" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {after && <AfterPanel after={after} onClose={() => setAfter(null)} />}

      {tab === "open" ? (
        <>
          {openCount === 0 ? (
            <div className="rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-muted">
                <Clock className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              </div>
              <p className="text-sm text-muted-foreground">{t("No requests waiting. New requests from your website will appear here.")}</p>
            </div>
          ) : null}

          {pending.length > 0 && (
            <Section title={t("Waiting")}>
              {pending.map((i) => (
                <RequestCard key={i.id} item={i} now={now} caps={caps} currency={currency} onOpen={setDialog} />
              ))}
            </Section>
          )}
          {expired.length > 0 && (
            <Section title={t("Hold expired")} hint={t("These can still be approved if the car is still free.")}>
              {expired.map((i) => (
                <RequestCard key={i.id} item={i} now={now} caps={caps} currency={currency} onOpen={setDialog} />
              ))}
            </Section>
          )}
          {children}
        </>
      ) : decided.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card p-6 text-center text-sm text-muted-foreground shadow-sm">
          {t("No decided requests yet.")}
        </p>
      ) : (
        <Section title={t("Last {n} decided", { n: decided.length })}>
          {decided.map((i) => (
            <DecidedCard key={i.id} item={i} currency={currency} />
          ))}
        </Section>
      )}

      {dialog?.kind === "approve" && (
        <ApproveDialog
          item={dialog.item}
          currency={currency}
          canOverride={caps.priceOverride}
          busy={busy}
          onClose={() => setDialog(null)}
          onApprove={(input) =>
            run(
              () => approveOnlineRequest(dialog.item.id, input),
              (res) => setAfter({ kind: "approved", item: dialog.item, res }),
            )
          }
        />
      )}
      {dialog?.kind === "decline" && (
        <DeclineDialog
          item={dialog.item}
          busy={busy}
          onClose={() => setDialog(null)}
          onDecline={(reason) =>
            run(
              () => declineOnlineRequest(dialog.item.id, reason),
              () => setAfter({ kind: "declined", item: dialog.item }),
            )
          }
        />
      )}
      {dialog?.kind === "release" && (
        <RequestDialog open title={t("Release the hold?")} busy={busy} onClose={() => setDialog(null)}>
          <p className="text-sm text-muted-foreground">
            {t("The car becomes free on your website again for these dates. The request stays here and you can still approve it later.")}
          </p>
          <DialogButtons
            busy={busy}
            onCancel={() => setDialog(null)}
            confirmLabel={t("Release hold")}
            onConfirm={() => run(() => releaseRequestHold(dialog.item.id))}
          />
        </RequestDialog>
      )}
      {dialog?.kind === "block" && (
        <BlockDialog
          item={dialog.item}
          busy={busy}
          onClose={() => setDialog(null)}
          onBlock={(reason) =>
            run(
              () => blockRequestPhone({ requestId: dialog.item.id, reason }),
              (res) => {
                if (res.holdsReleased && res.holdsReleased > 0) toast.info(t("Holds ended: {n}", { n: res.holdsReleased }));
              },
            )
          }
        />
      )}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground">{title}</h2>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">{children}</div>
    </section>
  );
}

function ClientBadge({ existing }: { existing: boolean }) {
  const t = useT();
  return existing ? (
    <span className={cn(BADGE, "bg-muted text-muted-foreground")}>{t("Existing client")}</span>
  ) : (
    <span className={cn(BADGE, "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300")}>{t("New client")}</span>
  );
}

function ContactButtons({ item, waHref }: { item: RequestItem; waHref?: string | null }) {
  const t = useT();
  const wa = waHref ?? item.waHref;
  return (
    <>
      {item.callHref && (
        <a href={item.callHref} className={ICON_BTN} aria-label={t("Call {name}", { name: item.customerName })}>
          <Phone className="h-4 w-4" aria-hidden="true" />
        </a>
      )}
      {wa && (
        <a
          href={wa}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(ICON_BTN, "text-emerald-700 dark:text-emerald-400")}
          aria-label={t("WhatsApp to {name}", { name: item.customerName })}
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
        </a>
      )}
    </>
  );
}

function RequestCard({
  item,
  now,
  caps,
  currency,
  onOpen,
}: {
  item: RequestItem;
  now: number;
  caps: RequestCaps;
  currency: string;
  onOpen: (d: Dialog) => void;
}) {
  const t = useT();
  const badge = holdBadge(item.holdState, item.holdUntil, now);
  const btn = requestButtons(caps, { group: item.group, holdState: item.holdState, liveNow: badge.live });
  const noHold = item.holdState === "none" ? noHoldReasonKey(item.noHoldReason) : null;
  const days = localDays(item.pickupAt, item.returnAt);

  return (
    <article className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold">
            {item.carName}
            {item.plate ? <span className="font-semibold text-muted-foreground"> · {item.plate}</span> : null}
          </p>
          <p className="text-sm text-muted-foreground">
            {dmyHmLocal(item.pickupAt)} → {dmyHmLocal(item.returnAt)} · {t(days === 1 ? "{n} day" : "{n} days", { n: days })}
          </p>
        </div>
        <span className={cn(BADGE, "shrink-0", TONE[badge.tone])}>
          <Clock className="h-3 w-3" aria-hidden="true" />
          {t(badge.key, badge.vars)}
        </span>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <User className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-sm font-semibold">
          <span className="break-words">{item.customerName}</span> <ClientBadge existing={item.existingClient} />
        </p>
        <p className="font-bold">{formatMoney(item.quotedTotalCents, currency)}</p>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("Price the customer was shown · sent {when}", { when: dmyHmLocal(item.createdAt) })}
        {!item.callHref && item.phone ? ` · ${item.phone}` : ""}
      </p>

      {item.priceChanged && item.todayCarCents !== null && item.quotedCarCents !== null && (
        <p className="mt-2 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {t("The car was shown at {shown}. Today it would be {today}.", {
              shown: formatMoney(item.quotedCarCents, currency),
              today: formatMoney(item.todayCarCents, currency),
            })}
          </span>
        </p>
      )}
      {noHold && <p className="mt-2 text-xs text-muted-foreground">{t(noHold)}</p>}
      {item.group === "expired" && <p className="mt-2 text-xs text-muted-foreground">{t("Can be approved if the car is still free.")}</p>}
      {item.note && (
        <p className="mt-2 whitespace-pre-line break-words rounded-xl bg-muted/50 px-3 py-2 text-xs">
          <span className="font-semibold">{t("Customer note")}:</span> {item.note}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <ContactButtons item={item} />
        {btn.decline && (
          <button type="button" className={cn(BTN_SECONDARY, "flex-1")} onClick={() => onOpen({ kind: "decline", item })}>
            {t("Decline")}
          </button>
        )}
        {btn.approve && (
          <button type="button" className={cn(BTN_PRIMARY, "flex-1")} onClick={() => onOpen({ kind: "approve", item })}>
            {t("Approve")}
          </button>
        )}
      </div>
      {btn.lockLine && (
        <LockLine className="mt-3">{t("Requests are approved by the owner or a manager. You can call the customer.")}</LockLine>
      )}
      {(btn.release || btn.block) && (
        <div className="mt-2 flex flex-wrap gap-x-2 border-t border-border/60 pt-2">
          {btn.release && (
            <button type="button" className={cn(BTN_GHOST, "px-3")} onClick={() => onOpen({ kind: "release", item })}>
              <Unlock className="h-4 w-4" aria-hidden="true" /> {t("Release hold")}
            </button>
          )}
          {btn.block && (
            <button type="button" className={cn(BTN_GHOST, "px-3")} onClick={() => onOpen({ kind: "block", item })}>
              <Ban className="h-4 w-4" aria-hidden="true" /> {t("Block number")}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function DecidedCard({ item, currency }: { item: RequestItem; currency: string }) {
  const t = useT();
  const status =
    item.status === "approved"
      ? { label: t("Approved"), cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" }
      : item.status === "declined"
        ? {
            label: item.declineKind === "walk_in" ? t("Declined — booked at the office") : t("Declined"),
            cls: "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
          }
        : { label: t("Cancelled"), cls: "bg-muted text-muted-foreground" };
  return (
    <article className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold">
            {item.carName}
            {item.plate ? <span className="font-semibold text-muted-foreground"> · {item.plate}</span> : null}
          </p>
          <p className="text-sm text-muted-foreground">
            {item.fromLabel} → {item.toLabel}
          </p>
        </div>
        <span className={cn(BADGE, "shrink-0", status.cls)}>{status.label}</span>
      </div>
      <div className="mt-2 flex items-center gap-2 text-sm">
        <User className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 font-semibold">{item.customerName}</span>
        <span className="font-bold">{formatMoney(item.approvedTotalCents ?? item.quotedTotalCents, currency)}</span>
      </div>
      {item.decidedAt && <p className="mt-1 text-xs text-muted-foreground">{t("Decided {when}", { when: dmyHmLocal(item.decidedAt) })}</p>}
      {item.declineReason && (
        <p className="mt-1 break-words text-xs text-muted-foreground">
          {t("Reason")}: {item.declineReason}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <ContactButtons item={item} />
        {item.rentalId && (
          <Link href={`/rentals/${item.rentalId}`} className={BTN_SECONDARY}>
            {t("Open booking")}
          </Link>
        )}
      </div>
    </article>
  );
}

function DialogButtons({
  busy,
  onCancel,
  onConfirm,
  confirmLabel,
  danger,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  confirmLabel: string;
  danger?: boolean;
}) {
  const t = useT();
  return (
    <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row">
      <button type="button" className={cn(BTN_GHOST, "sm:flex-1")} onClick={onCancel} disabled={busy}>
        {t("No, go back")}
      </button>
      <button
        type="button"
        className={cn(danger ? cn(BTN, "bg-destructive text-destructive-foreground hover:bg-destructive/90") : BTN_PRIMARY, "sm:flex-1")}
        onClick={onConfirm}
        disabled={busy}
        aria-busy={busy}
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {confirmLabel}
      </button>
    </div>
  );
}

function SummaryRows({ item }: { item: RequestItem }) {
  const t = useT();
  return (
    <dl className="space-y-1 rounded-xl bg-muted/50 p-3 text-sm">
      <div className="flex justify-between gap-3">
        <dt className="text-muted-foreground">{t("Car")}</dt>
        <dd className="text-right font-semibold">
          {item.carName}
          {item.plate ? ` · ${item.plate}` : ""}
        </dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-muted-foreground">{t("Dates")}</dt>
        <dd className="text-right font-semibold">
          {dmyLocal(item.pickupAt)} → {dmyLocal(item.returnAt)}
        </dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-muted-foreground">{t("Client")}</dt>
        <dd className="text-right font-semibold">{item.customerName}</dd>
      </div>
    </dl>
  );
}

function ApproveDialog({
  item,
  currency,
  canOverride,
  busy,
  onClose,
  onApprove,
}: {
  item: RequestItem;
  currency: string;
  canOverride: boolean;
  busy: boolean;
  onClose: () => void;
  onApprove: (input: { totalCents?: number | null; overrideReason?: string | null } | null) => void;
}) {
  const t = useT();
  const [mode, setMode] = useState<"keep" | "change">("keep");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const quoted = formatMoney(item.quotedTotalCents, currency);
  const typed = useMemo(() => parseAmountToCents(amount), [amount]);
  const label =
    mode === "change" && typed !== null ? t("Approve at {price}", { price: formatMoney(typed, currency) }) : t("Approve at {price}", { price: quoted });

  function submit() {
    setErr(null);
    if (mode === "keep" || !canOverride) return onApprove(null);
    if (typed === null) return setErr(t("Enter a valid amount."));
    if (typed === item.quotedTotalCents) return onApprove(null);
    if (!reason.trim()) return setErr(t("Write a reason for the price change."));
    onApprove({ totalCents: typed, overrideReason: reason.trim() });
  }

  return (
    <RequestDialog open title={t("Approve the request")} busy={busy} onClose={onClose}>
      <SummaryRows item={item} />
      {item.priceChanged && item.todayCarCents !== null && item.quotedCarCents !== null && (
        <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {t("The car was shown at {shown}. Today it would be {today}.", {
              shown: formatMoney(item.quotedCarCents, currency),
              today: formatMoney(item.todayCarCents, currency),
            })}
          </span>
        </p>
      )}
      {canOverride ? (
        <fieldset className="space-y-2">
          <legend className="sr-only">{t("Price")}</legend>
          <label className={cn("flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3", mode === "keep" ? "border-primary bg-primary/5" : "border-border")}>
            <input type="radio" name="price_mode" className="mt-1 h-4 w-4 accent-primary" checked={mode === "keep"} onChange={() => setMode("keep")} />
            <span>
              <span className="block text-sm font-semibold">{t("Keep {price}", { price: quoted })}</span>
              <span className="block text-xs text-muted-foreground">{t("The price the customer saw")}</span>
            </span>
          </label>
          <label className={cn("flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3", mode === "change" ? "border-primary bg-primary/5" : "border-border")}>
            <input type="radio" name="price_mode" className="mt-1 h-4 w-4 accent-primary" checked={mode === "change"} onChange={() => setMode("change")} />
            <span>
              <span className="block text-sm font-semibold">{t("Change the price")}</span>
              <span className="block text-xs text-muted-foreground">{t("Needs a reason. Tell the customer before you approve.")}</span>
            </span>
          </label>
          {mode === "change" && (
            <div className="space-y-2 pl-1">
              <label className="block text-xs font-medium text-muted-foreground" htmlFor={`amt-${item.id}`}>
                {t("New total ({currency})", { currency })}
              </label>
              <input
                id={`amt-${item.id}`}
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                placeholder={(item.quotedTotalCents / 100).toFixed(2)}
              />
              <label className="block text-xs font-medium text-muted-foreground" htmlFor={`why-${item.id}`}>
                {t("Reason for the change")}
              </label>
              <textarea
                id={`why-${item.id}`}
                value={reason}
                maxLength={500}
                rows={2}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          )}
        </fieldset>
      ) : (
        <p className="text-sm">{t("Stays {price} — the price the customer saw.", { price: quoted })}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {item.email
          ? t("After approval the car is booked for these dates and the customer gets a confirmation email.")
          : t("After approval the car is booked for these dates. The customer left no email — confirm by WhatsApp or phone.")}
      </p>
      {err && (
        <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
          {err}
        </p>
      )}
      <DialogButtons busy={busy} onCancel={onClose} onConfirm={submit} confirmLabel={label} />
    </RequestDialog>
  );
}

const DECLINE_REASONS = ["The car isn't free", "Couldn't reach the customer", "Other"] as const;

function DeclineDialog({
  item,
  busy,
  onClose,
  onDecline,
}: {
  item: RequestItem;
  busy: boolean;
  onClose: () => void;
  onDecline: (reason: string | null) => void;
}) {
  const t = useT();
  const [pick, setPick] = useState<(typeof DECLINE_REASONS)[number] | null>(null);
  const [other, setOther] = useState("");
  function submit() {
    if (!pick) return onDecline(null);
    if (pick === "Other") return onDecline(other.trim() || null);
    onDecline(t(pick));
  }
  return (
    <RequestDialog open title={t("Decline the request?")} busy={busy} onClose={onClose}>
      <SummaryRows item={item} />
      <p className="text-sm text-muted-foreground">{t("The dates are freed right away. The request stays in History.")}</p>
      <div>
        <p className="mb-2 text-xs font-medium text-muted-foreground">{t("Reason (optional)")}</p>
        <div className="flex flex-wrap gap-2">
          {DECLINE_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={pick === r}
              onClick={() => setPick(pick === r ? null : r)}
              className={cn(
                "min-h-11 rounded-full border px-4 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                pick === r ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-muted",
              )}
            >
              {t(r)}
            </button>
          ))}
        </div>
        {pick === "Other" && (
          <textarea
            aria-label={t("Reason")}
            value={other}
            maxLength={500}
            rows={2}
            onChange={(e) => setOther(e.target.value)}
            className="mt-2 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        )}
      </div>
      <DialogButtons busy={busy} onCancel={onClose} onConfirm={submit} confirmLabel={t("Decline")} />
    </RequestDialog>
  );
}

function BlockDialog({
  item,
  busy,
  onClose,
  onBlock,
}: {
  item: RequestItem;
  busy: boolean;
  onClose: () => void;
  onBlock: (reason: string | null) => void;
}) {
  const t = useT();
  const [reason, setReason] = useState("");
  return (
    <RequestDialog open title={t("Block this number?")} busy={busy} onClose={onClose}>
      <p className="text-sm font-semibold">
        {item.customerName}
        {item.phone ? <span className="font-normal text-muted-foreground"> · {item.phone}</span> : null}
      </p>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>{t("New website requests from this number are refused politely.")}</li>
        <li>{t("Every car this number holds right now is freed at once.")}</li>
        <li>{t("Its requests stay in the list. You can unblock the number any time.")}</li>
      </ul>
      <div>
        <label htmlFor={`blk-${item.id}`} className="mb-1 block text-xs font-medium text-muted-foreground">
          {t("Reason (optional)")}
        </label>
        <input
          id={`blk-${item.id}`}
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      <DialogButtons busy={busy} danger onCancel={onClose} onConfirm={() => onBlock(reason.trim() || null)} confirmLabel={t("Block number")} />
    </RequestDialog>
  );
}

function AfterPanel({ after, onClose }: { after: After; onClose: () => void }) {
  const t = useT();
  const { item } = after;
  const text = after.kind === "approved" ? approvedWaText(item.carName, item.fromLabel, item.toLabel) : declineWaText(item.carName, item.fromLabel, item.toLabel);
  const wa = waLink(item.phone, text);
  return (
    <div role="status" className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
          <Check className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {after.kind === "approved" ? t("Request approved — tell {name}", { name: item.customerName }) : t("Request declined — tell {name}", { name: item.customerName })}
          </p>
          {after.kind === "approved" && (
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              <li>{after.res.clientCreated ? t("A new client was added.") : t("Linked to the existing client with this phone.")}</li>
              {after.res.emailSent && <li>{t("A confirmation email was sent to the customer.")}</li>}
              {after.res.promoOverLimit && <li>{t("The discount code had reached its limit meanwhile; the price the customer saw was kept.")}</li>}
            </ul>
          )}
        </div>
      </div>
      <p className="mt-3 rounded-xl bg-muted/50 px-3 py-2 text-sm">{text}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {wa && (
          <a href={wa} target="_blank" rel="noopener noreferrer" className={cn(BTN, "flex-1 bg-emerald-600 text-white hover:bg-emerald-700")}>
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> {t("Send on WhatsApp")}
          </a>
        )}
        {after.kind === "approved" && after.res.rentalId && (
          <Link href={`/rentals/${after.res.rentalId}`} className={BTN_SECONDARY}>
            {t("Open booking")}
          </Link>
        )}
        <button type="button" className={BTN_GHOST} onClick={onClose}>
          {t("Close")}
        </button>
      </div>
    </div>
  );
}
