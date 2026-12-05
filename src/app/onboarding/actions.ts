"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorize, isAuthzError, AuthzError } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";

async function checkFailedMessage(): Promise<string> {
  return (await actionErrorMessage(new AuthzError("CHECK_FAILED"))) ?? "Provo përsëri.";
}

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
  // linked to more than one business → message.
  // SEC-02 phase C (plan F-6, known issue #51, ADR-0003 §5 "one business per
  // login"): only a user with NO membership and NO owned business may create
  // one. Anyone already in a business (owner, manager or agent) goes back to
  // their business — never a second one.
  let signedOut = false;
  let alreadyInBusiness = false;
  try {
    const self = await authorize("self", { action: "createBusiness" });
    alreadyInBusiness = self.businessId !== null;
  } catch (e) {
    if (isAuthzError(e) && e.code === "UNAUTHENTICATED") signedOut = true;
    else {
      const error = await actionErrorMessage(e);
      if (error) return { error };
      throw e;
    }
  }
  if (signedOut) redirect("/login");
  if (alreadyInBusiness) redirect("/dashboard");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Belt and braces (the resolver above already covers both): any membership
  // row or owned business → refuse. A failed check refuses too.
  const [mem, own] = await Promise.all([
    supabase.from("business_memberships").select("business_id").eq("user_id", user.id).limit(1),
    supabase.from("businesses").select("id").eq("owner_id", user.id).limit(1),
  ]);
  if (mem.error || own.error) return { error: await checkFailedMessage() };
  if ((mem.data?.length ?? 0) > 0 || (own.data?.length ?? 0) > 0) redirect("/dashboard");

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
