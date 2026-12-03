# ADR-0008: Quality gate

- **Status:** Proposed (2026-12-03, Technical Lead) — awaiting founder approval
- **Evidence class:** Confirmed by code inspection

## Decision
Vitest (unit, `src/lib`), Supabase CLI + pgTAP (RLS/constraints), Playwright (E2E smoke) in GitHub Actions on every PR. Typecheck and lint start report-only and become blocking when the error count reaches zero (each error investigated). Then remove `typescript.ignoreBuildErrors` and `eslint.ignoreDuringBuilds`. Untrack `tsconfig.tsbuildinfo`. Merge-marker guard in CI.

## Founder decisions
GitHub Actions minutes and a scratch/CI Supabase project.
