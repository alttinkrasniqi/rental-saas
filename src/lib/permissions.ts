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

// ---------------------------------------------------------------------------
// PDR-0008 (M1): sections the server checks, and the six special switches.
// The server-side decision lives in src/lib/authz.ts; these are its built-in
// defaults (SEC-01 moves them into the database and adds a test that both
// agree — ADR-0003 §2). `calendar` is NOT a server section: Calendar = Rentals
// (PRD AC32). It stays in PERMISSIONS above only for today's nav/Team screen.
export const SECTIONS = [
  "rentals", "clients", "cars", "marketing", "finance", "website", "settings",
] as const;
export type Section = (typeof SECTIONS)[number];

export const SWITCHES = [
  "payments.record", "payments.refund", "pricing.override",
  "rentals.void", "requests.decide", "finance.write",
] as const;
export type Switch = (typeof SWITCHES)[number];

// A switch is only effective when its parent section is also allowed.
export const SWITCH_PARENT: Record<Switch, Section> = {
  "payments.record": "rentals",
  "payments.refund": "rentals",
  "pricing.override": "rentals",
  "rentals.void": "rentals",
  "requests.decide": "rentals",
  "finance.write": "finance",
};

// English labels (PRD M1-01 copy keys; translated via t()).
export const SWITCH_LABELS: Record<Switch, string> = {
  "payments.record": "Record payments and take deposits",
  "payments.refund": "Refunds and returning deposits",
  "pricing.override": "Change the price or give a discount",
  "rentals.void": "Cancel bookings that already have payments",
  "requests.decide": "Approve or decline online requests",
  "finance.write": "Add and edit expenses, fines and invoices",
};

// Built-in section defaults for the server check (PDR-0008 matrix). Same as
// ROLE_DEFAULTS minus `calendar`, so nobody's access changes.
export const ROLE_SECTION_DEFAULTS: Record<Role, readonly Section[]> = {
  owner: SECTIONS,
  manager: ["rentals", "clients", "cars", "marketing", "finance", "website", "settings"],
  staff: ["rentals", "clients"],
};

// Built-in switch defaults (PDR-0008 "The six special switches").
export const ROLE_SWITCH_DEFAULTS: Record<Role, readonly Switch[]> = {
  owner: SWITCHES,
  manager: SWITCHES,
  staff: ["payments.record", "requests.decide"],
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

// The permission a back-office path needs ("owner" = owner-only, "manager" =
// owner or manager by role — never grantable per person, null = always).
export function requiredPermissionForPath(path: string): Permission | "owner" | "manager" | null {
  if (path.startsWith("/team")) return "owner";
  // SEC-06 (known issue #30, PDR-0008): the activity log shows who did what,
  // incl. refused attempts and price overrides → owner + manager only.
  // Exact-segment match so look-alike paths are not caught.
  if (path === "/activity" || path.startsWith("/activity/")) return "manager";
  if (path.startsWith("/reports") || path.startsWith("/invoices") || path.startsWith("/expenses") || path.startsWith("/fines")) return "finance";
  if (path.startsWith("/cars")) return "cars";
  if (path.startsWith("/marketing") || path.startsWith("/reviews") || path.startsWith("/studio") || path.startsWith("/pricing") || path.startsWith("/loyalty")) return "marketing";
  if (path.startsWith("/website")) return "website";
  if (path.startsWith("/settings")) return "settings";
  if (path.startsWith("/rentals") || path.startsWith("/requests")) return "rentals";
  if (path.startsWith("/calendar")) return "calendar";
  if (path.startsWith("/clients")) return "clients";
  // Contract and authorization (outside the (app) group) follow Rentals; the
  // invoice follows Finance (same rule as its buttons, AC13 D2); the
  // waitlist follows Clients, like its actions. Exact-segment matches so
  // "/invoices" (finance, above) and look-alike paths are not caught here.
  if (path === "/invoice" || path.startsWith("/invoice/")) return "finance";
  if (path === "/contract" || path.startsWith("/contract/")) return "rentals";
  if (path === "/authorization" || path.startsWith("/authorization/")) return "rentals";
  if (path === "/waitlist" || path.startsWith("/waitlist/")) return "clients";
  return null;
}
