# PDR-0008: Staff permission matrix — who can do what

- **Status:** Accepted by the team (2026-12-04, Product Manager under delegated authority) — takes
  effect when the founder gives the M1 go-ahead
- **Author:** Product Manager (Arta)
- **Source:** [founder decision pack](../founder-decisions-m1.md) §1 and §6 (D1–D8), reviewed by the
  Technical Lead, Backend Engineer and QA Engineer
- **Related:** ADR-0003 (enforcement), ADR-0005 (M1 slice), ADR-0006 (no permanent deletes),
  ADR-0004 (server pricing), PDR-0007 (online requests)

## In plain words

A business has three roles: **Owner, Manager and Rental agent** (today's "Staff", renamed in the
screens only). The owner can turn whole areas on or off per person, plus **six special switches** for
the risky actions (taking money, refunds, changing prices, voiding paid bookings, deciding online
requests, editing finance). A few things are **owner-only forever** and can never be given away:
the team, the full data export, bank/legal/currency/timezone settings and the subscription. And
**nobody, not even the owner, can permanently delete money history** — mistakes are corrected with a
new entry, so the record always adds up.

**Important:** today the role screens only *hide pages*; the app and the database do not yet check
roles (audit P0-1, verified in code). Until SEC-01/SEC-02 ship, the Team screen must not be presented
to owners as protection.

## Problem & evidence

- Roles and eight on/off sections exist, but Save/Record/Delete actions only check "is this user in
  the business", and a blanket database rule (`members_access`) lets every member change every
  business table `[verified: code — src/lib/business.ts, supabase/migrations/staff_memberships.sql;
  production needs live check Q3/Q4]`. A staff login can record or refund money, delete rentals or
  export every client plus the IBAN by calling the app directly.
- Payments don't record who entered them; refunds have no upper limit; the dashboard shows revenue
  to every member `[verified: code — decision pack §1.1]`.
- Owners are often not at the counter, so agents must take cash `[assumption — validate with pilots]`.

## Access levels

None (doesn't see it) · View · Create (add, can't change later) · Edit (change, can't cancel or
reverse money) · Approve (decisions that commit the business: approve, cancel, refund) · Full.

**Rule for every role, including the owner (ADR-0006):** rentals, payments, deposits, expenses, fines
and invoices are never permanently deleted — they are cancelled, voided or archived with who/when/why
and stay in history. Payments are never edited; mistakes are corrected with an adjustment entry.

## Decision — default matrix (M1)

*Enforced by:* **section** = existing on/off area switch · **switch** = one of the six special
switches · **fixed** = set by the role, not configurable.

| Area | Owner | Manager | Rental agent | Enforced by |
|---|---|---|---|---|
| **Cars** — view list, status, documents | Full | Full | View | fixed (everyone with Rentals sees cars) |
| Cars — add, edit, prices, maintenance status | Full | Edit | None | section `cars` |
| Cars — maintenance blocks on the calendar | Full | Edit | View | section `cars` (D8) |
| Cars — archive (never delete) | Full | Approve | None | section `cars` |
| **Rentals** — create, edit, handover, return, condition photos, extend; includes the calendar | Full | Full | Edit | section `rentals` |
| Approve / decline **online requests** | Full | Approve | Approve | switch `requests.decide` (D4) |
| Cancel a booking with **no money taken** | Full | Approve | Approve | section `rentals` |
| Cancel / void a booking **with payments** | Full | Approve | None | switch `rentals.void` (D3b) |
| **Clients** — create (needed to book) | Full | Full | Create | fixed (comes with `rentals`) |
| Clients — edit name, phone, notes | Full | Edit | Edit | section `clients` |
| Client ID / licence documents | Full | Edit | Create + View (needed at handover) | fixed |
| Client documents — remove; client archive | Full | Approve | None | fixed |
| **Record a payment** at handover/return | Full | Create | Create | switch `payments.record` (D2a) |
| Edit or delete a recorded payment | **Nobody** | Nobody | Nobody | fixed |
| **Refund / adjustment** (capped at what was paid) | Full | Approve | None | switch `payments.refund` (D3a) |
| Deposits — take | Full | Approve | Create | switch `payments.record` |
| Deposits — return / keep for damage | Full | Approve | None | switch `payments.refund` |
| **Manual price / discount override** (reason required) | Full | Edit | None by default | switch `pricing.override` (D2b) |
| Apply an existing promo code / catalog extras | Full | Edit | Create | section `rentals` |
| **Revenue, reports, dashboard money cards** | Full | View | None (only "what I collected today" — NEW WORK) | section `finance` |
| **Expenses, traffic fines** | Full | Edit | None | section `finance` + switch `finance.write` |
| **Invoices** (proforma) | Full | Create | None | section `finance` + switch `finance.write` |
| Prices, price rules, promo codes, loyalty, marketing | Full | Edit | None | section `marketing` |
| **Public website** builder & settings | Full | Edit | None | section `website` |
| Business settings — operational (extras catalog, review link) | Full | Edit | None | section `marketing` (moved from settings) |
| **Business identity** — IBAN, fiscal/VAT no., currency, timezone, deposit policy | **Owner only** | None | None | fixed, owner-only (D3c) |
| **Team & permissions** | **Owner only** | None | None | fixed, owner-only (D3f) |
| **Full data export** | **Owner only** | None | None | fixed, owner-only (D3d) |
| Subscription, billing, closing/transferring the business | **Owner only** | None | None | fixed, owner-only |
| Activity log | View | View | None | fixed (D3e) |
| Own profile, password, 2-step login, trusted devices | Everyone, for themselves | ← | ← | fixed (moved to Profile) |

