# ADR-0004: Server-authoritative pricing

- **Status:** Proposed (2026-12-03, Technical Lead) — awaiting founder approval
- **Evidence class:** Confirmed by code inspection

## Context
`bestPrice()` runs only in the browser form; `createRental` trusts submitted totals; public booking uses days × daily price (no tiers, rules, extras); extend/return use days × daily rate.

## Decision
One server-side `quote(vehicle, pickup, return, extras, promo, businessTz)` built on the pure `src/lib` modules, used by every write path (back office create/extend/return, public booking, later GjejRent). Store a **price snapshot** (components) on the rental. A manual price override is an explicit, permission-gated field recorded in `audit_log`.

## Founder decisions
Does the public site apply seasonal rules and tiers (recommended: yes)? Who may override prices?
