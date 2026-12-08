# QA report: SEC-04 (sign-in checks fail closed) + SEC-06 (/activity owner + manager)

- **Date:** 2026-12-08 · **QA:** Teuta (qa-engineer) · **Branch:** `sec04-06-fail-closed` @ `ada8ebf` (PR 3.5)
- **Known issues:** #4 (middleware checks fail open), #30 (`/activity` ungated)
- **Scope:** `src/lib/session-gates.ts` (new), `src/lib/supabase/middleware.ts` (proxy), `src/app/(auth)/actions.ts`
  (`login`), `src/app/(app)/settings/actions.ts` (`disableTwoFactor`), `src/lib/permissions.ts`, `src/lib/authz.ts`,
  `src/app/(app)/activity/page.tsx`, `src/lib/i18n/dict.ts`, the implementer's tests and the two adjusted tests.
- **Verdict: Pass with known issues.** No P0–P2 defects. All 7 claimed fail-open paths are closed and covered by tests.
  Four P3 notes (below), none blocking. Build, live database and running app not verified.

## Environment

Windows 10, Node, Vitest 4.1.12, Next.js 16.5.0 (entry `src/proxy.ts` → `updateSession`). No database, no running app,
no credentials. Proxy, login action, `disableTwoFactor` and the `/activity` page were exercised for real against an
in-memory Supabase stand-in. Supabase library behaviour checked by reading
`node_modules/@supabase/auth-js@2.118.0` and `@supabase/ssr@0.5.2`.

## Gates (run by QA)

