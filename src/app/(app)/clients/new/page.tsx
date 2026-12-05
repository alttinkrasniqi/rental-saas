import { PageHeader } from "@/components/page-header";
import { ClientForm } from "../client-form";
import { createClientRecord } from "../actions";
import { getT } from "@/lib/i18n/server";

export default async function NewClientPage() {
  const t = await getT();
  return (
    <div>
      <PageHeader title={t("Add client")} />
      <ClientForm action={createClientRecord} submitLabel={t("Add client")} />
    </div>
  );
}
