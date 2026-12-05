import { redirect } from "next/navigation";
import { getBusiness, getCurrentUser } from "@/lib/business";
import { createClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { PageHeader } from "@/components/page-header";
import { ProfileForm } from "./profile-form";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const t = await getT();
  const business = await getBusiness();
  if (!business) redirect("/onboarding");
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const supabase = await createClient();
  const { data: m } = await supabase
    .from("business_memberships")
    .select("id, name, email, phone, position, avatar_url, role")
    .eq("business_id", business.id)
    .eq("user_id", user.id)
    .maybeSingle();

  const member = {
    name: (m?.name as string) ?? (user.user_metadata?.full_name as string) ?? "",
    email: (m?.email as string) ?? user.email ?? "",
    phone: (m?.phone as string) ?? "",
    position: (m?.position as string) ?? "",
    avatar_url: (m?.avatar_url as string) ?? null,
    role: (m?.role as string) ?? "owner",
  };

  return (
    <div>
      <PageHeader title={t("My profile")} subtitle={t("Update your name, contact and photo.")} />
      <div className="max-w-xl">
        <ProfileForm member={member} />
      </div>
    </div>
  );
}
