# Development workflow

**Discovery → Product requirements → Design → Technical planning → Founder approval →
Implementation → Independent QA → Release approval.** The main Claude Code session is the
**orchestrator**: it routes work to the right agent, keeps the task list, makes sure each gate is
met, and reports truthfully to the founder.

## Size the process to the task

| Size | Examples | Required steps |
|---|---|---|
| **XS** | Typo, copy tweak, token swap on one screen, doc fix | Implement → self-check → (QA spot check optional) → founder sees diff |
| **S** | Small bug with clear cause, one-file UI fix | Short note (problem, fix, test) → implement → QA verify → founder approves merge |
| **M** | New field, flow change, single-module feature, any change touching auth/RLS/money/pricing/availability/migrations | PRD-lite (PM) → design note/mockup if UI changes (Designer) → technical plan (Tech Lead) → **founder approval** → implement → QA report → **release approval** |
| **L** | New module, schema redesign, cross-cutting refactor, anything Stage 2/3 | Discovery → full PRD → design proposal **with interactive prototype** → technical plan + ADR → **founder approval** → phased implementation → QA per phase → **release approval** |

Anything touching **security, money, availability, pricing, deletion, exports or the schema is
at least M**, regardless of lines changed.

## Gates

| Gate | Owner | Artifact | Location |
|---|---|---|---|
| Discovery | Product Manager | Problem statement, evidence vs assumptions, research questions | `docs/product/prd/<id>-<slug>.md` (top section) |
| Requirements | Product Manager | PRD with acceptance criteria (Given/When/Then) | same file |
| Design | Product Designer | Flow, states, mockup/prototype, copy keys | `docs/design/mockups/<id>-<slug>.html` + PRD section |
| Technical plan | Technical Lead | Plan + ADR if architectural | PRD section + `docs/decisions/adr/` |
| **Founder approval** | Founder | "Approved" recorded with date in the PRD | PRD header |
| Implementation | Frontend / Backend Engineer | Branch, small PRs, handoff note | git |
| Independent QA | QA Engineer | QA report with evidence + verdict | `docs/quality/qa-reports/` |
| **Release approval** | Founder | Merge + deploy decision; migrations applied by founder | PR / release note |

No implementation of M/L work before founder approval. Significant UI changes require a mockup
or interactive prototype before approval.

## Templates

### PRD (`docs/product/prd/<BACKLOG-ID>-<slug>.md`)

```
# <Title>            Status: Draft | Approved (YYYY-MM-DD, founder) | Shipped
Size: S/M/L · Backlog: <ID> · Owner: PM
## Problem & evidence   (label [verified]/[assumption])
## Users & context      (who, device, situation)
## Scope / Non-scope
## Acceptance criteria  (Given/When/Then, incl. edge cases, roles, SQ copy)
## Success measure
## Design               (Designer: flow, states, mockup link)
## Technical plan       (Tech Lead: approach, data/migration, authz, failure modes, tests, rollout/rollback)
## Open questions for the founder
```

### Handoff note (implementer → QA, in the PR)

What changed · how to test (data, steps) · migrations to apply · known limits · what I ran (with output).

### QA report — see `docs/engineering/testing-strategy.md`.

## Orchestrator rules

1. Read `CLAUDE.md` and the docs relevant to the task first; pass the relevant doc paths to agents.
2. Route by ownership (see `governance.md`); give each agent a self-contained brief.
3. Run reviews in parallel when independent; implementation of the same files never in parallel.
4. Agents must disagree openly — the orchestrator records disagreements and escalates unresolved
   ones to the founder with options and a recommendation.
5. Report only what was done and verified. Never say "tested", "fixed" or "shipped" without evidence.
6. Keep `docs/backlog.md`, `docs/quality/known-issues.md` and `docs/product/feature-inventory.md`
   current at the end of each task.

_Owner: Orchestrator · Last reviewed: 2026-12-03_
