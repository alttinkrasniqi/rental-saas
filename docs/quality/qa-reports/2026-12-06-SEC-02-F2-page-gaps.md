# QA report: SEC-02 F2 — page gaps (/contract, /authorization, /invoice, /waitlist)

- **Date:** 2026-12-06 · **QA:** Teuta (qa-engineer) · **Branch:** `main` @76dab67 + uncommitted working tree
- **Scope:** `requiredPermissionForPath()` (`src/lib/permissions.ts:146-157`) now gates `/contract/*` and
  `/authorization/*` → Rentals, `/invoice/*` → Finance, `/waitlist` → Clients (exact-segment match). Used by
  `authz.capabilityForPath/decidePath` → `tenant.loadPathAccess` → proxy (`src/lib/supabase/middleware.ts:156`),
  and by the nav (`nav-links.tsx`, `bottom-nav.tsx`). Closes QA-F **D-4** and the page part of known issue **#30**.
- **Verdict: Pass with known issues.** No defects found in the change. `/activity` stays ungated (still #30).

## Environment

Windows 10, Next 16.5.0 (`src/proxy.ts`), Vitest 4.1.12. No database, no running app, no credentials. Proxy
behaviour verified by running the real `updateSession()` against a stubbed Supabase client (existing QA harness).

## Gates (run by QA)

| Gate | Command | Result |
|---|---|---|
| Unit tests | `npx vitest run` | 27 files, **961 passed, 1 expected fail** (958 before QA's 3 new tests) |
| Action guards | `node scripts/check-authorize.mjs --strict` | exit 0 — 99 entry points: ok 85, exempt 15, missing 0, mismatch 0 |
| Typecheck | `npx tsc --noEmit -p . \| grep -c "error TS"` | **16** (= baseline; none in permissions/authz/tenant/proxy-access files) |
| Build | `npm run build` | exit 0 |

## Test cases

| ID | Check | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| T1 | Staff all-off opens the 4 pages | → `/dashboard` | → `/dashboard` | Pass | `proxy-access.qa.test.ts` "contract/authorization follow Rentals…" |
| T2 | Rentals-only / Finance-only / Clients-only overrides | only the matching page opens | as expected | Pass | same test |
| T3 | Owner | always allowed | allowed | Pass | same test |
| T4 | Look-alikes `/invoicex`, `/contracts`, `/authorizations`, `/waitlists`, `/invoice-x`, `/contractor`, `/s/demo/contract/x` | not caught | null capability / pass through | Pass | "look-alike paths…" + **new** "QA F2: capability table…" |
| T5 | `/invoices` still Finance; bare `/invoice`, `/contract` gated | finance / rentals | as expected | Pass | **new** "QA F2: capability table…" |
| T6 | Built-in role defaults, no overrides | staff: contract/auth/waitlist yes, invoice no; manager: all | as expected | Pass | **new** "QA F2: built-in role defaults…" |
| T7 | `role_permissions` read fails on new paths; `/dashboard` reachable | → `/dashboard`; dashboard makes no query (no loop) | as expected | Pass | **new** "QA F2: check failure…"; middleware skips `/dashboard` (`middleware.ts:156`) |
| T8 | Every UI link only shown to allowed users | see below | consistent | Pass | code inspection |
| T9 | Nothing else relied on the old `null` | — | only `authz.capabilityForPath` calls `requiredPermissionForPath`; `page-caps.ts` does not use it; `/waitlist`, `/invoice`, `/contract` are not in `src/lib/nav.ts` | Pass | `grep -rn requiredPermissionForPath src` |

**T8 link inventory** (`grep -rnE "/(contract\|authorization\|invoice\|waitlist)\b" src`):
- `/contract`, `/authorization`: `rentals-list.tsx:430`, `calendar-matrix.tsx:425`, `rentals/[id]/page.tsx:266,268`,
  `handover-wizard.tsx:231-232` — all on pages already gated by Rentals (Calendar = Rentals).
- `/invoice/`: `rentals-list.tsx:434` (`canInvoice` = `can.finance`, `rentals/page.tsx:150`), `calendar-matrix.tsx:429`
  (`canFinance`, `calendar/page.tsx:254`), `rentals/[id]/page.tsx:267` (`can.finance`), `handover-wizard.tsx:107`
  (`canInvoice` = `can.finance`, `handover/page.tsx:82`), `invoices/page.tsx:141` (page is Finance).
- `/waitlist`: `dashboard/page.tsx:380,384` — card only renders when `waitlist.length > 0`, and
  `waitlist = can.clients ? … : []` (`dashboard/page.tsx:118`).

## Defects

None in this change.

## Not verified

- Live routing in a running app against real Supabase/RLS (no credentials). Unit harness uses the real proxy code.
- Data access underneath: these are page-level checks; database limits by role are still SEC-01 (#1).

## Remaining / risks

- `/activity` is still open to every member (#30 remains open for it).
- Doc drift: `CLAUDE.md` §6 says Next.js 14.2.15; `package.json` is 16.5.0 (`src/proxy.ts`). Owner: Technical Lead.
