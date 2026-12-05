import { redirect } from "next/navigation";
import { getRoleDefaults } from "@/lib/business";
import { authorize, isAuthzError, type AuthzContext } from "@/lib/authorize";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getT } from "@/lib/i18n/server";
import { PageHeader } from "@/components/page-header";
import { TeamSection } from "../settings/team-section";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const t = await getT();

  // SEC-02 phase B: this page reads members' sign-in data with the master key,
  // so the owner check runs first (redirects happen outside the try).
  let ctx: AuthzContext | null = null;
  let target = "/dashboard";
  try {
    ctx = await authorize("owner", { action: "teamPage" });
  } catch (e) {
    if (!isAuthzError(e)) throw e;
    target = e.code === "UNAUTHENTICATED" ? "/login" : e.code === "NO_BUSINESS" ? "/onboarding" : "/dashboard";
  }
  if (!ctx) redirect(target);
  const business = ctx.business;
  const user = { id: ctx.userId };

  const supabase = await createClient();
  const { data } = await supabase
    .from("business_memberships")
    .select("id, user_id, name, email, role, permissions, phone, position, avatar_url, created_at")
    .eq("business_id", business.id)
    .order("created_at", { ascending: true });

  const rows = (data ?? []) as any[];

  // Attach each member's last sign-in (Active vs. not-logged-in-yet) via the admin API.
  const admin = createAdminClient();
  const members = await Promise.all(
    rows.map(async (r) => {
      let last_sign_in: string | null = null;
      try {
        const { data: u } = await admin.auth.admin.getUserById(r.user_id);
        last_sign_in = (u?.user?.last_sign_in_at as string) ?? null;
      } catch {}
      return { ...r, last_sign_in };
    })
  );

  const roleDefaults = await getRoleDefaults(business.id);

  return (
    <div>
      <PageHeader title={t("Team")} subtitle={t("Manage who can access your business and what they can do.")} />
      <div className="max-w-2xl">
        <TeamSection members={members as any} currentUserId={user?.id ?? ""} roleDefaults={roleDefaults} />
      </div>
    </div>
  );
}
