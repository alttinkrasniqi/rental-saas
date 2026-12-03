"use client";

import { useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { UserPlus, Trash2, Copy, Check, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { useT } from "@/lib/i18n/provider";
import { PERMISSIONS, PERMISSION_LABELS, effectivePermissions } from "@/lib/permissions";
import { createStaff, updateStaffRole, updateStaffPermissions, removeStaff, type StaffResult } from "./staff-actions";

type Member = { id: string; user_id: string; name: string | null; email: string | null; role: string; permissions: any };

function SubmitBtn({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-60">
      <UserPlus className="h-4 w-4" /> {pending ? "…" : label}
    </button>
  );
}

function MemberRow({ m, isSelf, t }: { m: Member; isSelf: boolean; t: (k: string, v?: any) => string }) {
  const [openPerms, setOpenPerms] = useState(false);
  const eff = effectivePermissions(m.role, m.permissions);
  return (
    <div className="rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold uppercase text-primary">
          {(m.name || m.email || "?").slice(0, 2)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {m.name || m.email}{isSelf && <span className="text-muted-foreground"> · {t("You")}</span>}
          </p>
          {m.name && m.email && <p className="truncate text-xs text-muted-foreground">{m.email}</p>}
        </div>
        <div className="flex items-center gap-2">
          <form action={updateStaffRole}>
            <input type="hidden" name="membership_id" value={m.id} />
            <select name="role" defaultValue={m.role} onChange={(e) => e.currentTarget.form?.requestSubmit()}
              className="rounded-md border border-border bg-card px-2 py-1.5 text-xs font-semibold text-foreground">
              <option value="manager">{t("Manager")}</option>
              <option value="staff">{t("Staff")}</option>
            </select>
          </form>
          <button type="button" onClick={() => setOpenPerms((v) => !v)} aria-label={t("Permissions")}
            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground">
            <SlidersHorizontal className="h-4 w-4" />
          </button>
          <form action={removeStaff} onSubmit={(e) => { if (!confirm(t("Remove {name} from the team?", { name: m.name || m.email || "" }))) e.preventDefault(); }}>
            <input type="hidden" name="membership_id" value={m.id} />
            <button type="submit" aria-label={t("Remove")} className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40">
              <Trash2 className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>

      {openPerms && (
        <form action={(fd) => updateStaffPermissions(fd)} className="mt-3 border-t border-border/60 pt-3">
          <input type="hidden" name="membership_id" value={m.id} />
          <p className="mb-2 text-xs font-semibold text-muted-foreground">{t("What this member can access")}</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
            {PERMISSIONS.map((k) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name={`perm_${k}`} defaultChecked={eff[k]}
                  className="h-4 w-4 rounded border-border text-primary focus:ring-primary" />
                {t(PERMISSION_LABELS[k])}
              </label>
            ))}
          </div>
          <div className="mt-3"><SubmitBtn label={t("Save")} /></div>
        </form>
      )}
    </div>
  );
}

export function TeamSection({ members, currentUserId }: { members: Member[]; currentUserId: string }) {
  const t = useT();
  const [state, formAction] = useFormState<StaffResult, FormData>(createStaff, {});
  const [copied, setCopied] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const showCreds = state?.ok && state.tempPassword && !dismissed;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        {members.map((m) => {
          const isSelf = m.user_id === currentUserId;
          if (m.role === "owner") {
            return (
              <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold uppercase text-primary">{(m.name || m.email || "?").slice(0, 2)}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{m.name || m.email}{isSelf && <span className="text-muted-foreground"> · {t("You")}</span>}</p>
                  {m.name && m.email && <p className="truncate text-xs text-muted-foreground">{m.email}</p>}
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary"><ShieldCheck className="h-3.5 w-3.5" /> {t("Owner")}</span>
              </div>
            );
          }
          return <MemberRow key={m.id} m={m} isSelf={isSelf} t={t} />;
        })}
        {members.filter((m) => m.role !== "owner").length === 0 && (
          <p className="text-sm text-muted-foreground">{t("No staff yet. Add people who help you run the business.")}</p>
        )}
      </div>

      {showCreds && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/40">
          <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">{t("Account created")}</p>
          <p className="mt-0.5 text-xs text-emerald-700 dark:text-emerald-400">{t("Share these — they change the password on first login.")}</p>
          <div className="mt-2.5 grid gap-1.5 text-sm">
            <div className="flex items-center gap-2"><span className="w-20 text-muted-foreground">{t("Email")}</span><code className="rounded bg-card px-2 py-1 font-mono text-xs">{state.email}</code></div>
            <div className="flex items-center gap-2">
              <span className="w-20 text-muted-foreground">{t("Temporary password")}</span>
              <code className="rounded bg-card px-2 py-1 font-mono text-xs">{state.tempPassword}</code>
              <button type="button" onClick={() => { navigator.clipboard?.writeText(`${state.email}\n${state.tempPassword}`); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs font-medium hover:bg-muted">
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? t("Copied") : t("Copy")}
              </button>
            </div>
          </div>
          <button type="button" onClick={() => setDismissed(true)} className="mt-3 text-xs font-semibold text-emerald-700 underline hover:no-underline dark:text-emerald-400">{t("Done")}</button>
        </div>
      )}

      <form action={(fd) => { setDismissed(false); formAction(fd); }} className="rounded-xl border border-dashed border-border p-3">
        <p className="mb-2 text-sm font-medium">{t("Add staff")}</p>
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <input name="name" placeholder={t("Name")} className="rounded-md border border-border bg-card px-3 py-2 text-sm" />
          <input name="email" type="email" required placeholder={t("Email")} className="rounded-md border border-border bg-card px-3 py-2 text-sm" />
          <select name="role" defaultValue="staff" className="rounded-md border border-border bg-card px-3 py-2 text-sm font-semibold">
            <option value="staff">{t("Staff")}</option>
            <option value="manager">{t("Manager")}</option>
          </select>
        </div>
        {state?.error && <p className="mt-1.5 text-xs text-rose-600">{state.error}</p>}
        <p className="mt-1.5 text-xs text-muted-foreground">{t("You can fine-tune their access after adding them.")}</p>
        <div className="mt-2.5"><SubmitBtn label={t("Add staff")} /></div>
      </form>
    </div>
  );
}
