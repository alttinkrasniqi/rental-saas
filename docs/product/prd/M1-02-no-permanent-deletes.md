# M1-02 No permanent deletes of money history

Status: **Approved — M1 go-ahead 2026-12-04** (founder go-ahead for M1; requirements by the team under delegated authority)
Size: **M** · Backlog: DAT-01, PAY-02 (+ DAT-02, already in M1 step 1) · Owner: PM (Arta)
Decisions this implements (not repeated here): [ADR-0006](../../decisions/adr/ADR-0006-no-hard-delete-financial.md) · [PDR-0008](../../decisions/pdr/PDR-0008-staff-permission-matrix.md) (who may cancel/void/refund) · [PDR-0007](../../decisions/pdr/PDR-0007-online-request-semantics.md) (Declined requests — detail in [M1-03](M1-03-online-requests-and-availability.md))

## Problem & evidence

- "Fshij përgjithmonë" on a car deletes every rental and payment it ever earned; deleting a rental deletes its payments, deposits and condition reports `[verified: code — cars/[id]/page.tsx:38-44; live DB Q14 CASCADE]`. Last year's revenue can silently drop.
- Deleting a rental logs "deleted" even when it failed `[verified: code — known-issues #34]`. Expenses and fines are hard-deleted `[verified: code]`. Decline deletes even an approved, paid request `[verified: code]`.
- Payments don't record who entered them; refunds have no upper limit `[verified: code — rentals/actions.ts:316-349; live DB Q12 no payments.created_by]`.
- Deleting an owner's login deletes their whole business `[verified: live DB Q14 businesses → users CASCADE]`.
- Client delete/restore silently does nothing because `clients.deleted` is missing live `[verified: live DB Q12]` — fixed by DAT-02.
- Owners need history for disputes, the bookkeeper and tax `[assumption — validate with pilots]`.

## Users & context

Owner and manager correcting mistakes or closing out a cancelled booking; agent at the counter cancelling a no-show; all on a phone. Behaviour per role follows PDR-0008.

## Scope / Non-scope

**In scope:** cars → Archive/Restore; rentals → Cancel (no money) / Void (has money) with reason, who, when; expenses and fines → Void with reason; refunds capped and reasoned; every payment shows who recorded it; payment/refund/void/cancel in the activity log; client "Fshi" renamed to "Arkivo" (copy only, uses DAT-02); declined requests kept (M1-03); account-closure safety.
**Not in scope:** a self-service "close my business" flow (ADR-0006 §6 — designed separately); legal data-protection purge; editing payments (never); invoice cancellation numbering rules (INV-01, M2); catalog extras, price rules, discount codes, maintenance blocks and documents (not money history — deleting them stays allowed, rentals keep their own snapshot of extras and code).

## Acceptance criteria

Roles: **O** owner, **M** manager, **A** rental agent (defaults).

**Cars**
1. Given any car, Then there is no permanent delete anywhere in the app, for any role; "Arkivo" replaces it (O, M with `cars`).
2. Given a car with a current or future booking or a live web hold, When O archives it, Then refused: "Kjo veturë ka rezervime aktive ose të ardhshme. Anuloji ose kaloji në një veturë tjetër para se ta arkivosh."
3. Given an archived car, Then it disappears from the fleet list, booking forms, calendar for new bookings and the public site; its past rentals, payments and revenue stay in reports; a filter "Të arkivuara" shows it with "Rikthe".

