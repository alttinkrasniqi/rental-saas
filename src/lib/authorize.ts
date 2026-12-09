// SEC-02 (ADR-0003 §4, M1-step2-plan §4.2 D-6): the server guard every Server
// Action calls first. Server only (reads the session cookie).
//
//   const ctx = await authorize("payments.record", { action: "recordPayment" });
//   await ctx.assertOwns("rentals", rentalId);   // every id received from the client
//
// - Reads the CURRENT user, membership, business and role defaults on every
//   call: no caching across requests, nothing from login tokens (ADR-0003 §3).
// - Tenant via the one resolver (tenant.ts → authz.ts resolveTenant).
// - Fails closed: any Supabase error, missing row or exception → CHECK_FAILED.
// - On refusal: console.warn without personal data, plus an activity-log row
//   `permission_denied` for FORBIDDEN / OWNER_ONLY so the owner sees attempts.
import { createClient } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";
import { decide, decideAny, isCapability, type AuthzCode, type Capability, type Tenant } from "./authz";
import { loadTenant, type TenantQueryClient } from "./tenant";
import type { Business, Role } from "./types";

export type { AuthzCode, Capability } from "./authz";

export class AuthzError extends Error {
  readonly code: AuthzCode;
  constructor(code: AuthzCode) {
    // message = code, so existing `e.message === "FORBIDDEN"` / "NO_BUSINESS"
    // handlers keep working while actions migrate (phases B–E).
    super(code);
    this.name = "AuthzError";
    this.code = code;
  }
}

const CODES: ReadonlySet<string> = new Set<AuthzCode>([
  "UNAUTHENTICATED", "NO_BUSINESS", "AMBIGUOUS_MEMBERSHIP", "FORBIDDEN", "OWNER_ONLY", "NOT_FOUND", "CHECK_FAILED",
]);

export function isAuthzError(e: unknown): e is AuthzError {
  if (e instanceof AuthzError) return true;
  // Survives a module duplicated across bundles.
  return !!e && typeof e === "object" && (e as any).name === "AuthzError" && CODES.has((e as any).code);
}

// Tables an id from the browser may be checked against (all have business_id).
export const OWNED_TABLES = [
  "vehicles", "clients", "rentals", "payments", "deposit_transactions", "expenses", "traffic_fines",
  "price_rules", "promo_codes", "maintenance_blocks", "rental_conditions", "rental_extras",
  "leads", "reviews",
  // BKG-01b/02: online requests (readable with the Rentals section) and blocked
  // numbers (owner/manager only — RLS hides them from anyone else -> NOT_FOUND).
  "booking_requests", "blocked_phones",
] as const;
export type OwnedTable = (typeof OWNED_TABLES)[number];
const OWNED_SET: ReadonlySet<string> = new Set(OWNED_TABLES);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BusinessCapability = Exclude<Capability, "self">;

export type AuthzContext = {
  userId: string;
  businessId: string;
  business: Business;
  role: Role;
  viaOwnerFallback: boolean;
  /** Conditional checks inside an action (same data as the guard; no new query). */
  can(cap: Capability): boolean;
  /** Throws NOT_FOUND unless `id` is a row of `table` in this business, visible to this user (RLS client). */
  assertOwns(table: OwnedTable, id: unknown): Promise<void>;
};

/** `authorize("self")`: the signed-in user acting on their own account; a business is optional. */
export type SelfContext = {
  userId: string;
  businessId: string | null;
  business: Business | null;
  role: Role | null;
  can(cap: Capability): boolean;
};

type Opts = { action?: string };

type Snapshot = { userId: string | null; tenant: Tenant | null };

