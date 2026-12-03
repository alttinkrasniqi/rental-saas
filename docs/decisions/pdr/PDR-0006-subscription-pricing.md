# PDR-0006: Subscription pricing and lifecycle

- **Status:** Open — founder decision needed

## Problem
The product cannot charge anyone: no billing or subscription code exists `[verified in code]`.

## Options on the table
1. **Per active car with a floor** — e.g. €25/month incl. 12 cars, +€2 per extra car (analysis: `Claude outputs/Pricing_Strategy_MenaxhoRentin.md`).
2. Pure €2/car/month.
3. Flat tiers (~€20/€30/€50 — earlier idea).

## Lifecycle (designed earlier, not built)
5 days grace → 3 days read-only (public site off) → suspended; export always open; data never deleted for non-payment.

## PM recommendation (2026-12-03)
Split: build a **manual subscription status** (set by the founder, enforcing the lifecycle) in milestone M3; collect pilot payments by bank transfer/invoice; defer provider automation (💳; Stripe does not serve KS/AL — Paysera or local bank gateways are the realistic route per `Claude outputs/Payments_Research_KS_AL.md`).

## Validation
Ask each pilot to pay the first month at the proposed price.
