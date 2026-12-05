import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Business, Role } from "./types";
import { parseRoleDefaults, type Permission, type RoleDefaultsMap } from "./permissions";
import type { Tenant } from "./authz";
import { loadTenant, type TenantQueryClient } from "./tenant";
import { authorize, isAuthzError } from "./authorize";

// Resolves the currently logged-in Supabase user.
export async function getCurrentUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}

// SEC-02 (ADR-0003 §5, plan §4.2 D-7): one tenant rule for the whole app —
// every membership row of the user (no unordered `limit(1)`), `owner_id`
// fallback only when the user has no membership rows, more than one business
// → refused. Implemented in authz.ts `resolveTenant`, loaded by tenant.ts.
async function currentTenant(): Promise<{ supabase: Awaited<ReturnType<typeof createClient>>; userId: string | null; tenant: Tenant }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { supabase, userId: null, tenant: { kind: "none" } };
  const tenant = await loadTenant(supabase as unknown as TenantQueryClient, user.id);
  return { supabase, userId: user.id, tenant };
}

// Resolves the business the current user belongs to (owner or member).
// Null when signed out, without a business, linked to more than one business
// (AMBIGUOUS — 0 such accounts live, PRD AC8) or when the lookup fails.
export async function getBusiness(): Promise<Business | null> {
  const { supabase, tenant } = await currentTenant();
  if (tenant.kind !== "one") return null;
  const { data, error } = await supabase.from("businesses").select("*").eq("id", tenant.businessId).maybeSingle();
  if (error || !data) return null;
  return data as Business;
}

export async function requireBusiness(): Promise<Business> {
  const business = await getBusiness();
  if (!business) throw new Error("NO_BUSINESS");
  return business;
}

// The current user's role in their business ('owner' via the owner_id fallback
// when they own the business but have no membership row yet).
export async function getCurrentRole(): Promise<Role | null> {
  const { tenant } = await currentTenant();
  return tenant.kind === "one" ? (tenant.role as Role) : null;
}

// Throw unless the current user's role is one of the allowed roles.
export async function requireRole(roles: Role[]): Promise<void> {
  const role = await getCurrentRole();
  if (!role || !roles.includes(role)) throw new Error("FORBIDDEN");
}


// The current user's membership (role + per-member permission overrides).
export async function getCurrentMembership(): Promise<{ role: Role; permissions: any } | null> {
  const { tenant } = await currentTenant();
  if (tenant.kind !== "one") return null;
  return { role: tenant.role as Role, permissions: tenant.overrides ?? null };
}

// A business's customized role defaults (empty map => built-in defaults apply).
export async function getRoleDefaults(businessId: string): Promise<RoleDefaultsMap> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("role_permissions")
    .select("role, permissions")
    .eq("business_id", businessId);
  return parseRoleDefaults(data ?? []);
}

// Redirect away if the current user lacks a section permission. Thin wrapper
// over authorize() (fails closed); unused today — actions call authorize().
export async function requirePermission(key: Permission): Promise<void> {
  const cap = key === "calendar" ? "rentals" : key; // Calendar = Rentals (PRD AC32)
  let target: string | null = null;
  try {
    await authorize(cap);
  } catch (e) {
    target = isAuthzError(e) && e.code === "UNAUTHENTICATED" ? "/login" : "/dashboard";
  }
  if (target) redirect(target);
}