async function deny(code: AuthzCode, caps: readonly unknown[], action: string, snap: Snapshot): Promise<never> {
  const role = snap.tenant?.kind === "one" ? snap.tenant.role : null;
  const businessId = snap.tenant?.kind === "one" ? snap.tenant.businessId : null;
  console.warn("[authz]", { action, cap: caps.join("|"), code, role, businessId });
  if ((code === "FORBIDDEN" || code === "OWNER_ONLY") && snap.userId && businessId) {
    // QA D-3: a failing activity-log write must not change the refusal code
    // (FORBIDDEN would otherwise surface as CHECK_FAILED). Still refused either way.
    try {
      await logAudit({
        action: "permission_denied",
        userId: snap.userId,
        businessId,
        metadata: { action, capability: caps.join("|"), code },
      });
    } catch {
      console.warn("[authz]", { action, code, audit: "write_failed" });
    }
  }
  throw new AuthzError(code);
}

export async function authorize(need: "self", opts?: Opts): Promise<SelfContext>;
export async function authorize(need: BusinessCapability | readonly BusinessCapability[], opts?: Opts): Promise<AuthzContext>;
export async function authorize(
  need: Capability | readonly Capability[],
  opts?: Opts,
): Promise<AuthzContext | SelfContext> {
  const caps: readonly Capability[] = Array.isArray(need) ? need : [need as Capability];
  const action = typeof opts?.action === "string" ? opts.action : "unknown";
  const snap: Snapshot = { userId: null, tenant: null };

  try {
    if (caps.length === 0 || !caps.every(isCapability)) {
      // Programming error — refuse, loudly.
      return await deny("FORBIDDEN", caps, action, snap);
    }

    const supabase = await createClient();
    const { data: auth, error: authErr } = await supabase.auth.getUser();
    const user = auth?.user;
    if (authErr || !user?.id) return await deny("UNAUTHENTICATED", caps, action, snap);
    snap.userId = user.id;

    const tenant = await loadTenant(supabase as unknown as TenantQueryClient, user.id);
    snap.tenant = tenant;

    let business: Business | null = null;
    let roleDefaults: unknown = null;
    if (tenant.kind === "one") {
      const b = await supabase.from("businesses").select("*").eq("id", tenant.businessId).maybeSingle();
      if (b.error || !b.data) return await deny("CHECK_FAILED", caps, action, snap);
      business = b.data as Business;
      if (tenant.role !== "owner") {
        const rd = await supabase.from("role_permissions").select("role, permissions").eq("business_id", tenant.businessId);
        if (rd.error) return await deny("CHECK_FAILED", caps, action, snap);
        roleDefaults = rd.data ?? [];
      }
    }

    const d = decideAny(tenant, caps, roleDefaults);
    if (!d.ok) return await deny(d.code, caps, action, snap);

    const can = (cap: Capability) => decide(tenant, cap, roleDefaults).ok;

    if (tenant.kind !== "one" || !business) {
      // Only reachable for "self" with no business (decide allows nothing else).
      return { userId: user.id, businessId: null, business: null, role: null, can };
    }

    const businessId = tenant.businessId;
    const ctx: AuthzContext = {
      userId: user.id,
      businessId,
      business,
      role: tenant.role as Role,
      viaOwnerFallback: tenant.viaOwnerFallback,
      can,
      async assertOwns(table: OwnedTable, id: unknown) {
        try {
          if (!OWNED_SET.has(table)) throw new AuthzError("CHECK_FAILED");
          if (typeof id !== "string" || !UUID_RE.test(id)) throw new AuthzError("NOT_FOUND");
          const r = await supabase.from(table).select("id").eq("id", id).eq("business_id", businessId).maybeSingle();
          if (r.error) throw new AuthzError("CHECK_FAILED");
          if (!r.data) throw new AuthzError("NOT_FOUND");
        } catch (e) {
          const code: AuthzCode = isAuthzError(e) ? e.code : "CHECK_FAILED";
          console.warn("[authz]", { action, check: `owns:${String(table)}`, code, role: tenant.role, businessId });
          throw isAuthzError(e) ? e : new AuthzError("CHECK_FAILED");
        }
      },
    };
    return ctx;
  } catch (e) {
    if (isAuthzError(e)) throw e;
    // Never "allow on error".
    console.warn("[authz]", { action, cap: caps.join("|"), code: "CHECK_FAILED", error: e instanceof Error ? e.name : typeof e });
    throw new AuthzError("CHECK_FAILED");
  }
}
