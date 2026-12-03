# PDR-0001: Staged ecosystem — foundations first

- **Status:** Accepted (founder direction; restated 2026-12-03)

## Decision
1. **Stage 1 — MenaxhoRentin:** the primary operational management platform for car rental businesses. Must be reliable first.
2. **Stage 2 — GjejRent:** a future customer-facing marketplace connecting renters with rental businesses, reading the same Supabase.
3. **Stage 3 — mobile apps** (customers and owners) and further ecosystem expansion.

Shared infrastructure should eventually serve availability, pricing, reservations, authentication, customer data and notifications. **Marketplace and mobile work is not prioritised ahead of the operational foundations** (security, data integrity, correctness, tests).

## Implication
Design Stage-1 services (pricing, availability, reservations) as server-side, reusable functions; do not build GjejRent/mobile features until Stage 1a is complete and the founder approves.
