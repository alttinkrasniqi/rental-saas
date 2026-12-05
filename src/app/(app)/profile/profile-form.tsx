"use client";

import { useState, useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Camera, Check, Trash2, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/provider";
import { keepValues } from "@/components/keep-form-values";
import {
  updateMyProfile, uploadAvatar, removeAvatar, changeMyPassword,
  type ProfileResult, type AvatarResult,
} from "./actions";

type Member = {
  name: string; email: string; phone: string; position: string;
  avatar_url: string | null; role: string;
};
type T = (k: string, v?: any) => string;

function initials(name: string, email: string) {
  const base = (name || email || "?").trim();
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return base.slice(0, 2).toUpperCase();
}

function SaveBtn({ label, t }: { label: string; t: T }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending}
      className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90 disabled:opacity-60">
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {label}
    </button>
  );
}

function AvatarUploading() {
  const { pending } = useFormStatus();
  if (!pending) return null;
  return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /></span>;
}

export function ProfileForm({ member }: { member: Member }) {
  const t = useT();
  const [profState, profAction] = useActionState<ProfileResult, FormData>(updateMyProfile, {});
  const [avaState, avaAction] = useActionState<AvatarResult, FormData>(uploadAvatar, {});
  const [pwState, pwAction] = useActionState<ProfileResult, FormData>(changeMyPassword, {});

  const avatar = avaState.url || member.avatar_url;

  return (
    <div className="space-y-5">
      {/* identity card: photo + details */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-center gap-4">
          {avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatar} alt="" className="h-16 w-16 shrink-0 rounded-full object-cover" />
          ) : (
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-primary/10 text-lg font-extrabold uppercase text-primary">
              {initials(member.name, member.email)}
            </span>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <form action={avaAction}>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-sm font-bold transition hover:bg-muted">
                <Camera className="h-4 w-4" /> {t("Change photo")}
                <input type="file" name="file" accept="image/*" className="sr-only"
                  onChange={(e) => { if (e.currentTarget.files?.length) e.currentTarget.form?.requestSubmit(); }} />
              </label>
              <AvatarUploading />
            </form>
            {avatar && (
              <form action={removeAvatar}>
                <button type="submit" className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-sm font-bold text-muted-foreground transition hover:bg-muted">
                  <Trash2 className="h-4 w-4" /> {t("Remove photo")}
                </button>
              </form>
            )}
          </div>
        </div>
        {avaState.error && <p className="mt-2 text-sm font-medium text-rose-600">{avaState.error}</p>}

        <form action={profAction} onSubmit={keepValues(profAction)} className="mt-5 space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-bold">{t("Full name")}</label>
            <input name="name" defaultValue={member.name} autoComplete="name"
              className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" />
            <p className="mt-1 text-xs text-muted-foreground">{t("This is how your name appears to the team.")}</p>
          </div>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold">{t("Phone")}</label>
              <input name="phone" defaultValue={member.phone} autoComplete="tel"
                className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold">{t("Position")}</label>
              <input name="position" defaultValue={member.position} placeholder={t("e.g. Agent")}
                className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition placeholder:text-muted-foreground/60 focus:border-primary focus:ring-2 focus:ring-primary/15" />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold">{t("Email")}</label>
            <input value={member.email} disabled
              className="w-full cursor-not-allowed rounded-xl border border-border bg-muted/50 px-3.5 py-2.5 text-sm text-muted-foreground" />
          </div>
          <div className="flex items-center gap-3 pt-1">
            <SaveBtn label={t("Save changes")} t={t} />
            {profState.ok && <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-600 dark:text-emerald-400"><Check className="h-4 w-4" /> {t("Profile updated.")}</span>}
            {profState.error && <span className="text-sm font-medium text-rose-600">{profState.error}</span>}
          </div>
        </form>
      </div>

      {/* password card */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h3 className="text-sm font-extrabold">{t("Change password")}</h3>
        <form action={pwAction} onSubmit={keepValues(pwAction)} className="mt-3.5 space-y-3.5">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold">{t("New password")}</label>
              <input name="password" type="password" autoComplete="new-password"
                className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold">{t("Confirm new password")}</label>
              <input name="confirm" type="password" autoComplete="new-password"
                className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t("Use at least 8 characters, with a number and an uppercase letter.")}</p>
          <div className="flex items-center gap-3 pt-1">
            <SaveBtn label={t("Update password")} t={t} />
            {pwState.ok && <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-600 dark:text-emerald-400"><Check className="h-4 w-4" /> {t("Password updated.")}</span>}
            {pwState.error && <span className="text-sm font-medium text-rose-600">{pwState.error}</span>}
          </div>
        </form>
      </div>
    </div>
  );
}
