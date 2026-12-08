"use client";

// SEC-07: the signed-in user's trusted devices, moved from
// settings/devices-section.tsx to Profile. Same behaviour; restyled to design
// tokens and 44px targets; removal errors are now shown.
import { useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { Loader2, MonitorSmartphone } from "lucide-react";
import { revokeDevice, revokeAllDevices, type TrustedDevice } from "./security-actions";
import { useT } from "@/lib/i18n/provider";
import { formatDate } from "@/lib/format";

const BTN = "inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-4 text-sm font-bold transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

function friendlyDevice(ua: string | null, t: (k: string) => string): string {
  if (!ua) return t("Unknown device");
  const os = /iPhone/.test(ua) ? "iPhone"
    : /iPad/.test(ua) ? "iPad"
    : /Android/.test(ua) ? "Android"
    : /Mac OS X|Macintosh/.test(ua) ? "macOS"
    : /Windows/.test(ua) ? "Windows"
    : /Linux/.test(ua) ? "Linux"
    : "";
  const browser = /Edg\//.test(ua) ? "Edge"
    : /OPR\//.test(ua) ? "Opera"
    : /Chrome\//.test(ua) ? "Chrome"
    : /Firefox\//.test(ua) ? "Firefox"
    : /Safari\//.test(ua) ? "Safari"
    : "";
  return [browser, os].filter(Boolean).join(" · ") || t("Device");
}

// dd/MM/yyyy; a missing or broken date shows nothing instead of crashing the list.
function safeDate(s: string | null): string {
  if (!s) return "";
  try {
    return formatDate(s);
  } catch {
    return "";
  }
}

function LogoutAllButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={`${BTN} text-muted-foreground`}>
      {pending && <Loader2 className="h-4 w-4 animate-spin" />}
      {label}
    </button>
  );
}

export function TrustedDevicesSection({ devices }: { devices: TrustedDevice[] }) {
  const t = useT();
  const [list, setList] = useState(devices);
  const [pending, start] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const onRevoke = (id: string) => {
    setBusyId(id);
    setErr(null);
    start(async () => {
      const r = await revokeDevice(id);
      if (r.error) setErr(r.error);
      else setList((prev) => prev.filter((d) => d.id !== id));
      setBusyId(null);
    });
  };

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-start gap-3 p-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <MonitorSmartphone className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold tracking-tight">{t("Trusted devices")}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("Browsers that can sign in without an email code. Remove any you don't recognize.")}
          </p>
        </div>
      </div>

      <div className="space-y-3 border-t border-border/60 p-5">
        {err && (
          <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
            {err}
          </p>
        )}

        {list.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("No trusted devices yet.")}</p>
        ) : (
          <ul className="space-y-2">
            {list.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 rounded-xl border border-border/70 p-3.5">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <span className="truncate">{friendlyDevice(d.label, t)}</span>
                    {d.current && (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                        {t("This device")}
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t("Added")} {safeDate(d.created_at)}
                    {d.expires_at ? ` · ${t("expires")} ${safeDate(d.expires_at)}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRevoke(d.id)}
                  disabled={pending && busyId === d.id}
                  className={`${BTN} text-destructive hover:bg-destructive/10`}
                >
                  {pending && busyId === d.id && <Loader2 className="h-4 w-4 animate-spin" />}
                  {t("Remove")}
                </button>
              </li>
            ))}
          </ul>
        )}

        <form action={revokeAllDevices}>
          <LogoutAllButton label={t("Log out of all devices")} />
        </form>
      </div>
    </div>
  );
}
