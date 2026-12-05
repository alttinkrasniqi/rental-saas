import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadTenant, type TenantQueryClient } from "@/lib/tenant";

export type AuditInput = {
  action: string;              // e.g. "login", "password_changed", "rental_deleted"
  entity?: string;             // e.g. "rental", "car", "client"
  entityId?: string;
  metadata?: Record<string, unknown>;
  userId?: string;             // pass to skip the user lookup
  businessId?: string | null;  // pass to skip the business lookup
  // SEC-02: pass the authorize() context — the preferred way. Its userId /
  // businessId win over the lookups below.
  ctx?: { userId: string; businessId: string | null };
};

// Records a sensitive action. Writes with the service role so it always lands,
// regardless of RLS. Never throws — auditing must not break the real action.
export async function logAudit(input: AuditInput): Promise<void> {
  try {
    let userId = input.ctx?.userId ?? input.userId;
    let businessId = input.ctx ? input.ctx.businessId : input.businessId;

    if (userId === undefined || businessId === undefined) {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (userId === undefined) userId = user?.id;
      if (businessId === undefined) {
        // SEC-02 (plan F-5): the same tenant rule as authorize(), so agents' and
        // managers' actions are logged with their business (the old lookup used
        // owner_id only). Only for the session user — never guess for another id.
        businessId = null;
        if (user && user.id === userId) {
          const tenant = await loadTenant(supabase as unknown as TenantQueryClient, user.id);
          if (tenant.kind === "one") businessId = tenant.businessId;
        }
      }
    }

    const ip = ((await headers()).get("x-forwarded-for") || "").split(",")[0].trim() || null;

    const admin = createAdminClient();
    await admin.from("audit_log").insert({
      user_id: userId ?? null,
      business_id: businessId ?? null,
      action: input.action,
      entity: input.entity ?? null,
      entity_id: input.entityId ?? null,
      metadata: input.metadata ?? null,
      ip,
    });
  } catch {
    // swallow — auditing is best-effort
  }
}
