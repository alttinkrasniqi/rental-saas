---
name: tech-plan
description: Size a task, plan it, and decide whether delegation is worth it. Use before implementing anything beyond a trivial fix.
---

**Size:** XS/S (button, copy, small bug, one component) = just do it, CI is the safety net. M (feature across
backend + frontend, or anything touching security, money, availability, pricing, deletion, export, DB structure)
= short plan, build, then QA. L (architecture/security overhaul) = plan in a doc, split into small PRs.

**Plan in 5 lines:** files/areas touched, the existing pattern to copy, DB change? (then use `db-change-flow`),
risks, how we will know it works. Read the relevant docs (`docs/engineering/architecture.md`, `database.md`,
`security-model.md`, `known-issues.md`) only for the area touched. Reuse `src/lib` pure logic; never duplicate the
availability rule.

**Delegate only if** the chunk is large AND independent (own files, no need for what you are doing) AND needs a
fresh context: use `implementer` (Sonnet). Use `technical-lead` (Opus) only for critical security/financial/
architecture decisions. Use `qa-engineer` after M+ work or money/security/DB changes, never for XS/S. Never run
agents in parallel on the same files. Brief = files, goal, "done"; ask for replies of 15 lines or less.
Use Haiku (`model: haiku`) for purely mechanical jobs: renames, doc syncing, bulk searches.
Never use Agent Teams for ordinary features.
