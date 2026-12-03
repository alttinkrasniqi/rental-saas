# Initial product & engineering audit — 2026-12-03 (record)

Read-only audit by the orchestrator of the full repository (~190 source files, all SQL, config,
git history of 314 commits from 2026-10-24 to 2026-12-03, saved mockups). The live database and the running
app were **not** inspected. A published version of the full report exists as a private claude.ai
artifact ("MenaxhoRentin Audit") owned by the founder.

## Executive summary

MenaxhoRentin is a broad, working Albanian-first back office plus per-business public booking site,
covering fleet, rentals, clients, calendar, payments, invoices, expenses, fines, 7 reports,
marketing (price rules, promos, loyalty, reviews, Post Studio), website builder and solid account
security. The design is coherent ("soft & slick"). The biggest risks are foundational:

1. Staff permissions only enforced in the UI/middleware, not in the database.
2. Schema not reproducible from the repo (4 tables without SQL; `schema.sql` fails on a fresh DB).
3. Deleting a car or rental permanently destroys financial history.
4. Business timezone unused; times parsed in server time.
5. Public site prices differently from the back office; online requests block inventory.
6. No tests, no CI, type and lint errors ignored at build.
7. Agent documentation referenced (`claude/*`) did not exist.

## Priorities proposed by the audit

P0: DB-enforced permissions, server-side authorization, export permission, no hard deletes,
reproducible schema, documentation. P1: timezone, unified pricing, online booking consistency,
payment ledger, tests + CI. P2: design tokens, mobile calendar, accessibility, translations,
subscription billing.

Every finding was then independently reviewed and classified by the specialists:
**see [2026-12-03-audit-review.md](2026-12-03-audit-review.md)** — that file supersedes this one
for planning.
