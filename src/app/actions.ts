"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { authorize } from "@/lib/authorize";
import { LOCALE_COOKIE, DEFAULT_LOCALE } from "@/lib/i18n/dict";
import { SUPPORTED } from "@/lib/i18n";

export async function logout() {
  const supabase = await createClient();
  try {
    const { logAudit } = await import("@/lib/audit");
    await logAudit({ action: "logout" });
  } catch {}
  try {
    await supabase.auth.signOut();
  } catch {}

  // Belt-and-braces: make sure the Supabase auth cookies are actually gone,
  // otherwise the middleware sees a valid session and bounces back to /dashboard
  // (which looks like the page just "refreshing" instead of logging out).
  try {
    const store = await cookies();
    for (const c of store.getAll()) {
      if (c.name.startsWith("sb-")) store.delete(c.name);
    }
  } catch {}

  redirect("/");
}

// Persist the chosen UI language in a cookie (read by getLocale / the provider).
export async function setLocale(locale: string) {
  (await cookies()).set(LOCALE_COOKIE, SUPPORTED.includes(locale) ? locale : DEFAULT_LOCALE, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

// Mark the welcome tour as seen for this account (so it never shows again).
// SEC-02 E: authorize("self"); only the user's own business row (owner_id = me).
export async function markWelcomeSeen() {
  let userId: string;
  try {
    userId = (await authorize("self", { action: "markWelcomeSeen" })).userId;
  } catch {
    return;
  }
  const supabase = await createClient();
  await supabase.from("businesses").update({ welcome_seen: true }).eq("owner_id", userId);
}
