"use client";

import { useState, useActionState } from "react";
import { useFormStatus } from "react-dom";
import { keepValues } from "@/components/keep-form-values";
import {
  Plus, Trash2, Copy, Check, Crown, X, Settings2, Search, Phone, Clock, ChevronDown,
  ClipboardList, CalendarDays, Users, Car, Megaphone, Wallet, Globe,
  ShieldCheck, UserRound, Settings as SettingsIcon, UserPlus,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/provider";
import {
  PERMISSIONS, PERMISSION_LABELS, PERMISSION_DESCRIPTIONS,
  effectivePermissions, defaultsForRole, type Permission, type RoleDefaultsMap,
} from "@/lib/permissions";
import {
  createStaff, updateStaffRole, updateStaffPermissions, removeStaff, updateRoleDefaults,
  type StaffResult,
} from "./staff-actions";

type Member = {
  id: string; user_id: string; name: string | null; email: string | null;
  role: string; permissions: any;
  phone?: string | null; position?: string | null; avatar_url?: string | null;
  created_at?: string | null; last_sign_in?: string | null;
};
type T = (k: string, v?: any) => string;

const PERM_ICON: Record<Permission, any> = {
  rentals: ClipboardList, calendar: CalendarDays, clients: Users, cars: Car,
  marketing: Megaphone, finance: Wallet, website: Globe, settings: SettingsIcon,
};

const AVATAR_PALETTE = [
  "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
  "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
  "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "bg-teal-100 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300",
  "bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-500/15 dark:text-fuchsia-300",
];
function avatarClass(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length];
}
function initials(m: Member) {
  const base = (m.name || m.email || "?").trim();
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return base.slice(0, 2).toUpperCase();
}
function fmtDate(iso?: string | null) {
  if (!iso) return "";
  try { return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); }
  catch { return ""; }
}
function relTime(t: T, iso?: string | null) {
  if (!iso) return null;
  const diff = Date.now() - new Date(iso).getTime();
  if (isNaN(diff)) return null;
  const m = Math.floor(diff / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (m < 1) return t("just now");
  if (h < 1) return t("{n}m ago", { n: m });
  if (d < 1) return t("{n}h ago", { n: h });
  if (d < 30) return t("{n}d ago", { n: d });
  return fmtDate(iso);
}

function Avatar({ m }: { m: Member }) {
  if (m.avatar_url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={m.avatar_url} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />;
  }
  return (
    <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-extrabold uppercase", avatarClass(m.email || m.name || "?"))}>
      {initials(m)}
    </span>
  );
}

function RolePill({ role, t }: { role: string; t: T }) {
  if (role === "owner")
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary">
        <Crown className="h-3.5 w-3.5" /> {t("Owner")}
      </span>
    );
  if (role === "manager")
    return <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-bold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">{t("Manager")}</span>;
  return <span className="rounded-full bg-muted px-3 py-1 text-xs font-bold text-muted-foreground">{t("Staff")}</span>;
}

// ---- stats ----

function StatTiles({ members, t }: { members: Member[]; t: T }) {
  const total = members.length;
  const managers = members.filter((m) => m.role === "manager").length;
  const staff = members.filter((m) => m.role === "staff").length;
  const pending = members.filter((m) => !m.last_sign_in).length;
  const tiles = [
    { label: t("Members"), value: total, Icon: Users, accent: false },
    { label: t("Managers"), value: managers, Icon: ShieldCheck, accent: false },
    { label: t("Staff"), value: staff, Icon: UserRound, accent: false },
    { label: t("Awaiting first login"), value: pending, Icon: Clock, accent: pending > 0 },
  ];
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      {tiles.map((x) => (
        <div key={x.label} className="rounded-2xl border border-border bg-card p-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{x.label}</span>
            <x.Icon className={cn("h-4 w-4", x.accent ? "text-amber-500" : "text-muted-foreground/60")} />
          </div>
          <p className={cn("mt-1 text-2xl font-extrabold tracking-tight", x.accent ? "text-amber-600 dark:text-amber-400" : "text-foreground")}>{x.value}</p>
        </div>
      ))}
    </div>
  );
}

