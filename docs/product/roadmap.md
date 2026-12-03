# Product roadmap

> The previous living roadmap (`claude/ROADMAP.md`, Albanian, with item codes like `2.H.2`,
> `2.V.18`) is **not in the repository**. Item codes that still appear in code comments
> (e.g. `2.H.1` no-overlap guard, `2.H.6` extras, `2.V.12` fines, `2.V.14` expenses, `2.V.17`
> vehicle documents, `2.V.23` revenue goal, `2.9` staff) refer to that document. New work uses the
> IDs in [`docs/backlog.md`](../backlog.md). If the founder recovers the original, archive it in
> `docs/archive/` and map its open items into the backlog.

## Stages (founder-approved direction)

### Stage 1 — Reliable car rental operating platform (now)

**1a. Foundations (current focus — milestone M1, then M2)**
Security and tenant isolation enforced in the database, server-side authorization, no destruction
of financial history, reproducible schema, one pricing engine, correct online bookings, correct
time zones, a trustworthy payment ledger, automated tests and CI.

**1b. Commercial readiness**
Subscription status and lifecycle (manual first, provider later), pilot onboarding, usage
measurement, export guarantees.

**1c. Operational depth (only after pilot validation)**
Candidates, each `[assumption — validate with pilots]`: client "do not rent" flag, licence/ID
expiry checks, daily cash close, damage/accident claims with costs, service history log,
fuel/km charges into the return settlement, editable contract terms, mobile calendar agenda view.

**1d. Polish**
Design-token consistency, accessibility, translation completeness, report exports.

### Stage 2 — GjejRent marketplace (later)

A customer-facing marketplace with car-first search across participating fleets, using the same
Supabase. **Preconditions:** Stage 1a complete; availability, pricing and reservations exposed as
server-side services with tenant-safe public read models; consent and data-sharing rules decided
(PDR); a decision on shared customer identity.

### Stage 3 — Mobile apps & ecosystem (later)

React Native apps for owners and renters on the same services. **Precondition:** stable server
APIs for the Stage 2 domains; authentication model for mobile.

## Milestones

| ID | Name | Goal | Status |
|---|---|---|---|
| M0 | AI organization & knowledge base | Team, docs, audit review, backlog | Done 2026-12-03 (this setup) |
| M1 | Trustworthy core | Staff/public can use the system without risk to data, money records or bookings | **Proposed — awaiting founder approval** (see backlog.md) |
| M2 | Correct money & time | Business timezone, payment ledger integrity, server-side pricing everywhere, broader tests | Proposed |
| M3 | Ready to charge | Manual subscription lifecycle, pilot onboarding kit, usage metrics | Proposed |
| M4 | Phone-first operations | Mobile calendar/agenda, handover/return polish, a11y and token pass | Proposed |

Deferred (💳 or Stage 2/3): online card payments (bring-your-own gateway), SMS, WhatsApp Business
API, AI in Post Studio, GjejRent, mobile apps, custom domains, multi-branch, agents/partners.

_Owner: Product Manager · Founder approves milestones · Last reviewed: 2026-12-03_