**Rentals**
4. Given a rental with **no money** (net paid = 0) that hasn't been handed over, When A/M/O presses "Anulo", Then a dialog requires a reason (list + "Tjetër" with text); on confirm the rental becomes "E anuluar" with reason, who and when; the dates free up; an activity-log row is written.
5. Given a rental with money on it, When A (no `rentals.void`) opens it, Then "Anulo" is not offered; a crafted request is refused.
6. Given a rental with money on it, When M/O presses "Anulo", Then the dialog requires a reason **and** a money decision: "Kthe paratë" (refund, needs `payments.refund`, amount ≤ net paid) or "Mbaj paratë" (e.g. cancellation fee, reason required). Both steps succeed together or neither does.
7. Given a rental already handed over and not returned, When anyone tries to cancel, Then only users with `rentals.void` may, reason required (handover happened; it's a correction, not a no-show).
8. Given a completed (returned) rental, Then it cannot be cancelled; mistakes are corrected with a refund/correction entry.
9. Given a cancelled rental, Then it stays visible in the rental list under a "Të anuluara" filter, on the client and car history, and on its invoice (marked "E anuluar"; the number is never reused); revenue counts only money kept.
10. Given any role, Then "Fshij këtë rezervim" no longer exists; a crafted delete is refused (by the app now, by the database after SEC-01).

**Payments and refunds (PAY-02)**
11. Given any payment, refund or correction recorded after release, Then the payment line shows "Regjistroi: {name}" and the time; lines from before release show "—" (unknown, not guessed).
12. Given a member is later removed from the team, Then their name still shows on what they recorded.
13. Given net paid on a rental is €100, When anyone records a refund or correction of €101, Then refused: "Mund të kthesh deri në €100 — aq sa është paguar për këtë rentë." €100 is allowed. (M1 is a server check; the guarantee that two refunds pressed at the same second can't together exceed the cap comes with PAY-01 in M2 — QA notes it as a known limit.)
14. Given a refund or correction, Then a reason is required (the field is no longer optional).
15. Given any payment, refund or correction, Then an activity-log row records who, amount, kind, rental.
16. Given any role, Then no payment can be edited or deleted.
17. Given a deposit, When returning or keeping it, Then the total returned + kept can't exceed what was taken (`payments.refund`).

**Expenses and fines**
18. Given an expense or fine, When O/M (with `finance.write`) presses "Anulo", Then a reason is required; it shows struck through with "E anuluar", reason, who, when; it is excluded from totals and reports; there is no delete.
19. Given a voided expense entered by mistake, Then the fix is to add a new correct one (no "restore" in M1).

**Clients (DAT-02 + copy)**
20. Given a client, When O/M archives them ("Arkivo klientin"), Then they move to "Të arkivuar", vanish from new-booking search, keep all history, and can be restored. A failed save shows an error, never a false "U arkivua".

**Account closure**
21. Given no self-service closure exists, Then the owner's Settings shows an information card (owner only): "Mbyllja e llogarisë: shkarko së pari të gjitha të dhënat (Eksporto), pastaj na shkruaj." Nobody can delete a business or an owner login from inside the app.
22. Given the support runbook, Then closing an account is only done after the owner has confirmed they have the export, and is logged. Deleting an owner's login must no longer delete the business (database change in the Tech Lead's plan).

### Copy keys (English key → Albanian; Designer finalises dialogs)

| Key (EN) | SQ |
|---|---|
| Archive this car | Arkivo këtë veturë |
| Archive this car? It disappears from the fleet and booking forms. Its rentals and payments stay in your reports. You can restore it anytime. | Ta arkivosh këtë veturë? Hiqet nga flota dhe nga formularët e rezervimit. Rentat dhe pagesat e saj mbeten në raporte. Mund ta rikthesh kurdo. |
| Archived | Të arkivuara |
| Restore | Rikthe |
| Cancel booking | Anulo rezervimin |
| Why is it being cancelled? | Pse po anulohet? |
| Client cancelled / Client didn't show up / Entered by mistake / Car not available / Other | Klienti anuloi / Klienti nuk erdhi / Gabim në regjistrim / Vetura nuk është në dispozicion / Tjetër |
| This booking has {amount} paid. What happens to the money? | Për këtë rezervim janë paguar {amount}. Çka bëhet me paratë? |
| Give the money back | Kthe paratë |
| Keep the money (e.g. cancellation fee) | Mbaj paratë (p.sh. tarifë anulimi) |
| The booking stays in history as cancelled. Nothing is deleted. | Rezervimi mbetet në histori si i anuluar. Asgjë nuk fshihet. |
| Recorded by {name} | Regjistroi: {name} |
| You can give back up to {amount} — what has been paid for this rental. | Mund të kthesh deri në {amount} — aq sa është paguar për këtë rentë. |
| Reason (required) | Arsyeja (e detyrueshme) |
| Void this expense? It stays in the list as cancelled and no longer counts in totals. | Ta anulosh këtë shpenzim? Mbetet në listë si i anuluar dhe nuk llogaritet më në totale. |
| Void this fine? It stays in the list as cancelled. | Ta anulosh këtë gjobë? Mbetet në listë si e anuluar. |
| Archive client | Arkivo klientin |

## Success measure

- Zero permanent deletes of rentals, payments, deposits, expenses or fines after release (database rule after SEC-01; QA test: delete refused for every role, owner included).
- 100 % of payments recorded after release show who recorded them.
- No refund exceeds net paid (QA test + reconciliation query in M2).

## Design (Product Designer)

**Mockup required before implementation:** the cancel/void dialog (no-money and with-money variants, phone layout), refund form with the cap and required reason, payment line with "Regjistroi", archive car dialog and "Të arkivuara" filter, voided expense/fine row style, account-closure info card. Link: [`docs/design/mockups/M1-02-no-permanent-deletes.html`](../../design/mockups/M1-02-no-permanent-deletes.html) (delivered 2026-12-05, Elira).

**Design decisions** (full table in the mockup):

| # | Decision | Reason |
|---|---|---|
| D1 | Dialog dismiss buttons say "Jo, kthehu", never "Anulo" | "Anulo" now means cancel a booking / void a record; reusing it to close a dialog invites the wrong tap |
| D2 | Cancel reasons = the PRD list; "Tjetër" opens a required text field; after handover "Klienti nuk erdhi" is not offered | One tap covers common cases; a no-show is impossible after handover |
| D3 | Cancel + money decision = one sheet, one confirm button that states the outcome ("Anulo dhe kthe €80") | Makes the all-or-nothing step visible; no half-done state |
| D4 | "Kthe paratë" has an editable amount (max net paid); the remainder is shown as kept; "Mbaj paratë" keeps all | Partial refund + cancellation fee is the common case; live summary removes the maths |
| D5 | One reason covers both cancellation and money decision | Asking twice costs time and adds nothing |
| D6 | Held deposit is not part of the cancel step; the sheet reminds to return it separately | Separate ledger and permission; keeps the atomic step small and testable |
| D7 | Without `rentals.void`, a paid rental shows no "Anulo" but the line "Ka pagesa — anulimin e bën pronari ose menaxheri." | Silent hiding reads as a bug; AC5 still holds (nothing offered) |
| D8 | Voided expense/fine row: same position, strike-through amount, neutral "E anuluar" badge with ✕, reason · who · when line; no opacity fade | Not colour-only; keeps AA contrast |
| D9 | Totals exclude voided rows and say "1 e anuluar nuk llogaritet" | Owners adding by hand must understand the difference |
| D10 | Archive filter = segmented "Në flotë (n) · Të arkivuara (n)"; second tab only when n > 0 | Two states fit a segmented control; no noise for new businesses |
| D11 | "Rikthe" directly on the archived row, no confirm; toast with "Arkivo prapë" | Restoring is harmless and reversible |
| D12 | Archive is a quiet secondary action (not red); blockers (current/future bookings, live holds) listed in the sheet before any confirm | Reversible actions shouldn't look dangerous; avoids a failed tap |
| D13 | Refund: cap shown as helper before typing and reused as the error; reason chips prefill the required reason | Prevents the error instead of only reporting it; reason costs seconds |
| D14 | Payment line "Regjistroi: {emri}"; old lines "Regjistroi: —" | AC11: unknown shown as unknown |
| D15 | Account closure = owner-only info card with "Shkarko të dhënat"; no destructive button | ADR-0006; export first |

**Notes for Frontend:** the "Cancelled"/"Unavailable" badges use `bg-slate-200` today; implement as `bg-muted text-muted-foreground` + ring so dark mode works. The Bottom-sheet/Dialog primitive is still missing from `src/components/ui/` (design system §4) — needed by all three M1 mockups.

## Technical plan (Technical Lead)

To be written in `docs/engineering/plans/` (DAT-01 app part now; database part — no-delete rules, `restrict` links, businesses ↔ owner login — after the baseline and with/after SEC-01, per ADR-0006). Must cover the atomic cancel + refund step and historical payments without `created_by`.

## Team decisions & reasoning

| Decision (PM, this PRD) | Why |
|---|---|
| Archive only for cars — no "delete if never used" exception | One rule is easier to trust and test; a car added by mistake is simply archived |
| Can't archive a car with current/future bookings | Otherwise customers hold bookings on a car that vanished from the calendar |
| Cancel reason required for everyone, chosen from a short list | PDR-0008 trade-off 7 (quiet freeing of cars); a list is fast on a phone and makes the owner's daily view readable |
| Refund/correction reason now required | Refunds are the easiest way to skim (PDR-0008); a reason costs seconds |
| Cancelling after handover needs `rentals.void` | The car physically went out; that's a correction, not a no-show |
| "Mbaj paratë" option when voiding | Cancellation fees are normal in rental `[assumption]`; without it the only path is a fake refund |
| Voided expenses/fines can't be restored in M1 | Re-entering is simpler than an un-void state |
| Client "Fshi" renamed "Arkivo" | It already keeps history; "delete" in the UI contradicts "nothing is deleted" |
| No self-service closure in M1; info card + export-first runbook | ADR-0006 defers it; 4 businesses don't justify building it now |

## For the founder

Nothing new to decide. One **practical note**: until the database change ships, never delete an owner's login in the Supabase dashboard — it would delete their whole business. If anyone asks to close their account, ask them to download Export first and tell us.
