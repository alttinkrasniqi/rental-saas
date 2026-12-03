import type { Role } from "./types";

// Toggleable access areas. Each maps to one or more nav sections / routes.
export const PERMISSIONS = [
  "rentals", "calendar", "clients", "cars", "marketing", "finance", "website", "settings",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

// English labels (translated in the UI via t()).
export const PERMISSION_LABELS: Record<Permission, string> = {
  rentals: "Rentals",
  calendar: "Calendar",
  clients: "Clients",
  cars: "Fleet (Cars)",
  marketing: "Marketing",
  finance: "Finances & reports",
  website: "Website",
  settings: "Settings",
};

// One-line descriptions shown under each access toggle (translated via t()).
export const PERMISSION_DESCRIPTIONS: Record<Permission, string> = {
  rentals: "Create and manage bookings",
  calendar: "View the booking calendar",
  clients: "Manage customer records",
  cars: "Add and edit vehicles",
  marketing: "Pricing, promos, reviews, posts",
  finance: "Revenue, invoices, expenses",
  website: "Edit the public booking site",
  settings: "Business settings",
};

// Built-in default access per role (used when a business hasn't customized it).
export const ROLE_DEFAULTS: Record<Role, Permission[]> = {
  owner: [...PERMISSIONS],
  manager: ["rentals", "calendar", "clients", "cars", "marketing", "finance", "website", "settings"],
  staff: ["rentals", "calendar", "clients"],
};

export type PermMap = Partial<Record<string, boolean>> | null | undefined;

// A business's customized role defaults (owner edits these on the Team page).
// A role that's absent falls back to ROLE_DEFAULTS.
export type RoleDefaultsMap = { manager?: Permission[] | null; staff?: Permission[] | null } | null | undefined;

function asRole(role: string): Role {
  return role === "owner" || role === "manager" || role === "staff" ? (role as Role) : "staff";
}

// The default permission list for a role — custom (per business) if provided, else built-in.
export function defaultsForRole(role: string, rd?: RoleDefaultsMap): Permission[] {
  if (role === "owner") return [...PERMISSIONS];
  const r = asRole(role);
  const custom = rd ? rd[r as "manager" | "staff"] : null;
  if (custom && Array.isArray(custom)) return custom;
  return ROLE_DEFAULTS[r];
}

// Does this member have a given permission? Owner always yes. An explicit
// per-member override wins; otherwise the role's (possibly customized) default applies.
export function hasPermission(role: string, perms: PermMap, key: Permission, rd?: RoleDefaultsMap): boolean {
  if (role === "owner") return true;
  if (perms && typeof perms === "object" && Object.prototype.hasOwnProperty.call(perms, key)) {
    return !!perms[key];
  }
  return defaultsForRole(role, rd).includes(key);
}

export function effectivePermissions(role: string, perms: PermMap, rd?: RoleDefaultsMap): Record<Permission, boolean> {
  const out = {} as Record<Permission, boolean>;
  for (const k of PERMISSIONS) out[k] = hasPermission(role, perms, k, rd);
  return out;
}

// Turn role_permissions rows ({ role, permissions:{key:bool} }) into a RoleDefaultsMap.
export function parseRoleDefaults(rows: { role: string; permissions: any }[] | null | undefined): RoleDefaultsMap {
  const map: { manager?: Permission[]; staff?: Permission[] } = {};
  for (const r of rows ?? []) {
    if ((r.role === "manager" || r.role === "staff") && r.permissions && typeof r.permissions === "object") {
      map[r.role] = PERMISSIONS.filter((k) => !!r.permissions[k]);
    }
  }
  return map;
}

// The permission a back-office path needs ("owner" = owner-only, null = always).
export function requiredPermissionForPath(path: string): Permission | "owner" | null {
  if (path.startsWith("/team")) return "owner";
  if (path.startsWith("/reports") || path.startsWith("/invoices") || path.startsWith("/expenses") || path.startsWith("/fines")) return "finance";
  if (path.startsWith("/cars")) return "cars";
  if (path.startsWith("/marketing") || path.startsWith("/reviews") || path.startsWith("/studio") || path.startsWith("/pricing") || path.startsWith("/loyalty")) return "marketing";
  if (path.startsWith("/website")) return "website";
  if (path.startsWith("/settings")) return "settings";
  if (path.startsWith("/rentals") || path.startsWith("/requests")) return "rentals";
  if (path.startsWith("/calendar")) return "calendar";
  if (path.startsWith("/clients")) return "clients";
  return null;
}
