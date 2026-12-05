// SEC-02 (plan §4.2 D-7): loads the data for the ONE tenant rule in authz.ts
// `resolveTenant`. Used by getBusiness()/requireBusiness() (business.ts),
// authorize() (authorize.ts) and logAudit() (audit.ts); the middleware moves
// onto it in phase F. No `limit(1)`, no "first row wins".
//
// Takes the caller's Supabase client (normally the RLS client from
// createClient()). Never caches: every call reads the current membership
// (ADR-0003 §3, PRD AC7).
import { resolveTenant, type Tenant } from "./authz";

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
