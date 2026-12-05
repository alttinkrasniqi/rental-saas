# ADR-0008: Quality gate

- **Status:** Accepted by the team (2026-12-04, Technical Lead under delegated authority) — takes effect when the founder gives the M1 go-ahead
- **History:** Proposed 2026-12-03 · revised 2026-12-04 per [decision pack §3](../founder-decisions-m1.md) (D18)
- **Evidence class:** Confirmed by code inspection (`next.config.mjs:3-4`; no tests in the repo)

## In plain words
Today there are no automated tests, and type errors don't stop a release, so a change that breaks
pricing or opens a permission hole can go live unnoticed. We will add automatic checks that run on
every proposed change (*CI*: a robot on GitHub that builds and tests each change before it can be
merged) — tests for calculations, for the database guard rules, and a short click-through of the real
app. You will see green or red checks on each pull request before you merge. Without them, every M1
claim such as "staff cannot read finance" would be just someone's word.

## Decision
- **Phase 1 (now, no database needed):** Vitest unit tests for `src/lib` calculations; typecheck and
  lint in GitHub Actions as **report-only**; merge-marker guard; untrack `tsconfig.tsbuildinfo`.
- **Phase 2 (after the ADR-0001 baseline):** Supabase CLI local database in CI + pgTAP tests for RLS,
  constraints and database functions (the permission matrix and no-delete rules of ADR-0003/0006).
- **Phase 3:** Playwright end-to-end smoke (create rental, handover, payment, return, online request
  approve) — QA-01.
- Typecheck and lint become **blocking** when the error count reaches zero (each error investigated);
  then remove `typescript.ignoreBuildErrors` and `eslint.ignoreDuringBuilds` (QA-02).
- **CI never holds production secrets**; database tests run against the local CI database only.

## Consequences
Proof for every change, essential for the permission work. Costs setup time and GitHub Actions
minutes `[assumption: free tier suffices]`, plus a scratch Supabase project shared with ADR-0001.
If postponed, M1's exit criteria cannot be met.