"Finance off" hides reports, the payments ledger, expenses and fines — **not the price and balance
of the rental the agent is handling**, which they need at handover (database guards work per record,
not per column). The Team screen must say this honestly.

### The six special switches

| Switch | What it allows | Default on for |
|---|---|---|
| `payments.record` | Record a payment or take a deposit (never edit/delete) | Owner, Manager, Rental agent |
| `payments.refund` | Refund/adjustment (capped at net paid); return or keep a deposit | Owner, Manager |
| `pricing.override` | Type a price or discount different from the calculated price, with a reason | Owner, Manager |
| `rentals.void` | Cancel a booking that already has money on it (then a refund/keep decision) | Owner, Manager |
| `requests.decide` | Approve or decline online requests | Owner, Manager, Rental agent |
| `finance.write` | Add/edit expenses, fines, invoices | Owner, Manager |

Sections stay as today (rentals, clients, cars, marketing, finance, website, settings), with
**Calendar merged into Rentals** (same data; cannot be separated in the database).

### Owner-only — never grantable (D6)

| # | Permission | Why |
|---|---|---|
| 1 | Team & permissions | Otherwise a manager can give themselves more rights. |
| 2 | Full data export | One click copies every customer's phone, ID data and the IBAN. |
| 3 | IBAN, legal identity, currency, timezone | Changing the IBAN on invoices redirects customer money; currency/timezone change all money and date logic. |
| 4 | Subscription, billing, closing the business | The contract with MenaxhoRentin. |
| 5 | **Nobody, not even the owner:** permanent deletion of financial history; editing/deleting a recorded payment; editing the activity log | Evidence for disputes and tax. |

Also: a business always has at least one owner; the owner cannot remove themselves; every role and
permission change is written to the activity log with before/after (not done today — NEW WORK).

### Per-person overrides (D7)

The owner may switch sections and the six switches on or off for one person (e.g. let agent Drita
refund). Overrides can **never** grant an owner-only item, even via a crafted request.

## The team's answers (D1–D8)

| # | Question | Decision |
|---|---|---|
| D1 | Matrix above as the M1 default | Yes |
| D2a | Agents record payments (never edit them)? | **Yes** |
| D2b | Agents change prices? | **Off by default**; owner can enable per person; a short reason is required for every override and shows to the owner |
| D3a | Managers refund? | **Yes, capped** at what was actually paid |
| D3b | Managers void bookings that have payments? | **Yes**, owner can switch it off |
| D3c | Managers change IBAN, fiscal no., currency, timezone? | **No** |
| D3d | Managers export all data? | **No** |
| D3e | Managers see the activity log? | **Yes, view only** |
| D3f | Managers manage team and permissions? | **No** |
| D4 | Agents approve/decline online requests? | **Yes**, owner can switch it off |
| D5 | Accountant role now? | **No — deferred.** The owner sends a monthly finance export instead (NEW WORK) |
| D6 | Owner-only list and "nobody deletes financial history" | Confirmed |
| D7 | Overrides switch sections and switches, never owner-only items | Confirmed |
| D8 | Who creates maintenance blocks? | **Owner + Manager**; agents view only |

