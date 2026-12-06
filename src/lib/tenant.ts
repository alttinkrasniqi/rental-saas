// SEC-02 (plan §4.2 D-7): loads the data for the ONE tenant rule in authz.ts
// `resolveTenant`. Used by getBusiness()/requireBusiness() (business.ts),
// authorize() (authorize.ts), logAudit() (audit.ts) and, since phase F, the
// session proxy (supabase/middleware.ts via `loadPathAccess`). No `limit(1)`, no "first row wins".
//
// Takes the caller's Supabase client (normally the RLS client from
// createClient()). Never caches: every call reads the current membership
// (ADR-0003 §3, PRD AC7).
import { decidePath, capabilityForPath, resolveTenant, type PathAccess, type Tenant } from "./authz";

// Minimal structural type so this module does not depend on the Supabase
// generics (and so tests can pass a stub).
type QueryResult = PromiseLike<{ data: unknown; error: unknown }>;
export type TenantQueryClient = {
  from(table: string): {
    select(cols: string): { eq(col: string, val: string): QueryResult };
  };
};

/**
 * Resolves the tenant of `userId`. Any query error → `{ kind: "invalid" }`
 * (callers treat it as "refuse"), never a guess.
 */
export async function loadTenant(supabase: TenantQueryClient, userId: string): Promise<Tenant> {
  try {
    if (typeof userId !== "string" || userId === "") return { kind: "invalid" };
    const m = await supabase.from("business_memberships").select("business_id, role, permissions").eq("user_id", userId);
    if (m.error || !Array.isArray(m.data)) return { kind: "invalid" };
    if (m.data.length > 0) return resolveTenant(m.data, []);

    const o = await supabase.from("businesses").select("id").eq("owner_id", userId);
    if (o.error || !Array.isArray(o.data)) return { kind: "invalid" };
    const ownedIds = (o.data as { id?: unknown }[]).map((r) => (r && typeof r === "object" ? r.id : undefined));
    return resolveTenant([], ownedIds);
  } catch {
    return { kind: "invalid" };
  }
}

/**
 * SEC-02 phase F: may `userId` open back-office `path`? Same tenant rule and
 * same decision as authorize(). Ungated paths return allow WITHOUT any query.
 *
 * Cost on a gated path: 1 membership query; +1 `businesses` (owner_id) query
 * only for an owner with no membership row; +1 `role_permissions` query for a
 * manager/staff. Any error → refused (CHECK_FAILED → /dashboard).
 */
export async function loadPathAccess(supabase: TenantQueryClient, userId: string, path: string): Promise<PathAccess> {
  try {
    if (capabilityForPath(path) === null) return { allow: true };
    const tenant = await loadTenant(supabase, userId);
    let roleDefaults: unknown = null;
    if (tenant.kind === "one" && tenant.role !== "owner") {
      const rd = await supabase.from("role_permissions").select("role, permissions").eq("business_id", tenant.businessId);
      if (rd.error) return { allow: false, code: "CHECK_FAILED", to: "/dashboard" };
      roleDefaults = rd.data ?? [];
    }
    return decidePath(path, tenant, roleDefaults);
  } catch {
    return { allow: false, code: "CHECK_FAILED", to: "/dashboard" };
  }
}