function SearchBar({ query, setQuery, roleF, setRoleF, t }: { query: string; setQuery: (s: string) => void; roleF: string; setRoleF: (s: string) => void; t: T }) {
  const chips: [string, string][] = [["all", t("All")], ["owner", t("Owner")], ["manager", t("Manager")], ["staff", t("Staff")]];
  return (
    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="relative sm:w-72">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search members…")}
          className="w-full rounded-xl border border-border bg-background py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" />
      </div>
      <div className="inline-flex rounded-xl bg-muted p-0.5">
        {chips.map(([v, label]) => (
          <button key={v} type="button" onClick={() => setRoleF(v)}
            className={cn("rounded-lg px-3 py-1.5 text-xs font-bold transition", roleF === v ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---- access panel (role + permission toggles, auto-saving) ----

function SavedState({ t }: { t: T }) {
  const { pending } = useFormStatus();
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-semibold", pending ? "text-muted-foreground" : "text-emerald-600 dark:text-emerald-400")}>
      {pending ? t("Saving…") : (<><Check className="h-3.5 w-3.5" /> {t("All changes saved")}</>)}
    </span>
  );
}

function AccessPanel({ m, t, roleDefaults }: { m: Member; t: T; roleDefaults: RoleDefaultsMap }) {
  const eff = effectivePermissions(m.role, m.permissions, roleDefaults);
  return (
    <div className="border-t border-border bg-muted/20">
      <form action={updateStaffRole} className="flex items-center justify-between gap-3 px-4 pt-3.5">
        <input type="hidden" name="membership_id" value={m.id} />
        <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{t("Role")}</span>
        <div className="inline-flex rounded-xl bg-muted p-0.5">
          {(["manager", "staff"] as const).map((r) => (
            <label key={r} className={cn("cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-bold transition", m.role === r ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              <input type="radio" name="role" value={r} defaultChecked={m.role === r} onChange={(e) => e.currentTarget.form?.requestSubmit()} className="sr-only" />
              {t(r === "manager" ? "Manager" : "Staff")}
            </label>
          ))}
        </div>
      </form>

      <form key={m.role} action={updateStaffPermissions} className="px-4 pb-4 pt-3">
        <input type="hidden" name="membership_id" value={m.id} />
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{t("Access")}</span>
          <SavedState t={t} />
        </div>
        <div>
          {PERMISSIONS.map((k) => {
            const Icon = PERM_ICON[k];
            return (
              <div key={k} className="flex items-center gap-3 border-t border-border/50 py-2.5 first:border-t-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-background text-muted-foreground">
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-tight">{t(PERMISSION_LABELS[k])}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{t(PERMISSION_DESCRIPTIONS[k])}</p>
                </div>
                <label className="relative inline-flex cursor-pointer items-center">
                  <input type="checkbox" name={`perm_${k}`} defaultChecked={eff[k]} onChange={(e) => e.currentTarget.form?.requestSubmit()} className="peer sr-only" />
                  <span className="relative block h-6 w-11 rounded-full bg-zinc-200 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform after:content-[''] peer-checked:bg-primary peer-checked:after:translate-x-5 dark:bg-zinc-700" />
                </label>
              </div>
            );
          })}
        </div>
      </form>
    </div>
  );
}

// ---- member card ----

function MemberCard({ m, isSelf, t, roleDefaults }: { m: Member; isSelf: boolean; t: T; roleDefaults: RoleDefaultsMap }) {
  const [open, setOpen] = useState(false);
  const isOwner = m.role === "owner";
  const active = !!m.last_sign_in;
  const last = relTime(t, m.last_sign_in);
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-center gap-3 p-4">
        <Avatar m={m} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold">
            {m.name || m.email}
            {isSelf && <span className="font-medium text-muted-foreground"> · {t("You")}</span>}
          </p>
          {(m.position || (m.name && m.email)) && (
            <p className="truncate text-[13px] text-muted-foreground">
              {[m.position, m.name ? m.email : null].filter(Boolean).join(" · ")}
            </p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] font-medium">
            <span className={cn("inline-flex items-center gap-1.5", active ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-500")}>
              <span className={cn("h-1.5 w-1.5 rounded-full", active ? "bg-emerald-500" : "bg-amber-500")} />
              {active ? t("Active") : t("Not logged in yet")}
            </span>
            {m.phone && <span className="inline-flex items-center gap-1 text-muted-foreground"><Phone className="h-3 w-3" />{m.phone}</span>}
            {m.created_at && <span className="inline-flex items-center gap-1 text-muted-foreground"><CalendarDays className="h-3 w-3" />{t("Added {date}", { date: fmtDate(m.created_at) })}</span>}
            {active && last && <span className="inline-flex items-center gap-1 text-muted-foreground"><Clock className="h-3 w-3" />{last}</span>}
          </div>
        </div>
        <RolePill role={m.role} t={t} />
        {!isOwner && (
          <>
            <button type="button" onClick={() => setOpen((v) => !v)} aria-label={t("Edit access")}
              className={cn("flex h-9 w-9 items-center justify-center rounded-xl border transition", open ? "border-primary/30 bg-primary/5 text-primary" : "border-border text-muted-foreground hover:bg-muted hover:text-foreground")}>
              <Settings2 className="h-4 w-4" />
            </button>
            <form action={removeStaff} onSubmit={(e) => { if (!confirm(t("Remove {name} from the team?", { name: m.name || m.email || "" }))) e.preventDefault(); }}>
              <input type="hidden" name="membership_id" value={m.id} />
              <button type="submit" aria-label={t("Remove")}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-border text-muted-foreground transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:hover:border-rose-900/50 dark:hover:bg-rose-950/40">
                <Trash2 className="h-4 w-4" />
              </button>
            </form>
          </>
        )}
      </div>
      {!isOwner && open && <AccessPanel m={m} t={t} roleDefaults={roleDefaults} />}
    </div>
  );
}

// ---- add member modal ----

function AddSubmit({ t }: { t: T }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending}
      className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90 disabled:opacity-60">
      <UserPlus className="h-4 w-4" /> {pending ? "…" : t("Add member")}
    </button>
  );
}

function AddModal({ onClose, t }: { onClose: () => void; t: T }) {
  const [state, formAction] = useActionState<StaffResult, FormData>(createStaff, {});
  const [role, setRole] = useState<"staff" | "manager">("staff");
  const [copied, setCopied] = useState(false);
  const done = state?.ok && !!state.tempPassword;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div className="relative w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
        {!done ? (
          <>
            <div className="flex items-start justify-between gap-4 px-6 pt-6">
              <div>
                <h2 className="text-lg font-extrabold tracking-tight">{t("Add team member")}</h2>
                <p className="mt-0.5 text-sm text-muted-foreground">{t("Create their login and set what they can access.")}</p>
              </div>
              <button type="button" onClick={onClose} aria-label={t("Cancel")}
                className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form action={formAction} onSubmit={keepValues(formAction)} className="px-6 pb-6 pt-4">
              <div className="space-y-3.5">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-foreground">{t("Full name")}</label>
                  <input name="name" autoComplete="off"
                    className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-foreground">{t("Email")}</label>
                  <input name="email" type="email" required autoComplete="off"
                    className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-foreground">
                      {t("Phone")} <span className="font-medium text-muted-foreground">({t("optional")})</span>
                    </label>
                    <input name="phone" autoComplete="off"
                      className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-foreground">
                      {t("Position")} <span className="font-medium text-muted-foreground">({t("optional")})</span>
                    </label>
                    <input name="position" autoComplete="off" placeholder={t("e.g. Agent")}
                      className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition placeholder:text-muted-foreground/60 focus:border-primary focus:ring-2 focus:ring-primary/15" />
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-foreground">{t("Role")}</label>
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-muted p-1">
                    {(["staff", "manager"] as const).map((r) => (
                      <button type="button" key={r} onClick={() => setRole(r)}
                        className={cn("rounded-lg py-2 text-sm font-bold transition", role === r ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                        {t(r === "staff" ? "Staff" : "Manager")}
                      </button>
                    ))}
                  </div>
                  <input type="hidden" name="role" value={role} />
                </div>
              </div>
              {state?.error && <p className="mt-2.5 text-sm font-medium text-rose-600">{t(state.error)}</p>}
              <p className="mt-3.5 rounded-xl bg-muted/60 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
                {t("They'll get a temporary password to change on first login. You can fine-tune their access right after.")}
              </p>
              <div className="mt-4 flex justify-end gap-2.5">
                <button type="button" onClick={onClose}
                  className="rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-bold transition hover:bg-muted">{t("Cancel")}</button>
                <AddSubmit t={t} />
              </div>
            </form>
          </>
        ) : (
          <div className="px-6 py-7 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
              <Check className="h-6 w-6" />
            </div>
            <h3 className="text-base font-extrabold">{t("Account is ready")}</h3>
            <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">{t("Share these — they change the password on first login.")}</p>
            <div className="mt-4 rounded-2xl border border-border bg-muted/40 p-4 text-left">
              <div className="flex items-center justify-between gap-3 py-1.5">
                <span className="text-xs text-muted-foreground">{t("Email")}</span>
                <code className="truncate rounded-md border border-border bg-card px-2 py-1 font-mono text-xs font-semibold">{state.email}</code>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-border/60 py-1.5">
                <span className="text-xs text-muted-foreground">{t("Temporary password")}</span>
                <code className="rounded-md border border-border bg-card px-2 py-1 font-mono text-xs font-semibold">{state.tempPassword}</code>
              </div>
            </div>
            <div className="mt-4 flex justify-center gap-2.5">
              <button type="button"
                onClick={() => { navigator.clipboard?.writeText(`${state.email}\n${state.tempPassword}`); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-bold transition hover:bg-muted">
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? t("Copied") : t("Copy details")}
              </button>
              <button type="button" onClick={onClose}
                className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90">{t("Done")}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function RoleCell({ on }: { on: boolean }) {
  return (
    <td className="px-2 text-center align-middle">
      {on ? <Check className="mx-auto h-4 w-4 text-primary" /> : <span className="text-muted-foreground/30">—</span>}
    </td>
  );
}

function CellToggle({ name, defaultOn }: { name: string; defaultOn: boolean }) {
  return (
    <td className="px-2 text-center align-middle">
      <label className="relative inline-flex cursor-pointer items-center align-middle">
        <input type="checkbox" name={name} defaultChecked={defaultOn} onChange={(e) => e.currentTarget.form?.requestSubmit()} className="peer sr-only" />
        <span className="relative block h-5 w-9 rounded-full bg-zinc-200 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow after:transition-transform after:content-[''] peer-checked:bg-primary peer-checked:after:translate-x-4 dark:bg-zinc-700" />
      </label>
    </td>
  );
}

function RoleSaved({ t }: { t: T }) {
  const { pending } = useFormStatus();
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold", pending ? "text-muted-foreground" : "text-emerald-600 dark:text-emerald-400")}>
      {pending ? t("Saving…") : (<><Check className="h-3.5 w-3.5" /> {t("Saved")}</>)}
    </span>
  );
}

function RolesOverview({ t, roleDefaults }: { t: T; roleDefaults: RoleDefaultsMap }) {
  const [open, setOpen] = useState(false);
  const managerDef = defaultsForRole("manager", roleDefaults);
  const staffDef = defaultsForRole("staff", roleDefaults);
  const cols = [
    { id: "owner", label: t("Owner"), Icon: Crown, cls: "bg-primary/10 text-primary" },
    { id: "manager", label: t("Manager"), Icon: ShieldCheck, cls: "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300" },
    { id: "staff", label: t("Staff"), Icon: UserRound, cls: "bg-muted text-muted-foreground" },
  ];
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left">
        <div>
          <p className="text-sm font-extrabold">{t("Role permissions")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("Set what Manager and Staff can access by default. Owner always has full access.")}</p>
        </div>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <form key={JSON.stringify(roleDefaults)} action={updateRoleDefaults} className="border-t border-border">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="py-3 pl-4 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{t("Access")}</th>
                  {cols.map((c) => (
                    <th key={c.id} className="px-2 py-3">
                      <div className="flex flex-col items-center gap-1">
                        <span className={cn("flex h-6 w-6 items-center justify-center rounded-lg", c.cls)}><c.Icon className="h-3.5 w-3.5" /></span>
                        <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{c.label}</span>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PERMISSIONS.map((k) => {
                  const Icon = PERM_ICON[k];
                  return (
                    <tr key={k} className="border-t border-border/50">
                      <td className="py-2.5 pl-4">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Icon className="h-3.5 w-3.5" /></span>
                          <span className="text-sm font-semibold">{t(PERMISSION_LABELS[k])}</span>
                        </div>
                      </td>
                      <RoleCell on={true} />
                      <CellToggle name={`m_${k}`} defaultOn={managerDef.includes(k)} />
                      <CellToggle name={`s_${k}`} defaultOn={staffDef.includes(k)} />
                    </tr>
                  );
                })}
                <tr className="border-t border-border/50">
                  <td className="py-2.5 pl-4">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Users className="h-3.5 w-3.5" /></span>
                      <span className="text-sm font-semibold">{t("Team & billing")}</span>
                    </div>
                  </td>
                  <RoleCell on={true} />
                  <RoleCell on={false} />
                  <RoleCell on={false} />
                </tr>
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/30 px-4 py-2.5">
            <p className="text-xs text-muted-foreground">{t("Tip: override any of these per person with the toggles on their card.")}</p>
            <RoleSaved t={t} />
          </div>
        </form>
      )}
    </div>
  );
}

// ---- section ----

export function TeamSection({ members, currentUserId, roleDefaults }: { members: Member[]; currentUserId: string; roleDefaults: RoleDefaultsMap }) {
  const t = useT();
  const [addOpen, setAddOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [roleF, setRoleF] = useState("all");

  const total = members.length;
  const countLabel = total === 1 ? t("1 member") : t("{count} members", { count: total });

  const q = query.trim().toLowerCase();
  const filtered = members.filter((m) => {
    if (roleF !== "all" && m.role !== roleF) return false;
    if (q) {
      const hay = `${m.name || ""} ${m.email || ""} ${m.position || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-4">
      <StatTiles members={members} t={t} />

      <div className="flex items-center justify-between gap-3 pt-1">
        <p className="text-sm font-medium text-muted-foreground">{countLabel}</p>
        <button type="button" onClick={() => setAddOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90">
          <Plus className="h-4 w-4" /> {t("Add team member")}
        </button>
      </div>

      {total > 3 && <SearchBar query={query} setQuery={setQuery} roleF={roleF} setRoleF={setRoleF} t={t} />}

      <div className="space-y-2.5">
        {filtered.map((m) => (
          <MemberCard key={m.id} m={m} isSelf={m.user_id === currentUserId} t={t} roleDefaults={roleDefaults} />
        ))}
        {filtered.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border px-4 py-10 text-center">
            <p className="text-sm font-medium text-muted-foreground">
              {total === 0 ? t("No team members yet.") : t("No members match your search.")}
            </p>
          </div>
        )}
      </div>

      <RolesOverview t={t} roleDefaults={roleDefaults} />

      {addOpen && <AddModal onClose={() => setAddOpen(false)} t={t} />}
    </div>
  );
}
