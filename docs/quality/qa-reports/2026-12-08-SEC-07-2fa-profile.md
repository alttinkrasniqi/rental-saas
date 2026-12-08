# QA report: SEC-07 (personal 2-step login and trusted devices move from Settings to Profile)

- **Date:** 2026-12-08 · **QA:** Teuta (qa-engineer) · **Branch:** `sec07-2fa-profile` @ `416aef1` (PR 3.6)
- **Known issue:** #36 (switching Settings off can cut a member off from their own login security)
- **Scope:** `git diff main...HEAD`: `profile/security-actions.ts` (new), `profile/two-factor.tsx` (new),
  `profile/trusted-devices.tsx` (new), `profile/page.tsx`, `settings/actions.ts`, `settings/page.tsx`,
  `settings/two-factor.tsx` + `settings/devices-section.tsx` (now re-export shims), `src/lib/i18n/dict.ts`,
  `scripts/authz-expected.json`, three adjusted test files, `docs/backlog.md`, `docs/quality/known-issues.md`.
- **Verdict: Pass with known issues.** No P0–P2 defects. One P3 (QA-D-1, activity-log accuracy), not blocking.
  Live database, running app and build not verified.

## Environment

Windows 10, Node 24, Vitest 4.1.12. No database, no running app, no credentials. The seven actions were exercised
against an in-memory Supabase stand-in, once with the guard stubbed (implementer's tests) and once through the
**real** guard `authorize.ts → tenant.ts → authz.ts` (QA's new file `src/lib/sec07-profile-security.qa.test.ts`).

## Gates (run by QA)

| Gate | Command | Result |
|---|---|---|
| Unit tests | `npm test` | **39 files, 1197 passed, 8 expected fail** (before QA's file: 38 files, 1185 passed, 7 expected fail) |
| Action guards | `node scripts/check-authorize.mjs --strict` | exit 0 — 97 entry points in 39 files: ok 83, exempt 15, missing 0, mismatch 0, unmapped 0, stale 0 |
| No financial delete | `node scripts/check-no-financial-delete.mjs` | OK (288 files) |
| Merge markers | `node scripts/check-merge-markers.mjs` | OK (480 files) |
| Typecheck | `npx tsc --noEmit -p . \| grep -c "error TS"` | **16** on branch = **16** on `main` @ `f621c96`; `grep` for changed files → none |
| Build | `npm run build` | **Not run** (same worktree limitation as PR 3.5) |

## Test cases

| ID | Check | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| T1 | Actions are a pure move | Same logic as `main` `settings/actions.ts`; only hard-coded Albanian errors → `tr(key)`, `revalidatePath("/settings")` → `"/profile"` | Confirmed line by line in the diff | Pass | code inspection of `git diff main...HEAD -- settings/actions.ts` vs `profile/security-actions.ts` |
| T2 | No action accepts a user id from the browser | Parameters: device id; factor id + code; nothing else | Arity 0/1/0/0/2/0/0 | Pass | QA "no action takes a user id from the browser" |
| T3 | Device queries pinned to the session user | List, single delete and "log out everywhere" all filter `user_id = <session user>` | Every delete carries `["user_id", ME]`; other user's device never listed or deleted | Pass | QA "another user's device is never listed or deleted…"; implementer "SEC-07: another person's device is never listed or removed" |
| T4 | 2-step factors are the session user's only | `listFactors` / `unenroll` / `enroll` / `challengeAndVerify` act on the session user | Called on the RLS client from the session cookie; no admin client in the file | Pass (code) | code inspection; Supabase-side behaviour = needs live check (see Not verified) |
| T5 | Signed-out visitor | Reads return empty; writes refuse; nothing changed; no success audit | As expected | Pass | QA "signed-out visitor" ×2 |
| T6 | "Log out everywhere" when the check refuses | Still signs out (global), touches no device rows | `signOut("global")`, rows untouched, redirect `/` | Pass | QA "log out everywhere still signs out…" |
| T7 | `self` not weaker than before | Same `decide()` rule as `main` (`authz.ts:168-170`): needs a signed-in user; ambiguous/invalid tenant refused | `authz.ts`/`authorize.ts` not changed by the PR; two memberships → refused; membership read error → refused | Pass | `git diff --stat` (no authz change); QA "tenant problems fail closed" ×2 |
| T8 | Signed-in user with no business | Own-account actions allowed (by design since SEC-02 E) | Allowed | Pass (unchanged) | QA "signed in with no business yet" |
| T9 | Owner / manager / staff with Settings off | Can list, remove own device, turn 2-step off | All three roles | Pass | QA "… with Settings off" ×3; implementer `sections-actions.test.ts` |
| T10 | Proxy: staff/manager with Settings off | `/profile` opens; `/settings` → `/dashboard` | As expected | Pass | `sec04-06-fail-closed.test.ts` "SEC-07 … proxy" ; `permissions.ts` has no `/profile` entry |
| T11 | Profile reachable from the UI | Link for every member | `sidebar.tsx:45`, `mobile-top-bar.tsx:73` link `/profile`; Settings card links `/profile#security` | Pass (code) | grep |
| T12 | SEC-04 `disableTwoFactor` rule preserved | "Turned off" + `mfa_disabled` only when list read and every factor removed | Same code; failing unenroll → error, one `mfa_disabled` only | Pass | `sec04-06-fail-closed.test.ts` (SEC-07 block + existing SEC-04 tests now import from Profile) |
| T13 | `session-gates.ts` / proxy untouched | No fail-open regression | Not in the diff; all PR 3.5 tests pass | Pass | `git diff --stat`; `npm test` |
| T14 | Settings no longer exposes the personal actions | Only `updateBusiness` exported | As expected | Pass | implementer "Settings actions no longer expose…" |
| T15 | `authz-expected.json` change | 7 entries moved file to file, guard still `self`, no new exemption | Exactly that (−7 under `settings/actions.ts`, +7 under `profile/security-actions.ts`) | Pass | diff + `--strict` exit 0 |
| T16 | Design tokens | No raw hex, `bg-white`, `gray-*` in new/changed UI | None (old file had `bg-[#A11E22]`; now `bg-primary`). Status colours emerald/rose = documented current practice (design-system §39) | Pass | grep `#hex\|bg-white\|gray-\|slate-…` on the 4 UI files (only hit: pre-existing `slate` in `settings/page.tsx:24`) |
| T17 | 44px targets | All buttons, input and link `min-h-[44px]` | All buttons share `min-h-[44px]`; code input and Settings link too | Pass (code) | code inspection |
| T18 | Keyboard / a11y | Focus rings, labelled input, errors announced | `focus-visible:ring-2`, `<label htmlFor="totp-code">`, `role="alert"`, QR `alt` translated | Pass (code) | code inspection |
| T19 | i18n coverage | Every `t()`/`tr()` key in the 5 files exists in `SQ`; no new duplicate keys | 0 missing; the 14 duplicate keys in `SQ` all pre-exist on `main` | Pass | `node keys.mjs` scan (scratch script) |
| T20 | Albanian copy | Natural, consistent with existing terms | "Siguria e hyrjes", "Këto vlejnë vetëm për llogarinë tënde…", "Verifikimi në dy hapa … tani janë te profili yt", "Hap profilin" — consistent with existing "Verifikim në dy hapa", "Pajisjet e besuara" | Pass | `dict.ts` diff |
| T21 | Dates `dd/MM/yyyy` | Device dates via `formatDate` | `safeDate()` → `formatDate` (was a hand-rolled formatter) | Pass (code) | code inspection |

## Defects

| ID | Sev | Description | Repro | Owner | Status |
|---|---|---|---|---|---|
| QA-D-1 | **P3** | `revokeDevice(id)` with an id that is not one of the user's own devices (someone else's, already removed, made up) deletes nothing — correct — but returns `{ ok: true }` **and writes a `device_removed` activity row** naming that id. No security impact (the delete is pinned to the session user; nothing is removed or revealed — it does not even tell the caller whether the id exists). The only harm: the activity log claims a removal that did not happen. Returning `ok` itself is fine (idempotent: a device removed in another tab should not show an error). Fix: `.delete().eq(...).eq(...).select("id")` and log only when a row came back. Pre-existing (same code on `main` in `settings/actions.ts`). | `sec07-profile-security.qa.test.ts` › "QA-D-1: no device_removed activity row when nothing was deleted" (`it.fails`) | Backend | Open — not fixed by QA (application code; small, can ride with any later security PR) |

No other defects. Notes (not defects):

- N1: `self` allows a signed-in user who has no business yet (by design since SEC-02 E; unchanged). A user linked to
  two businesses, or whose membership read fails, cannot open these actions until that is resolved — consistent with
  fail-closed; same as before SEC-07.
- N2: `settings/two-factor.tsx` and `settings/devices-section.tsx` are unused re-export shims (no importers anywhere in
  `src`). Fine to remove in housekeeping.

## Not verified

- **Supabase MFA calls on someone else's factor id** (`verifyEnroll(factorId, …)` with another user's id): code
  inspection only — the call runs on the session client, and Supabase Auth scopes factors to the session user.
  Needs a live check with two accounts.
- **RLS on `trusted_devices`** (second line of defence behind the `user_id` filter): needs live database check.
- **Running app**: Profile page at 360px, dark mode, real QR enrolment, keyboard flow, `#security` scroll — needs
  running-app verification.
- **Build** (`npm run build`): not run.

## Verdict and risks

**Pass with known issues.** The move does what #36 needs: a member with Settings switched off can still manage their
own 2-step login and devices on `/profile`, while `/settings` stays closed to them. No way found to read or remove
another user's factors or devices; the guard is the same `self` rule as before and fails closed on every tenant
problem tested. SEC-04's `disableTwoFactor` rule is intact. Residual risk: QA-D-1 (P3, activity log accuracy) and the
live/UI items above.


**Update 2026-12-08 (orchestrator):** QA-D-1 fixed — `revokeDevice` now writes the `device_removed` row only when a row was actually deleted; the pinned `it.fails` test was flipped to `it` and passes.
