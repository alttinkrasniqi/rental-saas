import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { pickLocale } from "@/lib/i18n";
import { SiteChrome } from "./site-chrome";
import { LangProvider } from "./i18n";

// Per-tenant public booking site shell (header/footer). The business is
// resolved from the URL slug; nothing here is business-specific in code.
async function getBiz(slug: string) {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("businesses")
      .select("name, phone, email, address, slug")
      .eq("slug", slug)
      .maybeSingle();
    return data as {
      name: string;
      phone: string | null;
      email: string | null;
      address: string | null;
      slug: string;
    } | null;
  } catch {
    return null;
  }
}

export default async function PublicLayout(
  props: {
    children: React.ReactNode;
    params: Promise<{ slug: string }>;
  }
) {
  const params = await props.params;

  const {
    children
  } = props;

  const biz = await getBiz(params.slug);

  // Default language from the visitor's location + browser (manual switch still wins).
  let initialLang: "en" | "sq" = "en";
  try {
    const h = await headers();
    initialLang = pickLocale(h.get("x-vercel-ip-country"), h.get("accept-language"));
  } catch {}

  return (
    <LangProvider initial={initialLang}>
      <SiteChrome biz={biz} slug={params.slug}>
        {children}
      </SiteChrome>
    </LangProvider>
  );
}
