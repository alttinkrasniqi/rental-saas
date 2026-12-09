# Development workflow

**Discovery → Product requirements → Design → Technical planning → Founder go-ahead (only when
founder-level) → Implementation → Independent QA → Release go-ahead.** The main Claude Code
session is the **orchestrator**: it routes work to the right agent, makes the specialists
collaborate without the founder coordinating them, keeps the task list, makes sure each gate is
met, and reports truthfully to the founder in plain language.

**Typical flow for a founder idea** (e.g. "rental companies should be able to offer airport
delivery"): the PM judges whether it makes business sense and defines it → the Designer shapes how
it works for the owner and their customer → the Technical Lead plans the architecture → the PM
decides with them whether it needs the founder (see `governance.md`) → engineers build → QA
verifies independently → the founder gets a plain-language summary and gives the release go-ahead.
The team may also recommend **not** building it, with reasons.

## Size the process to the task

| Size | Examples | Required steps |
|---|---|---|
| **XS** | Typo, copy tweak, token swap on one screen, doc fix | Implement → self-check → (QA spot check optional) → listed in the next founder update |
| **S** | Small bug with clear cause, one-file UI fix | Short note (problem, fix, test) → implement → QA verify → founder release go-ahead |
| **M** | New field, flow change, single-module feature, any change touching security/money/pricing/availability/database structure | PRD-lite (PM) → design note/mockup if UI changes (Designer) → technical plan (Tech Lead) → **founder go-ahead only if founder-level** (plain-language brief) → implement → QA report → **release go-ahead** |
| **L** | New module, database redesign, cross-cutting refactor, anything Stage 2/3 | Discovery → full PRD → design proposal **with interactive prototype** → technical plan + ADR → **founder go-ahead** (plain-language brief) → phased implementation → QA per phase → **release go-ahead** |

"Founder-level" is defined in `governance.md` → Decision rights. Purely technical choices are
decided and documented by the team, never sent to the founder for approval.

Anything touching **security, money, availability, pricing, deletion, exports or the schema is
at least M**, regardless of lines changed.

## Gates

| Gate | Owner | Artifact | Location |
|---|---|---|---|
| Discovery | Product Manager | Problem statement, evidence vs assumptions, research questions | `docs/product/prd/<id>-<slug>.md` (top section) |
| Requirements | Product Manager | PRD with acceptance criteria (Given/When/Then) | same file |
| Design | Product Designer | Flow, states, mockup/prototype, copy keys | `docs/design/mockups/<id>-<slug>.html` + PRD section |
| Technical plan | Technical Lead | Plan + ADR if architectural | PRD section + `docs/decisions/adr/` |
| **Founder go-ahead** (founder-level only) | Founder | Plain-language brief: problem, recommendation, consequences; go-ahead recorded with date | PRD header |
| Implementation | Frontend / Backend Engineer | Branch, small PRs, handoff note | git |
| Independent QA | QA Engineer | QA report with evidence + verdict | `docs/quality/qa-reports/` |
| **Release approval** | Founder | Merge + deploy decision; migrations applied by founder | PR / release note |

No implementation of founder-level M/L work before the founder's go-ahead. Significant UI changes
require a mockup or interactive prototype before implementation; the Designer decides, and the
founder sees it when the change is one customers will clearly notice.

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
## Team decisions & reasoning   (what we decided ourselves, and why)
## For the founder               (only founder-level items, plain language, with recommendation)
```

### Handoff note (implementer → QA, in the PR)

What changed · how to test (data, steps) · migrations to apply · known limits · what I ran (with output).

### QA report — see `docs/engineering/testing-strategy.md`.

## Usage budget (founder instruction, 2026-12-09)

A single task used ~80% of the founder's 5-hour Claude limit. Cost comes from **agent tokens**
(each agent re-reads docs and code), not from the automated test count — `npm test` runs 1,600+
tests in ~10 s for free. Rules:

| Rule | Detail |
|---|---|
| Models | Main session (orchestrator) Opus; `technical-lead` Opus; `backend-engineer`, `frontend-engineer`, `qa-engineer`, PM, designer **Sonnet**; supporting agents Haiku (set in `.claude/agents/*.md`) |
| Fewer agents | XS/S: the orchestrator does it directly, no agents. M: **one** implementer agent (backend + frontend together unless the change is large), then QA. Tech Lead/PM/Designer only when the plan or UI genuinely needs them. |
| QA by risk tier | **XS/S**: no QA agent — CI (tests, guards, pgTAP, fingerprint) plus the orchestrator's diff read. **M**: one QA agent, *lean* brief (below). **L, or money/security/database changes that the founder applies**: full QA. |
| Lean QA brief | Read only the diff, the acceptance criteria and the risks named in the brief — not the whole doc set. Run `npm test` and the guard scripts **once**. Add at most ~5 tests, only for the highest-risk gaps. No timezone sweeps, mutation runs or PGlite harness (CI runs pgTAP). Report ≤ 1 page: verdict, defects, what to check by eye. |
| Short briefs and replies | Briefs name the files, the goal and "done". Agents reply in ≤ 15 lines; detail goes in the commit or report, not chat. |
| No repeat checks | What CI checks (tests, guards, fingerprint, pgTAP) is not re-run by hand by several agents. |

## Orchestrator rules

1. Read `CLAUDE.md` and the docs relevant to the task first; pass the relevant doc paths to agents.
2. Route by ownership (see `governance.md`); give each agent a self-contained brief.
3. **One agent at a time** by default (at most two, only when truly independent); implementation of
   the same files never in parallel. See *Usage budget* below.
4. Agents must disagree openly. The responsible owner decides; the orchestrator records the
   disagreement and escalates only if it touches a founder-level decision — with a recommendation.
5. Never send the founder a technical approval list. Translate every founder-facing message into
   business terms (see `governance.md` → Communicating with the founder).
6. Report only what was done and verified. Never say "tested", "fixed" or "shipped" without evidence.
7. Keep `docs/backlog.md`, `docs/quality/known-issues.md` and `docs/product/feature-inventory.md`
   current at the end of each task.

_Owner: Orchestrator · Last reviewed: 2026-12-04_
