# Decision records

- **ADR** (Architecture Decision Record) — technical decisions; written by the Technical Lead.
- **PDR** (Product Decision Record) — product/business decisions; written by the Product Manager.

Statuses: `Proposed` → `Accepted` → `Superseded by …` / `Rejected`. Since 2026-12-04 the team
accepts records within its own responsibility (Technical Lead for ADRs, Product Manager for PDRs)
and states who accepted them and why. Records that are founder-level (see
[governance](../process/governance.md)) say so and only take effect after the founder's go-ahead.
Every record opens with an "In plain words" summary for the founder. Accepted records are binding;
to change one, write a new record that supersedes it.

The founder's briefing for M1 is [founder-decisions-m1.md](founder-decisions-m1.md).
Templates: [adr/ADR-0000-template.md](adr/ADR-0000-template.md),
[pdr/PDR-0000-template.md](pdr/PDR-0000-template.md).

## Product decisions

| ID | Title | Status |
|---|---|---|
| [PDR-0001](pdr/PDR-0001-staged-ecosystem.md) | Staged ecosystem: MenaxhoRentin → GjejRent → mobile; foundations first | Accepted (founder direction) |
| [PDR-0002](pdr/PDR-0002-no-paid-dependencies-before-paywall.md) | No paid dependencies before the paywall | Accepted (founder direction) |
| [PDR-0003](pdr/PDR-0003-deposits-optional.md) | Deposits optional, off by default | Accepted (founder direction) |
| [PDR-0004](pdr/PDR-0004-no-fiscalization.md) | No fiscalization; proforma invoices + disclaimer | Accepted (founder direction) |
| [PDR-0005](pdr/PDR-0005-whatsapp-manual-ai-seam.md) | WhatsApp stays manual `wa.me`; AI behind one replaceable seam | Accepted (founder direction, 2026-11-30) |
| [PDR-0006](pdr/PDR-0006-subscription-pricing.md) | Subscription pricing and lifecycle | **Open** |
| [PDR-0007](pdr/PDR-0007-online-request-semantics.md) | Online requests: short hold that expires by itself | Accepted by the team 2026-12-04 — effective with the M1 go-ahead |
| [PDR-0008](pdr/PDR-0008-staff-permission-matrix.md) | Staff permission matrix | Accepted by the team 2026-12-04 — effective with the M1 go-ahead |

PDR-0001…0005 restate directions recorded in the previous `CLAUDE.md` (sourced from the missing
`claude/PRODUCT_DECISIONS.md`, 2026-11-30). If the original is found, reconcile.

## Architecture decisions

| ID | Title | Status |
|---|---|---|
| [ADR-0001](adr/ADR-0001-schema-baseline.md) | Baseline the schema from production; repo is the source of truth | Accepted by the team 2026-12-04 — effective with the M1 go-ahead |
| [ADR-0002](adr/ADR-0002-migration-convention.md) | Timestamped, forward-only, idempotent migrations | Accepted by the team 2026-12-04 — effective with the M1 go-ahead |
| [ADR-0003](adr/ADR-0003-authorization-model.md) | Authorization enforced in RLS and Server Actions; middleware is UX | Accepted by the team 2026-12-04 — effective with the M1 go-ahead |
| [ADR-0004](adr/ADR-0004-server-authoritative-pricing.md) | One server-side `quote()`; price snapshot; audited overrides | Accepted by the team 2026-12-04 — effective with the M1 go-ahead |
| [ADR-0005](adr/ADR-0005-derived-vehicle-status.md) | Vehicle availability derived; store only manual states | Accepted by the team 2026-12-04 — effective with the M1 go-ahead |
| [ADR-0006](adr/ADR-0006-no-hard-delete-financial.md) | No hard deletes of financial history | Accepted by the team 2026-12-04 — effective with the M1 go-ahead |
| [ADR-0007](adr/ADR-0007-business-timezone.md) | All date logic in the business timezone | Accepted by the team 2026-12-04 — effective with the M1 go-ahead |
| [ADR-0008](adr/ADR-0008-quality-gate.md) | Vitest + pgTAP + Playwright in CI; staged removal of ignoreBuildErrors | Accepted by the team 2026-12-04 — effective with the M1 go-ahead |
