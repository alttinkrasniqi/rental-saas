import { redirect } from "next/navigation";
import { getBusiness, getCurrentRole, getCurrentUser } from "@/lib/business";
import { createClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { PageHeader } from "@/components/page-header";
import { TeamSection } from "../settings/team-section";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const t = getT();
  const business = await getBusiness();
  if (!business) redirect("/onboarding");
  const role = await getCurrentRole();
  if (role !== "owner") redirect("/dashboard");

  const user = await getCurrentUser();
  const supabase = createClient();
  const { data } = await supabase
    .from("business_memberships")
    .select("id, user_id, name, email, role, permissions, phone, position, avatar_url")
    .eq("business_id", business.id)
    .order("created_at", { ascending: true });

  return (
    <div>
      <PageHeader title={t("Team")} subtitle={t("Manage who can access your business and what they can do.")} />
      <div className="max-w-2xl">
        <TeamSection members={(data ?? []) as any} currentUserId={user?.id ?? ""} />
      </div>
    </div>
  );
}
