# PDR-0005: WhatsApp manual; AI behind one seam; staff via memberships; multi-tenant by slug

- **Status:** Accepted (founder directions, 2026-11-30, restated from the previous CLAUDE.md)

## Decisions
1. WhatsApp stays manual `wa.me` deep links (no Business API yet — 💳).
2. Post Studio AI: centralized, metered, replaceable provider behind a single seam with a non-AI fallback; no provider committed.
3. Staff via `business_memberships` (now built in UI; DB enforcement pending — see ADR-0003).
4. Multi-tenant by slug with strict RLS isolation; `PUBLIC_BUSINESS_ID` dropped (confirmed unused in code).
5. A real quality bar: investigate errors before removing `ignoreBuildErrors`; tests for booking, tenant isolation, pricing, payments (see ADR-0008).
