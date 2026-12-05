import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Business, Role } from "./types";
import { hasPermission, parseRoleDefaults, type Permission, type RoleDefaultsMap } from "./permissions";

// Resolves the currently logged-in Supabase user.
export async function getCurrentUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}

// Resolves the business the current user belongs to. Membership-based (so staff
// and owners both resolve), with an owner_id fallback for safety — e.g. before
// the staff migration is applied. (MVP assumes one business per account.)
export async function getBusiness(): Promise<Business | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: m } = await supabase
    .from("business_memberships")
    .select("business_id")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();

  if (m?.business_id) {
    const { data } = await supabase.from("businesses").select("*").eq("id", m.business_id).maybeSingle();
    if (data) return data as Business;
  }

  // Fallback: direct ownership (pre-migration / safety net).
  const { data } = await supabase.from("businesses").select("*").eq("owner_id", user.id).limit(1).maybeSingle();
  return (data as Business | null) ?? null;
}

export async function requireBusiness(): Promise<Business> {
  const business = await getBusiness();
  if (!business) throw new Error("NO_BUSINESS");
  return business;
}

// The current user's role in their business. Falls back to 'owner' when the user
// owns the business but has no membership row yet (pre-migration).
export async function getCurrentRole(): Promise<Role | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const business = await getBusiness();
  if (!business) return null;

  const { data } = await supabase
    .from("business_memberships")
    .select("role")
    .eq("user_id", user.id)
    .eq("business_id", business.id)
    .maybeSingle();

  if (data?.role) return data.role as Role;
  return business.owner_id === user.id ? "owner" : null;
}

// Throw unless the current user's role is one of the allowed roles.
export async function requireRole(roles: Role[]): Promise<void> {
  const role = await getCurrentRole();
  if (!role || !roles.includes(role)) throw new Error("FORBIDDEN");
}


// The current user's membership (role + per-member permission overrides).
export async function getCurrentMembership(): Promise<{ role: Role; permissions: any } | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const business = await getBusiness();
  if (!business) return null;
  const { data } = await supabase
    .from("business_memberships")
    .select("role, permissions")
    .eq("user_id", user.id)
    .eq("business_id", business.id)
    .maybeSingle();
  if (data?.role) return { role: data.role as Role, permissions: data.permissions ?? null };
  return business.owner_id === user.id ? { role: "owner", permissions: null } : null;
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

// Redirect away if the current user lacks a section permission.
export async function requirePermission(key: Permission): Promise<void> {
  const m = await getCurrentMembership();
  if (!m) redirect("/login");
  if (m.role === "owner") return;
  const business = await getBusiness();
  const rd = business ? await getRoleDefaults(business.id) : null;
  if (!hasPermission(m.role, m.permissions, key, rd)) redirect("/dashboard");
}
