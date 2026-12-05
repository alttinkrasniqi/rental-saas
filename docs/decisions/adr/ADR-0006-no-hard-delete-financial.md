# ADR-0006: No hard deletes of financial history

- **Status:** Accepted by the team (2026-12-04, Technical Lead under delegated authority) — takes effect when the founder gives the M1 go-ahead
- **History:** Proposed 2026-12-03 · revised 2026-12-04 per [decision pack §3](../founder-decisions-m1.md) (D16)
- **Evidence class:** Confirmed by code inspection (app); foreign-key cascade behaviour needs live DB verification (Q14)

## In plain words
Today, deleting an old car deletes every rental and payment it ever earned, so last year's revenue
silently drops; a mistaken *Decline* can erase an approved, paid booking. From now on, **nobody — not
even the owner — permanently deletes financial history.** "Delete" becomes "Archive" for cars and
"Cancel/Void" for rentals, expenses and fines, always with who, when and why; money mistakes are
corrected with a new adjustment entry, never by editing or removing a payment. History stays visible
in reports, as accounting requires.

## Context
Deleting a car deletes its rentals and payments (`cars/[id]/page.tsx:38-44`); deleting a rental
cascades its payments (`schema.sql:111`) and logs "deleted" even when the delete failed
(`rentals/[id]/page.tsx:38-40`, known-issues #34); declining an online request hard-deletes the rental
without checking `approved = false` and leaves the car status unchanged (`requests/actions.ts:74-92`).
Expenses (`expenses/actions.ts:57`) and fines (`fines/actions.ts:96`) are hard-deleted.

## Decision
1. **Protected tables:** `rentals`, `payments`, `deposit_transactions`, `expenses`, `fines` (and
   invoices, which today live on `rentals`). Payments are never edited or deleted.
2. **Database rule:** no DELETE policy for any logged-in user on these tables (RLS), and their foreign
   keys become `on delete restrict` instead of `cascade`. Only a documented, owner-initiated purge
   process may remove rows (point 6).
3. **Cancelling:** reuse status `CANCELLED` with `cancel_reason`, `cancelled_by`, `cancelled_at`
   (no new parallel "voided" status). A rental with payments can only be cancelled together with a
   refund decision, under `rentals.void` / `payments.refund` (PDR-0008).
4. **Online requests** get their own outcome per PDR-0007: *Requested → Approved / Declined /
   Expired*; Decline sets `declined` with an optional reason and actor, frees the car, and never
   deletes. An approved or paid booking cannot be declined from Requests — it goes through normal
   cancellation.
5. Cars are archived (`archived`), never deleted while they have rentals. Expenses and fines are voided
   with reason/actor/time.
6. **Deleting a whole business/account, or a legal data-protection purge,** is an explicit, logged
   owner action that offers a full export first; it is designed separately and is not part of M1.

## Sequencing
The app part (replace delete buttons and actions, confirm dialogs) needs no migration and can start
immediately. The database part (no-delete policies, `restrict` foreign keys) follows the ADR-0001
baseline and lands with or after SEC-01.

## Consequences
Matches how accounting works; reports may need a "include cancelled" filter. Medium size (wording,
confirm dialogs, database rules). Open-ended rentals are covered in ADR-0005.
