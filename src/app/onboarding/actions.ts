"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorize, isAuthzError } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";

export type OnboardingState = { error?: string };

// Turn a business name into a URL-safe slug (used in /s/<slug>).
function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // strip accents
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "biz";
}

// Find a slug not already taken (checks across all businesses via admin client).
async function uniqueSlug(base: string): Promise<string> {
  const admin = createAdminClient();
  let candidate = base;
  for (let i = 0; i < 50; i++) {
    const { data } = await admin
      .from("businesses")
      .select("id")
      .eq("slug", candidate)
      .maybeSingle();
    if (!data) return candidate;
    candidate = `${base}-${i + 2}`;
  }
  // extremely unlikely fallback
  return `${base}-${Math.random().toString(36).slice(2, 6)}`;
}

export async function createBusiness(
  _prev: OnboardingState,
  formData: FormData
): Promise<OnboardingState> {
  const name = String(formData.get("name") || "").trim();
  const currency = String(formData.get("currency") || "EUR").trim() || "EUR";
  const timezone = String(formData.get("timezone") || "Europe/Tirane").trim();
  const phone = String(formData.get("phone") || "").trim() || null;
  const address = String(formData.get("address") || "").trim() || null;
  const email = String(formData.get("email") || "").trim() || null;

  if (!name) return { error: "Shkruaj emrin e biznesit." };

  // SEC-02 phase B: master key below (slug lookup, owner membership) → the
  // signed-in user is checked first. Refusals: signed out → /login; an account
  // linked to more than one business → message. (Refusing users who already
  // belong to a business — F-6 — is phase C.)
  let signedOut = false;
  try {
    await authorize("self", { action: "createBusiness" });
  } catch (e) {
    if (isAuthzError(e) && e.code === "UNAUTHENTICATED") signedOut = true;
    else {
      const error = await actionErrorMessage(e);
      if (error) return { error };
      throw e;
    }
  }
  if (signedOut) redirect("/login");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: existing } = await supabase
    .from("businesses")
    .select("id")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (existing) redirect("/dashboard");

  const slug = await uniqueSlug(slugify(name));

  const { data: created, error } = await supabase.from("businesses").insert({
    owner_id: user.id,
    name,
    slug,
    currency,
    timezone,
    phone,
    address,
    email,
  }).select("id").single();
  if (error) return { error: error.message };

  // Owner membership (so staff/role resolution works from day one).
  if (created?.id) {
    const admin = createAdminClient();
    await admin.from("business_memberships").insert({
      business_id: created.id,
      user_id: user.id,
      role: "owner",
      email: user.email ?? null,
      name: (user.user_metadata?.full_name as string) ?? null,
    });
  }

  redirect("/dashboard");
}