| Gate | Command | Result |
|---|---|---|
| Unit tests | `npm test` | **38 files, 1180 passed, 7 expected fail** (1163 before QA's 17 new tests; 37 files) |
| Action guards | `node scripts/check-authorize.mjs --strict` | exit 0 — 97 entry points: ok 83, exempt 15, missing 0, mismatch 0, unmapped 0 |
| No financial delete | `node scripts/check-no-financial-delete.mjs` | exit 0 — OK (284 files) |
| Merge markers | `node scripts/check-merge-markers.mjs` | exit 0 — OK (471 files) |
| Typecheck | `npx tsc --noEmit -p . \| grep -c "error TS"` | **16** = same count as `main` (15 in `dict.ts`, 1 in `s/[slug]/layout.tsx`); none in changed files |
| Build | `npm run build` | **Not verified** — Turbopack: "Could not find the Next.js package" (worktree has no own `next` install; environment, not code) |

## Test cases

| ID | Check | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| T1 | Proxy MFA check error / throw / null / unexpected level | `/verify-2fa` on every back-office page | `/verify-2fa` (incl. `/onboarding`, `/verify-device`, `/activity`) | Pass | `sec04-06-fail-closed.test.ts` "MFA check '…' → /verify-2fa" ×4 |
| T2 | MFA unknown while on `/verify-2fa` | stays (no loop), "Dil" still available | passes through | Pass | same file "stays there" ×4; logout is a Server Action posted to the same path |
| T3 | Loop between the two verify screens (MFA unknown + device gate on) | converges on `/verify-2fa`, which stays | `/verify-device`→`/verify-2fa`, `/dashboard`→`/verify-2fa`, `/verify-2fa`→stay | Pass | QA test "every screen converges on /verify-2fa" |
| T4 | MFA none + device untrusted chain terminates | `/verify-2fa`→`/dashboard`→`/verify-device`→stay | as expected | Pass | QA test "terminates" |
| T5 | Public pages unaffected when MFA check fails or `getUser` throws | `/s/<slug>`, `/s/<slug>/review`, `/`, `/login`, `/signup`, `/forgot-password`, `/auth/confirm`, `/api/cron/reminders` pass | all pass through | Pass | implementer test "does not block public pages"; QA test "getUser throwing never blocks public pages" |
| T6 | `getUser` throws, or returns an error together with a user object | signed out → `/login` | `/login` (also on both verify screens) | Pass | implementer test + QA "error WITH a user object", "verify screens → /login" |
| T7 | Trusted-device lookup error / throw / no row | `/verify-device` (and stay there, no loop) | as expected | Pass | `sec04-06-fail-closed.test.ts` "SEC-04 proxy: trusted-device check fails closed" (5 tests) |
| T8 | Login: MFA check error/throw/null/unexpected | signed out + "couldn't check" message; no `login` audit | as expected | Pass | implementer tests ×4 |
| T9 | Login: password accepted but no user id | signed out, not let in | as expected | Pass | QA "no user id came back" |
| T10 | Login: MFA unknown + device gate on | no email code sent, signed out | `otpSent = 0` | Pass | QA "MFA unknown wins over the device gate" |
| T11 | Login: device lookup error/throw; cookie of another user | email code → `/verify-device?sent=1` | as expected | Pass | implementer tests + QA "cookie for ANOTHER user" |
| T12 | Login: country lookup error / throw | email code, **no** "suspicious login" alert | as expected | Pass | implementer test + QA "country lookup THROWING" |
| T13 | Login normal paths unchanged (no MFA, MFA pending, trusted + known country, new country + alert) | unchanged | unchanged | Pass | implementer tests |
| T14 | Would the new fail-closed rule lock out every normal login? (risk: after `signInWithPassword` the AAL read sees no session → `currentLevel: null` → "unknown") | No | No — `@supabase/ssr` server storage serves just-set items from its in-memory `setItems` (`ssr/dist/main/cookies.js:229-232`), so the fresh session (JWT `aal: "aal1"`) is read; `currentLevel: null` only when there is no session at all (`auth-js GoTrueClient.js:5079-5083`) | Pass (code inspection) | library source; **needs running-app verification** |
| T15 | `disableTwoFactor`: list unreadable, removal refused, one of two refused, signed out | error, no `mfa_disabled` audit | as expected | Pass | implementer tests ×3 + QA ×2 |
| T16 | `/activity` path rule | `/activity`, `/activity/…` → `manager`; `/activityx`, `/activities`, `/s/demo/activity` ungated | as expected | Pass | implementer "path table" |
| T17 | `manager` capability can't be granted per person | staff with overrides `{manager, activity, owner: true}` **and** role defaults with every section + junk keys → refused | refused (`/dashboard`) | Pass | `authz.ts:176` (role-only, before override lookup); QA "cannot be granted to staff by any setting" |
| T18 | Owner (membership and `owner_id` fallback) and manager pass; manager with every section off still passes | allowed | allowed | Pass | implementer tests; QA "manager with every section switched OFF", "owner via owner_id fallback" |
| T19 | Role casing / unknown roles (`Manager`, ` manager`, `admin`), two businesses | refused | refused | Pass | QA tests |
| T20 | `/activity` page server check (defence in depth) | staff → `/dashboard?toast=forbidden`, `audit_log` not read, refusal logged; signed out → `/login`; membership unreadable → refused | as expected | Pass | implementer "page:" tests ×3 |
| T21 | Adjusted QA-owned test `proxy-access.qa.test.ts` | not a weakening | `/activity` replaced by `/activityx` in the look-alike list — `/activity` is now intentionally gated, and `/activityx` keeps the look-alike coverage. Legitimate | Pass | `git diff main...HEAD -- src/lib/proxy-access.qa.test.ts` |
| T22 | Adjusted `proxy-access.test.ts` | not a weakening | `/activity` removed from "ungated pages make no query" (it is gated now); `/profile`, `/export` remain | Pass | diff |
| T23 | Copy | new string through i18n, natural Albanian | `getT()("We couldn't check your sign-in security. Please sign in again.")` → "S'arritëm ta kontrollojmë sigurinë e kyçjes. Të lutem kyçu përsëri." — natural, consistent with the existing "S'arritëm ta kontrollojmë qasjen tënde" | Pass | `dict.ts` diff |

## Fail-open hunt (beyond the 7 claimed)

Searched `src` for `catch {…}` / `return true` / "fail open" in auth, MFA, device, permission and rate-limit code.

- `device.ts verifyDeviceToken` — any error → `false`. Closed.
- `tenant.ts loadPathAccess` — any error → `CHECK_FAILED` → `/dashboard`. Closed (SEC-02 F).
- `ratelimit.ts` — fails closed (SEC-08). Closed.
- `verify-2fa/actions.ts` — factor list unreadable → error, not success. Closed.
- `auth/confirm/route.ts` — invalid link → `/login?confirm=failed`; `next` restricted to same-site paths. Closed.
- `settings/actions.ts getMfaStatus` — error → shows "2FA off". Display only (no gate depends on it); see D-5.
- No remaining fail-open path found in the gates themselves.

## Defects / notes

| ID | Sev | Finding | Owner |
|---|---|---|---|
| D-1 | P3 | `trustCurrentDevice` (`src/lib/device-trust.ts`) ignores the `insert` result (supabase-js returns `{ error }`, it doesn't throw), so `verifyDeviceCode` reports success even when the device row wasn't saved. The proxy now (correctly) treats a missing row / failed lookup as "not trusted", so the person is sent back to `/verify-device` after a "successful" code. Mostly pre-existing (a missing row already bounced before); recommend returning a boolean and showing "couldn't save this device, try again". | backend-engineer |
| D-2 | P3 | The new fail-closed branch in `login` calls `supabase.auth.signOut()` with the default scope, which is **global**: a transient MFA-check failure at sign-in also ends the user's sessions on other devices. Same default as the existing logout (`src/app/actions.ts:17`). Recommend `signOut({ scope: "local" })` here. | backend-engineer |
| D-3 | P3 | When the MFA check is "unknown" for a user **without** MFA, they land on `/verify-2fa`, which asks for an authenticator code; submitting gives "Nuk u gjet asnjë faktor i verifikuar." Only escape is "Dil" (or a reload once the check recovers). Transient and safe, but confusing; the page copy is also hard-coded Albanian, not through i18n (pre-existing). | frontend-engineer / product-designer |
| D-4 | P3 (latent) | Nav helpers `can()` in `src/components/nav/nav-links.tsx` and `bottom-nav.tsx` only know `"owner"` and sections; a future nav item for `/activity` would be hidden from managers (`allowSet.has("manager")` is always false). No nav item exists today, so no visible effect. | frontend-engineer |
| D-5 | P3 (out of scope) | `getMfaStatus` shows 2FA as "off" when the factor list can't be read. Display only. | backend-engineer |

Docs drift (for the orchestrator, not a code defect): `CLAUDE.md` §6 still says Next.js 14.2.15 / `middleware.ts`;
the repo is on Next.js 16.5.0 with `src/proxy.ts`.

No defects fixed by QA (all findings are P3 design/UX choices for the owners). QA added tests only:
`src/lib/sec04-06-fail-closed.qa.test.ts` (17 tests).

## Not verified

- **Build** (`npm run build`) — fails in this worktree because `next` is not installed in it (environment). Needs a
  build on the merged branch / CI.
- **Running app**: real sign-in with and without TOTP, with `DEVICE_TOKEN_SECRET` set, and the `/verify-2fa` ↔
  `/verify-device` screens in a browser (T14 is code inspection of the library, not a live sign-in).
- **Live database**: `trusted_devices` / `login_locations` tables and own-row policies exist live
  (present in `supabase/migrations/202612040000_baseline.sql:471-481, 1025-1049`; not checked live).
- **Database-level limit on `audit_log`**: any member can still read `audit_log` rows through the Supabase API
  directly (staff limits not in RLS, known issue #1 / SEC-01). SEC-06 closes the page, not the table.
- Phone width / dark mode of the toast on refusal — no running app.

## Verdict and risks

**Pass with known issues.** The 7 fail-open paths are fixed as claimed and each has a regression test; no redirect
loop found across `/verify-2fa`, `/verify-device`, `/login`, `/dashboard`, `/onboarding`, public `/s/` pages,
`/api/cron/` and `/auth/confirm`. The `manager` capability is role-only and cannot be switched on per person or by
role defaults. Main residual risk: the fail-closed MFA rule depends on the Supabase AAL read seeing the fresh
session at sign-in (confirmed in library source, not live) — do one real sign-in with and without 2-step login on a
preview deployment before release.
