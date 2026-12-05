# ADR-0004: Server-authoritative pricing

- **Status:** Accepted by the team (2026-12-04, Technical Lead under delegated authority) — takes effect when the founder gives the M1 go-ahead
- **History:** Proposed 2026-12-03 · revised 2026-12-04 per [decision pack §3](../founder-decisions-m1.md) (D14)
- **Milestone:** M2 (PRC-01), after ADR-0007. Small M1 interim below.
- **Evidence class:** Confirmed by code inspection

## In plain words
Today the price is calculated in the browser, and the server accepts whatever total it receives; the
public site uses a simpler formula than the back office, and extending or returning a rental drops
weekly tiers and promo discounts. We will have **one price calculator on the server** used by every
booking path, and each rental will remember how its price was made. You will notice that the public
site and the back office always show the same price, and that a manual price change asks for a reason
and is visible to you.

## Context
`bestPrice()` runs only in the browser form (`rental-form.tsx:166`); `createRental` trusts submitted
totals (`rentals/actions.ts:139-147`); public booking uses days × daily price (`s/[slug]/actions.ts:93-94`);
extend (`:484`) and open-ended return (`:427`) recompute days × daily rate + extras, losing tiers and
promo discounts.

## Decision
1. One server-side `quote(vehicle, pickup, return, extras, promo, businessTz)` built on the pure
   `src/lib` modules, used by every write path (back office create/extend/return, public booking,
   approval of online requests, later GjejRent).
2. **It lives in application code (`src/lib`), not in the database**, until Stage 2 needs it from a
   second client; then it may move behind a database/edge function. No duplicate implementation meanwhile.
3. Day counting and season boundaries use the business timezone → **depends on ADR-0007**.
4. Store a **price snapshot** (components) on the rental.
5. **Manual override:** the server ignores any typed total unless the user holds `pricing.override`
   (PDR-0008); an override is a separate field with a required reason, recorded in `audit_log` and
   shown on the owner's dashboard.
6. **The public site applies seasonal rules and tiers** (same calculator).
7. On approval of an online request, the **price the customer was shown is honoured** (it is stored
   on the request); if the recalculated price differs, the approver sees both, and changing it requires
   `pricing.override` and a reason (PDR-0007, D22 team decision).

## M1 interim (no calculator yet)
Only owner/manager (or a holder of `pricing.override`) may submit a manually typed total or daily
rate; for everyone else the server refuses a submission marked as manually edited. Part of SEC-02.
**Accepted gap until PRC-01:** without a server calculator the server cannot prove the form's own
calculated total was not tampered with; this is recorded, not hidden.

## Consequences
One truth and explainable invoices; medium size, touches create/extend/return/public/approve.
