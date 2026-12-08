"use client";

// SEC-07: personal 2-step login (TOTP), moved from settings/two-factor.tsx to
// Profile. Same flow; restyled to design tokens and 44px targets.
import { useState, useTransition } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { enrollTwoFactor, verifyEnroll, disableTwoFactor } from "./security-actions";
import { useT } from "@/lib/i18n/provider";

const BTN = "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";
const BTN_PRIMARY = `${BTN} bg-primary text-primary-foreground shadow-sm hover:bg-primary/90`;
const BTN_SECONDARY = `${BTN} border border-border bg-card hover:bg-muted`;
const BTN_DANGER = `${BTN} border border-border bg-card text-destructive hover:bg-destructive/10`;

export function TwoFactorSection({ enabled: initialEnabled }: { enabled: boolean }) {
  const t = useT();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [mode, setMode] = useState<"idle" | "enrolling">("idle");
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const beginEnroll = () => {
    setErr(null);
    start(async () => {
      const r = await enrollTwoFactor();
      if (r.error) return setErr(r.error);
      setFactorId(r.factorId ?? null);
      setQr(r.qr ?? null);
      setSecret(r.secret ?? null);
      setMode("enrolling");
    });
  };

  const onVerify = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!factorId) return;
    const code = String(new FormData(e.currentTarget).get("code") || "");
    setErr(null);
    start(async () => {
      const r = await verifyEnroll(factorId, code);
      if (r.error) return setErr(r.error);
      setEnabled(true);
      setMode("idle");
      setQr(null);
      setSecret(null);
      setFactorId(null);
    });
  };

  const onDisable = () => {
    if (!confirm(t("Turn off two-factor authentication?"))) return;
    setErr(null);
    start(async () => {
      const r = await disableTwoFactor();
      if (r.error) return setErr(r.error);
      setEnabled(false);
    });
  };

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-start gap-3 p-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <ShieldCheck className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold tracking-tight">{t("Two-factor authentication")}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("Ask for a code from an authenticator app at login. Strongly recommended.")}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
            enabled
              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-muted text-muted-foreground"
          }`}
        >
          {enabled ? t("On") : t("Off")}
        </span>
      </div>

      <div className="border-t border-border/60 p-5">
        {err && (
          <p role="alert" className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
            {err}
          </p>
        )}

        {mode === "idle" &&
          (enabled ? (
            <button type="button" onClick={onDisable} disabled={pending} className={BTN_DANGER}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("Turn off")}
            </button>
          ) : (
            <button type="button" onClick={beginEnroll} disabled={pending} className={BTN_PRIMARY}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("Turn on")}
            </button>
          ))}

        {mode === "enrolling" && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t("1. Scan this code with Google Authenticator, Authy or similar.")}
            </p>
            {qr && (
              <div className="flex justify-center">
                {qr.startsWith("data:") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qr} alt={t("QR code for your authenticator app")} width={180} height={180} className="rounded-lg bg-card" />
                ) : (
                  <div style={{ width: 180, height: 180 }} dangerouslySetInnerHTML={{ __html: qr }} />
                )}
              </div>
            )}
            {secret && (
              <p className="break-all text-center text-xs text-muted-foreground">
                {t("Or enter this key manually:")}
                <br />
                <code className="mt-1 inline-block rounded bg-muted px-2 py-1 font-mono text-sm tracking-wider text-foreground">
                  {secret}
                </code>
              </p>
            )}
            <form onSubmit={onVerify} className="space-y-3">
              <label htmlFor="totp-code" className="block text-sm text-muted-foreground">
                {t("2. Enter the 6-digit code it shows:")}
              </label>
              <input
                id="totp-code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="______"
                required
                className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-center text-lg font-bold tracking-[6px] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15"
              />
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={pending} className={BTN_PRIMARY}>
                  {pending && <Loader2 className="h-4 w-4 animate-spin" />}
                  {t("Verify & turn on")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("idle");
                    setErr(null);
                  }}
                  className={BTN_SECONDARY}
                >
                  {t("Cancel")}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
