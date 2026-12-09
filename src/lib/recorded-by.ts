// PAY-02 — "Regjistruar nga …" (who recorded a money line).
// payments.created_by / deposit_transactions.created_by are filled by the
// database (default auth.uid(), migration 202612101300). This file only turns
// that id into something to show; it never decides anything about money.
// Pure: no Next/Supabase imports.
//
// Safe before the migration is applied: the column is then simply missing
// (undefined) and every line reads as "unknown".

export type TeamMemberName = {
  user_id: string | null | undefined;
  name: string | null | undefined;
  email: string | null | undefined;
};

export type RecordedBy =
  /** No id: recorded before PAY-02, by the service role, or the login was deleted. */
  | { kind: "unknown" }
  /** A current team member with a saved name. */
  | { kind: "member"; label: string }
  /** A current team member without a saved name (QA-PAY02-2: no e-mail shown). */
  | { kind: "teammate" }
  /** The business owner without a membership row (owner_id fallback). */
  | { kind: "owner" }
  /** Someone who is no longer on the team (membership removed). */
  | { kind: "former" };

function clean(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s ? s : null;
}

/** user_id → display name (null when no name is saved). QA-PAY02-2: e-mails are
 *  never shown on money lines — agents can't open /team either. */
export function memberNameLookup(rows: readonly TeamMemberName[] | null | undefined): Map<string, string | null> {
  const map = new Map<string, string | null>();
  for (const r of rows ?? []) {
    const id = clean(r?.user_id);
    if (!id || map.get(id)) continue; // first non-empty label wins
    map.set(id, clean(r.name));
  }
  return map;
}

export function recordedBy(
  createdBy: unknown,
  members: ReadonlyMap<string, string | null>,
  ownerId?: string | null
): RecordedBy {
  const id = clean(createdBy);
  if (!id) return { kind: "unknown" };
  const label = members.get(id);
  if (label) return { kind: "member", label };
  if (ownerId && id === ownerId) return { kind: "owner" };
  if (members.has(id)) return { kind: "teammate" }; // on the team, no name saved
  return { kind: "former" };
}
