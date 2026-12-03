# Product strategy

## Where we play

- **Segment:** independent rent-a-car businesses, ~10–40 cars, single location, owner-operated with
  a few staff `[assumption; validate]`. First Kosovo, then Albania.
- **Not yet:** multi-branch operators, franchises, brokers/agents, leasing, peer-to-peer.

## How we win (differentiation)

| Advantage | Evidence |
|---|---|
| Albanian-first UI and copy, local formats | `[verified: src/lib/i18n/dict.ts, src/lib/format.ts]` |
| Built for local practice: cash, no-deposit default, WhatsApp hand-off, cross-border authorization letter, traffic fines | `[verified: businesses.deposits_enabled, wa.me links, src/app/authorization/, traffic_fines]` |
| Business growth tools in the same product: own booking site, reviews, promo codes, loyalty, Post Studio | `[verified: src/app/s/[slug]/, (app)/marketing, (app)/studio]` |
| Low cost to serve (no payment processing) → affordable pricing | `[analysis: Claude outputs/Pricing_Strategy_MenaxhoRentin.md]` |
| Phone-friendly operations | `[partially verified: bottom nav, responsive layouts; calendar weak on phone]` |

Whether these advantages actually win customers is `[assumption — validate with paying pilots]`.

## Sequencing rules (binding unless a PDR changes them)

1. **Stage 1 before Stage 2/3.** No marketplace or mobile-app work before the operating platform
   is reliable (P0/P1 foundations done).
2. **Foundations before features.** Security, data integrity, correctness and tests come before new
   modules.
3. **No paid dependency (💳) before the paywall and a proven need**: payment provider, SMS,
   WhatsApp Business API, AI API calls. Architecture for them is prepared (provider seams).
4. **Validate with real paying pilots before piling on modules.**
5. **Fewer steps.** Check the dashboard and existing screens before adding a new nav section.

## Business model

- **Subscription per business**, priced in EUR. Value metric under consideration: **per active car
  with a floor** (e.g. €25/month including up to 12 cars, then €2 per extra car) —
  see `Claude outputs/Pricing_Strategy_MenaxhoRentin.md`. **Status: OPEN** (PDR-0006).
- **Subscription lifecycle (designed, not built):** 5 days grace → 3 days read-only (public site
  off) → suspended; export always open; data never deleted for non-payment.
- No transaction fees; online card payment, if ever added, is "bring your own gateway" (each
  business connects its own bank/PSP; we never hold funds) — see
  `Claude outputs/Payments_Research_KS_AL.md` (research, 2026-12-02).

## Key strategic risks

| Risk | Mitigation |
|---|---|
| Feature breadth exceeds validated demand | Pilot validation before new modules; measure module usage |
| A security/data-integrity incident destroys trust in a small market | P0 foundations first |
| No billing mechanism → cannot charge | Subscription billing in the backlog after P0 |
| Global players / local competitors (e.g. rentme.al) | Local depth, price, growth tools; no claims about competitors without sources |
| Regulation (fiscalization, data protection) | Stay out of fiscal devices; document data handling (see industry research) |

_Owner: Product Manager · Last reviewed: 2026-12-03_
