# PDR-0002: No paid dependencies before the paywall

- **Status:** Accepted (founder direction)

## Decision
Build everything that needs no paid dependency first. Items marked 💳 — payment provider, SMS, WhatsApp Business API, AI API calls — are deferred until the product is paid and the cost is justified by pilot demand. Their architecture (provider seams, feature flags, non-paid fallbacks) may be prepared now.

## Revisit when
Paying pilots exist and a specific 💳 item is requested by several of them.