## Trade-offs, briefly

1. **Agents record cash.** Needed because the owner isn't always at the counter `[assumption]`.
   Software can't stop cash that is never entered; it can make entered cash visible: who recorded
   each payment, no edits, cash per person, and a flag for **returned cars with an unpaid balance** —
   that flag is the real control.
2. **Agents see client phones** — needed for calls/WhatsApp. The protection is "no bulk export".
3. **Counter discounts** — off for agents by default, switchable per person, always with a reason.
4. **Agents approve web requests** — the same commitment as a phone booking; low risk because
   approval re-checks availability inside the database (PDR-0007).
5. **Refunds** are the easiest way to skim → owner/manager only, capped at what was paid.
6. **Voiding** — agents only for bookings with no money; anything with money needs a refund decision.
7. **Agents can cancel unpaid bookings** — a quiet way to free a car for a friend. Team addition:
   every cancellation requires a reason and is written to the activity log with who/when, and the
   owner's dashboard lists today's cancellations. (Change from the pack, which did not require a
   reason for no-money cancellations.)

## NEW WORK this decision relies on (does not exist today)

| Item | Why | Backlog |
|---|---|---|
| Payments record **who recorded them**; payment/refund writes an activity-log entry | Every cash control below depends on it | PAY-02 (M1) |
| Refund capped at net paid (checked on the server) | Trade-off 5 | PAY-02 (M1) |
| **Cash collected per person today**; agent's own "what I collected today" | Trade-off 1 | OPS-01 (M2) |
| **Returned car with unpaid balance** flagged on the owner's dashboard | Trade-off 1 — the real control | OPS-01 (M2) |
| **Monthly finance export** (payments, invoices, expenses, fines, deposits) for the bookkeeper | D5 workaround | EXP-01 (M2) |
| Role/permission changes in the activity log | Owner-only rules | SEC-02 (M1) |
| Team screen with the six switches, "Rental agent" naming, honest "finance off" copy | D1, D7 | SEC-09 (M1, mockup first) |

## Constraints the engineers flagged

- Every rule is enforced **twice**: in the database and in every Save action. Actions using the
  service key skip database guards, so their own check is the only lock (list in the decision pack §1.6).
- Handovers today write car and promo-code records; locking Cars to managers would break handovers
  unless those writes move into small dedicated functions first (ADR-0005 M1 slice, VEH-00).
- `pricing.override` is only fully meaningful once the server calculates the price (ADR-0004,
  PRC-01, M2). The M1 interim (how the server treats a typed total from someone without the switch)
  is for the Technical Lead to define in the SEC-02 plan.
- Personal 2-step login and trusted devices move from Settings to Profile, so switching Settings off
  never cuts someone off from their own login security.

## Rationale

Coarse and understandable beats fine-grained: a non-technical owner on a phone can manage seven
sections and six switches; a 50-checkbox grid multiplies tests and mistakes in the riskiest M1 item.
The owner-only list covers the actions that can move money away or take the customer base.

## What would make us revisit

- Two or more pilot owners ask for an accountant login → design the Accountant role (View-only on
  payments, invoices, expenses, fines, reports; None on client documents, website, team, export).
- Pilots show agents routinely need discounts → consider a capped discount (e.g. up to X%) instead of
  an on/off switch.
- Multi-branch businesses (deferred) → per-branch scoping.

## Validation plan

In the first pilots ask: who takes cash at the counter; how the owner checks it today; whether an
outside bookkeeper is used and what they need each month; how often counter discounts happen.
Measure (once MET-01 exists): overrides per week, refunds per week, unpaid-return flags raised.
