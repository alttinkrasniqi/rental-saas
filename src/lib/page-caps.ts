// PRD M1-01 AC13 / design D1 (known issue #72): what the current person may
// do, computed ONCE per request on the server and passed down to the page as
// plain booleans so buttons they can't use are hidden or explained instead of
// ending in a "not allowed" toast.
//
// For SHOWING controls only. Every Server Action still runs authorize() itself
// — hiding a button is never the security check.
import { cache } from "react";
import { authorize } from "./authorize";
import { CAPABILITIES, type Capability } from "./authz";
import type { Role } from "./types";

export type PageCaps = {
  role: Role | null;
  can: Record<Capability, boolean>;
};

/** Pure: turn a `can()` (or nothing, when the check failed) into a boolean map. Fails closed. */
export function capsFrom(role: Role | null, can: ((cap: Capability) => boolean) | null): PageCaps {
  const out = {} as Record<Capability, boolean>;
  for (const c of CAPABILITIES) {
    let ok = false;
    try {
      ok = !!can && can(c) === true;
    } catch {
      ok = false;
    }
    out[c] = ok;
  }
  return { role: can ? role : null, can: out };
}

// `cache` → layout and page share one lookup per request.
export const getPageCaps = cache(async (): Promise<PageCaps> => {
  try {
    const ctx = await authorize("member", { action: "pageCaps" });
    return capsFrom(ctx.role, ctx.can);
  } catch {
    return capsFrom(null, null);
  }
});
