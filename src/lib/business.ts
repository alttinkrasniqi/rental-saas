import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Business, Role } from "./types";
import { parseRoleDefaults, type Permission, type RoleDefaultsMap } from "./permissions";
import { decide, type Capability, type Tenant } from "./authz";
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

export type AppContextStatus = "signed_out" | "none" | "ambiguous" | "error" | "ok";

export type AppContext = {
  status: AppContextStatus;
  business: Business | null;
  role: Role | null;
  permissions: unknown;
};

// One read of "who am I in which business" for the back office:
//   signed_out · none (→ onboarding) · ambiguous (linked to 2+ businesses, PRD AC8)
//   · error (membership data unreadable or the business row is missing/hidden)
//   · ok (business + role + per-person overrides).
// Role and membership are only reported together with their business (QA SEC-02-A D-2).
export async function getAppContext(): Promise<AppContext> {
  const empty = { business: null, role: null, permissions: null };
  const { supabase, userId, tenant } = await currentTenant();
  if (!userId) return { status: "signed_out", ...empty };
  if (tenant.kind === "none") return { status: "none", ...empty };
  if (tenant.kind === "ambiguous") return { status: "ambiguous", ...empty };
  if (tenant.kind !== "one") return { status: "error", ...empty };
  const { data, error } = await supabase.from("businesses").select("*").eq("id", tenant.businessId).maybeSingle();
  if (error || !data) return { status: "error", ...empty };
  return { status: "ok", business: data as Business, role: tenant.role as Role, permissions: tenant.overrides ?? null };
}

// Resolves the business the current user belongs to (owner or member).
// Null when signed out, without a business, linked to more than one business
// (AMBIGUOUS — 0 such accounts live, PRD AC8) or when the lookup fails.
export async function getBusiness(): Promise<Business | null> {
  return (await getAppContext()).business;
}

export async function requireBusiness(): Promise<Business> {
  const business = await getBusiness();
  if (!business) throw new Error("NO_BUSINESS");
  return business;
}

// The current user's role in their business ('owner' via the owner_id fallback
// when they own the business but have no membership row yet). Null whenever
// getBusiness() is null (QA D-2).
export async function getCurrentRole(): Promise<Role | null> {
  return (await getAppContext()).role;
}

// Throw unless the current user's role is one of the allowed roles.
export async function requireRole(roles: Role[]): Promise<void> {
  const role = await getCurrentRole();
  if (!role || !roles.includes(role)) throw new Error("FORBIDDEN");
}


// The current user's membership (role + per-member permission overrides).
export async function getCurrentMembership(): Promise<{ role: Role; permissions: any } | null> {
  const c = await getAppContext();
  return c.status === "ok" && c.role ? { role: c.role, permissions: c.permissions ?? null } : null;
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

// SEC-02 E2: may the current user do `cap`? For SHOWING a control only (e.g.
// the price field editable or read-only) — the Server Action still decides.
// Same decision table as authorize(), but a "no" is not logged as a refusal.
// Fails closed (false) on any error.
export async function currentUserCan(cap: Capability): Promise<boolean> {
  try {
    const { supabase, userId, tenant } = await currentTenant();
    if (!userId || tenant.kind !== "one") return false;
    let roleDefaults: unknown = null;
    if (tenant.role !== "owner") {
      const rd = await supabase.from("role_permissions").select("role, permissions").eq("business_id", tenant.businessId);
      if (rd.error) return false;
      roleDefaults = rd.data ?? [];
    }
    return decide(tenant, cap, roleDefaults).ok;
  } catch {
    return false;
  }
}
