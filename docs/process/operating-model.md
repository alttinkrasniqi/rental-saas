# Operating model (founder instruction, 2026-12-10)

**Why:** one regular Claude session was more productive than six coordinated agents. The agents added
model requests, repeated doc reading and hand-offs; ~80% of one 5-hour limit went on one task.

**Audit (what created overhead):** 9 agent files (~35 KB) each re-reading the doc set; roles that need no
separate context (product, UX, standards, docs) run as agents; an orchestrator that routed every step; QA
and Tech Lead run on routine work; a 10.9 KB `CLAUDE.md` that pushed process detail into every session.

**New organisation**
- Main session = CTO + product partner + senior engineer + coordinator. Does XS/S/M work alone.
- Roles turned into skills (read only when used): product/discovery -> `feature-brief`; UX/copy/design system ->
  `design-check`; planning, sizing, standards, delegation -> `tech-plan`; DB/migration flow -> `db-change-flow`;
  docs/reporting/session hygiene -> `close-task`.
- Agents kept (they gain from separate context or independent judgment): `implementer` (merged backend +
  frontend; large independent chunks), `qa-engineer` (independent verification), `technical-lead` (Opus; critical
  second opinions only).
- Retired to `archive/agents/`: product-manager, product-designer, ux-researcher, brand-design-director,
  frontend-engineer, backend-engineer, senior-developer. Their knowledge stays available for reference.

**Models:** Haiku = mechanical, low-risk jobs; Sonnet = engineering and product reasoning; Opus = critical
security, financial integrity and architecture decisions. **No Agent Teams** for ordinary features.

**Context strategy:** concise `CLAUDE.md`; docs read on demand via the routing table; Grep before Read; no
repo-wide investigations; short briefs and <= 15-line replies; fresh session at PR boundaries or when chat is heavy.

**Unchanged:** founder-level decisions need the founder's go-ahead; nothing is applied to production without
the founder; CI, tests and QA gates keep their standards. Governance details: [governance.md](governance.md)
(its agent names are historical).
