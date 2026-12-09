# MenaxhoRentin knowledge base

This folder is the shared memory of the MenaxhoRentin product & engineering team (the founder plus
Claude and its on-demand agents/skills in `.claude/`). `CLAUDE.md` at the repo root is the short entry point; this is
the detail. **Read only the documents relevant to your task (routing table in `CLAUDE.md` §4), never all of them. Owners named below are roles the main session now covers via skills; old agent files are in `process/archive/agents/`.**

## Map

| Area | Document | Owner | Read before… |
|---|---|---|---|
| Product | [product/vision.md](product/vision.md) | Product Manager | any product decision |
| Product | [product/strategy.md](product/strategy.md) | Product Manager | prioritising, scoping |
| Product | [product/customer-profiles.md](product/customer-profiles.md) | Product Manager | PRDs, design, copy |
| Product | [product/roadmap.md](product/roadmap.md) | Product Manager | planning a milestone |
| Product | [product/feature-inventory.md](product/feature-inventory.md) | Product Manager | claiming something exists |
| Product | [product/glossary.md](product/glossary.md) | Product Manager | naming anything in UI or code |
| Product | `product/prd/` | Product Manager | implementing a feature |
| Research | [research/car-rental-industry.md](research/car-rental-industry.md) | Product Manager | domain decisions |
| Research | [research/product-quality-benchmarks.md](research/product-quality-benchmarks.md) | Product Designer | UX decisions |
| Design | [design/design-system.md](design/design-system.md) | Product Designer | any UI work |
| Design | `design/mockups/` | Product Designer | implementing significant UI |
| Engineering | [engineering/architecture.md](engineering/architecture.md) | Technical Lead | any code change |
| Engineering | [engineering/database.md](engineering/database.md) | Technical Lead / Backend | schema, queries, migrations |
| Engineering | [engineering/security-model.md](engineering/security-model.md) | Technical Lead | auth, RLS, service role, exports |
| Engineering | [engineering/engineering-standards.md](engineering/engineering-standards.md) | Technical Lead | writing code |
| Engineering | [engineering/testing-strategy.md](engineering/testing-strategy.md) | QA Engineer | testing, CI |
| Decisions | [decisions/README.md](decisions/README.md) (ADR + PDR index) | Tech Lead / PM | changing a past decision |
| Process | [process/operating-model.md](process/operating-model.md) | Main session | how we work, delegation, models |
| Process | [process/workflow.md](process/workflow.md) | Orchestrator | starting any task |
| Process | [process/governance.md](process/governance.md) | Orchestrator | approvals, disagreements |
| Quality | [quality/known-issues.md](quality/known-issues.md) | Technical Lead | touching an affected area |
| Quality | `quality/qa-reports/` | QA Engineer | release decisions |
| Audit | [audit/2026-12-03-initial-audit.md](audit/2026-12-03-initial-audit.md) | Orchestrator | historical context |
| Audit | [audit/2026-12-03-audit-review.md](audit/2026-12-03-audit-review.md) | All specialists | planning P0/P1 work |
| Backlog | [backlog.md](backlog.md) | Product Manager (order) / Tech Lead (technical items) | picking work |

## Rules for keeping this truthful

1. **Code and the live database win.** If a doc disagrees with the code, fix the doc (or log the
   drift in `quality/known-issues.md`) in the same change.
2. **Label evidence.** Use `[verified: <file or source>]`, `[assumption]`, `[needs live DB check]`,
   `[needs running-app check]`. Never present an assumption as fact.
3. **Decisions are recorded, not overwritten.** A changed decision gets a new ADR/PDR that
   supersedes the old one.
4. **Every doc has an owner and a "Last reviewed" date** at the bottom. Stale > 90 days → review.
5. **No secrets, no customer personal data** in docs.

## History of documentation

Earlier sessions referenced a `claude/` folder (`ROADMAP.md`, `STATUS.md`, `DESIGN_SYSTEM.md`,
`AUDIT_REPORT.md`, `RLS_REVIEW.md`, `PRODUCT_DECISIONS.md`). That folder is **not in the repository
or its git history** (checked 2026-12-03); it likely lived only in a previous working environment.
Its known content survives as summaries in `CLAUDE.md` (pre-2026-12-03 version, see git history)
and has been carried into `product/roadmap.md`, `decisions/pdr/` and `design/design-system.md`.
If the founder still has the originals, add them under `docs/archive/` and reconcile.

`Claude outputs/` (repo root) holds earlier AI deliverables — research notes, mockups, screenshots
and **stale copies of source files**. Treat it as an archive: useful research is referenced from
here, but never copy code from it. Its removal or relocation is a founder decision (backlog item).

_Owner: orchestrator · Last reviewed: 2026-12-03_
