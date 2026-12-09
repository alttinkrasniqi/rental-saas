# QA report: BKG-01b + BKG-02 — online requests in the app, phone rule fix (PRs 3.13 + 3.14)

- **Date:** 2026-12-10 · **QA:** Teuta (qa-engineer) · **Branch:** `bkg01b-requests-server` (backend 82898c3, 465ef3f,
  d4e3cd3; frontend 93254b3, 1fa79f0), QA commit `98b02a3` on top
- **Read:** PDR-0007 incl. founder addendum (F1), M1-step3-plan rows 3.13–3.15 and §4.3, BKG-01a QA report, runbook
  `docs/engineering/runbooks/2026-12-10-BKG-02-normalize-phone.md`, mockup `docs/design/mockups/M1-03-online-requests.html`,
  the five commit messages (handoff), `git diff origin/main...HEAD` (54 files).
- **Scope:** public request path (`s/[slug]/actions.ts`, `page.tsx`, `booking-app.tsx`), `phone.ts` + migration
  `202612101200_bkg02_normalize_phone.sql` (+ verify script, pgTAP 062), `local-time.ts`, `request-ip.ts`,
  `booking-requests(.server).ts`, Requests screen and actions, release / block / unblock, hold settings, walk-in flow,
  nav badge, export.
- **Verdict: Pass with known issues.** No P0/P1/P2. One P3 defect fixed by QA (pasted phone numbers refused). Six P3
  items open (copy, a missing conflict sheet, dashboard card, diaspora phone numbers, rental edit over a hold). Live
  database, the Vercel preview and real concurrency **not verified**.

## Environment

Windows 10, Node 24, Vitest 4.1.12; PGlite 0.3.16 (Postgres 17 in-process) with Supabase stand-ins and a minimal pgTAP
shim (scratch harness `bkg01a-harness.mjs`, not committed). No Docker, no Supabase CLI, no live database, no running
app, no browser. `next build` with placeholder public env only.

## Gates (run by QA)

| Gate | Command | Result |
|---|---|---|
| Unit tests (branch as handed over) | `npx vitest run` ×3 | 49 files, **1543 passed, 7 expected fail**, all three runs |
| Same, other server zones | `TZ=UTC / America/New_York / Pacific/Kiritimati / Europe/Tirane npx vitest run` | identical, all green |
| Unit tests (after QA commit) | `npx vitest run` ×3, plus `TZ=America/New_York` | 50 files, **1568 passed, 7 expected fail** |
| Action guard | `node scripts/check-authorize.mjs --strict` | 103 entry points: ok 89, exempt 15, **missing 0, mismatch 0** |
| No financial delete | `node scripts/check-no-financial-delete.mjs` | OK (315 files) |
| Merge markers | `node scripts/check-merge-markers.mjs` | OK |
| Test-seed personal data | `node scripts/db/check-test-seed.mjs` | OK (16 files, synthetic only) |
| DB tests (PGlite) | harness, all files | 001 3/3 · 010 972/972 · 020 45/45 · 030 19/19 · 040 735/735 · 050 67/67 · 060 163/163 · 061 50/50 · **062 6/6** (2,060) |
| Phone parity fuzz | `phone-fuzz.mjs` (scratch): `normalizePhone` vs SQL `normalize_phone` on generated input | **30,429 inputs, 0 mismatches, 0 non-idempotent** (8,025 valid) |
| Fingerprint delta | `bkg01a-fp.mjs` without vs with `202612101200`, `--twice` | F1–F4, F6, F7 byte-identical; F5 same row count, **only the `normalize_phone` row differs**; applied twice without error. (PGlite F5 has 22 rows because live-only functions are absent; live expected 39 → stays 39, as the runbook says) |
| Verify script | harness `--sql` with `202612101200_…verify.sql` | 6 rows, all `true`; with one row stored under the old rule, row 05 turns `false` (the check works) |
| Mutation check | 5 weakening edits, one at a time, then `git checkout` | all caught: email before the ok-check (9 fail), walk-in ignores the car (2), public page shows ended holds (2), limit 10/h (2), no fail-closed on missing IP key (2) |
| Build | `npm run build` (Turbopack) | **fails for environment reasons**: the worktree's `node_modules` is a link outside the worktree root ("Could not find next/package.json") |
| Build | `npx next build --webpack`, placeholder public env | **succeeds**; `/requests` route present |
| Typecheck | `npx tsc --noEmit` | 16 errors, **all pre-existing** (git blame: none on lines of this branch; no new duplicate dict keys) |
| Lint (touched files) | `npx eslint …` | 7 errors / 3 warnings, pre-existing patterns (setState in effect, `Date.now` in render) — lint is report-only in CI |

## Test cases

`B` = implementer's `bkg01b-requests.test.ts` / `request-ui.test.ts` / `phone.test.ts`; `Q` = QA file
`src/lib/bkg01b-02.qa.test.ts` (25 tests). Status = confirmed by test unless noted.

| ID | Area | Check | Evidence | Status |
|---|---|---|---|---|
| T1 | Public | Stores a booking request via `create_online_request` only — no rental, no client, promo **not** counted (#87); PRC-00 quote passed unchanged | B "held: stores a request…" (`fnCalls = [create_online_request]`, `used_count 0`, `p_quote` = server quote) | Pass |
| T2 | Time #13 | 09:00 / 18:00 read on the Tirane clock for **every day 2026–2028**, incl. the four DST Sundays; hold end across both DST changes reads "nesër në 10:00" | Q "QA-T1 …" (2,192 days × 2 times) | Pass |
| T3 | Time | "Today" = Tirane day: 00:30 Tirane (23:30 UTC) → next UTC day is `too_soon`; 23:59 Tirane → accepted; summer offset; leap-day 12-month limit | Q "QA-T2 …" | Pass |
| T4 | Limits | 3/hour + 6/day per business + IP hash; refused when the limiter refuses or errors; refused when no hash key at all (missing env) | B "per-IP limit…", "limit … reached", "no key…"; `ratelimit.ts` fails closed (code inspection) | Pass |
| T5 | Privacy | IP never in clear in rpc args or limiter keys; **no IP, hash, name, phone or email in any log line** on DB error, limiter refusal, owner-email failure, missing key | Q "QA-T3 …" (spies on console.error/warn/log/info) | Pass |
| T6 | Limits | Visitor with unknown IP: still limited (one shared "unknown" bucket per business — safe side); no hash stored | Q "QA-T4" | Pass |
| T7 | Copy | Every refusal code has Albanian + English text; DB codes map to site codes (unknown → `failed`); same customer again → "already sent" info; blocked number refused politely without saying "blocked"; no "e rezervova" | B "every public code…", "database codes map…", "blocked phone…"; code inspection of `create_online_request` codes vs `publicCodeForDb` (all 15 covered) | Pass |
| T8 | Public page | Live holds sent as car + dates only (no name/phone/email/request id); expired, released and other-business holds not sent | B "live hold shown…"; Q "QA-T8" | Pass |
| T9 | Phone | `phone.ts` ↔ `normalize_phone` parity: shared fixture (40 cases, both sides), drift test on the pgTAP copy, 30k-input fuzz | B `phone.test.ts`; pgTAP 062; fuzz above | Pass |
| T10 | Phone | Kosovo with/without 0, +383/00383, trunk 0 → one key; Albanian 06x/6x/+355 → one key; invalid inputs null | fixture + 061 Q2 flipped | Pass (rule limits: D-5) |
| T11 | Phone | Existing stored keys: verify rows 05/06 detect any row that would read differently | verify script run (clean = true; seeded old-rule row = false) | Pass (live counts **not verified**) |
| T12 | Phone | Pasted number with invisible marks / non-breaking spaces | Q "QA-T5" | **Defect D-1 — fixed by QA** |
| T13 | Approve | `authorize('requests.decide')` + `assertOwns` + DB function; email **only on ok:true**; second click `already_handled`, no second email (#42); all DB conflict codes → message, no email | B "Requests: approve…" | Pass |
| T14 | Approve | Override needs `pricing.override` + reason (≤ 500); sending the quoted total itself is not an override; bad totals refused before the DB; email failure doesn't undo approval (`emailSent=false`) | B "price override…"; Q "QA-T7" | Pass |
| T15 | Decide | Decline never deletes; release only on live holds; block = owner/manager, holds end; unblock keeps the row; foreign ids `not_found`; staff with switch off `forbidden`, no DB call | B "decline / release / block / unblock" | Pass |
| T16 | UI codes | `already_handled` / `already_blocked` are info toasts, not errors; dialog closes and list refreshes | `request-ui.test.ts` "action answer → toast"; code inspection of `run()` | Pass |
| T17 | Walk-in | Warning first (nothing saved, code not used); confirmed → rental saved, then each overlapping hold declined as walk-in in its **own** call; fails closed on read error | B "walk-in over a live hold" | Pass |
| T18 | Walk-in | Declines **only** holds overlapping the new rental on the **same car**; works for staff without `requests.decide`; stale confirmation (hold ran out) declines nothing | Q "QA-T6" | Pass |
| T19 | Legacy | Old unapproved online rentals: approve/decline still work; shown under "Kërkesa të vjetra" | B "legacy path…" | Pass |
| T20 | Nav | Badge = pending/expired requests + old online rentals, both filtered by `business_id`; RLS-scoped | code inspection `(app)/layout.tsx` | Pass (by inspection) |
| T21 | Buttons | Without `requests.decide`: lock line, call/WhatsApp only; agent with it: approve/decline/release, no block/override; manager+: block | `request-ui.test.ts` "permission-gated buttons" | Pass (display; server re-checks — T15) |
| T22 | Countdown | h/min text, urgent under 1 h, never "0 min", turns "Afati skadoi" without reload, ticks every 30 s and on focus; server time for first render | `request-ui.test.ts` "hold countdown badge"; code inspection | Pass |
| T23 | Settings | 2/6/12/24 h, cap 1–10; owner/manager only; only the two columns, only `ctx.businessId` (admin client justified: businesses UPDATE is owner-only, #61) | B "Settings: hold length and cap" | Pass |
| T24 | Export | `booking_requests` (all live columns except `client_ip_hash`) and `blocked_phones` (no hash/IP column) included; export route is `authorize("owner")` | B export-tables tests; Q "QA-T9"; `export/route.ts:25` | Pass |
| T25 | i18n | Every `t("…")` literal in the 15 changed back-office files, every action message, badge and no-hold key exists in `SQ`; public keys exist in both languages; no hardcoded English JSX text | scratch vitest scan (removed after run) + grep | Pass (one pre-existing missing key, see Notes) |
| T26 | UI rules | 44 px targets (`min-h-11`/`h-11`) on all new buttons/links; no `bg-white`/`gray-*`/raw hex in new back-office files; dark variants present | grep | Pass (status colours use amber/emerald/rose/sky like existing badges) |
| T27 | Build | Production build compiles all routes | `next build --webpack` | Pass (Turbopack: env failure) |

## Defects

| ID | Sev | Finding | Repro / evidence | Owner | Status |
|---|---|---|---|---|---|
| D-1 | P3 | A phone number copied from a phone's contacts (iOS adds invisible direction marks "‪…‬"; some keyboards add non-breaking spaces) was refused on the public form as "Numri i telefonit nuk duket i saktë" — the customer had to retype it | Q "QA-T5" failed before the fix | QA | **Fixed** `98b02a3`: `cleanTypedPhone()` in `phone.ts` (outside the parity rule); the public action checks and sends the cleaned text |
| D-2 | P3 | Approval conflict: mockup 2c / PDR-0007 rule 8 ("another free car with price difference, decline with WhatsApp, call; show the conflicting dates") is not built — the approver gets an error toast and the sheet stays open | code inspection `requests-board.tsx` `run()` | Frontend | Open — follow-up; the owner can still decline and WhatsApp from the card |
| D-3 | P3 | Dashboard "Online bookings" card lists only online **rentals**; new requests never appear there (the nav badge and the Rentals page link do show them) | `dashboard/page.tsx:127-130` | Frontend | Open |
| D-4 | P3 | Copy: settings and the no-hold note say "cars" held although the cap counts **holds** (BKG-01a D-3 asked for "holds"); car card heading "Rezervo këtë makinë" above a *request* form; unused public keys `confirmReservation` / `reservationReceived` / `weReserved` still say "reserved"; "{n} të vendosurat e fundit" reads awkwardly; when the limiter itself errors the visitor reads "Keni dërguar shumë kërkesa" | `dict.ts`, `s/[slug]/i18n.ts`, `booking-requests.ts` | Designer | Open |
| D-5 | P3 | Phone rule: any number with a leading 0 that is not 9 digits (Kosovo) or 10 digits 06… (Albanian mobile) is given +383 — a diaspora customer typing a Swiss `079 …` or German `015…` number locally gets a wrong-country key, so the office's WhatsApp/call link goes to a +383 number. **Same as before this branch** (old `waNumber`), not a regression | fuzz / code inspection `phone.ts` rule 3 | Backend | Open — recommend: such numbers → invalid ("Shkruajeni me prefiks"), changed in `phone.ts` and SQL together (parity fixture) |
| D-6 | P3 | Only *new* office bookings warn about and decline a live hold; editing/extending an existing rental onto held dates does neither. Effect: the hold stays visible; approval later refuses with `car_booked` (DB re-check), public site already shows the car taken | code inspection `rentals/actions.ts` (createRental only) | Frontend + Backend | Open — low impact |

Cosmetic fix by QA in the same commit: missing space between two props in `(app)/layout.tsx` (`badges={bottomBadges}allowed=…`).

## Judgement on the frontend's open decisions

1. **WhatsApp no longer opens by itself after sending** — agree. Mockup 1a and PDR-0007 require the customer to see
   until when the car is held; the old auto-jump hid it. Risk: fewer customers will ping the owner on WhatsApp, so the
   owner relies on the email alert + badge — and `notifyNewBooking` is silently skipped when the business has no email.
   Recommend: make sure every pilot business has an email set. Not blocking.
2. **Hold settings under Settings, not the Website page (mockup 5b)** — agree: it's an owner/manager safeguard, the
   action is `manager`-guarded, and Requests links straight to it (`/settings#online-requests`).
3. **Walk-in customer on the rental page found by a heuristic** (same car, declined as walk-in after the rental was
   created, overlapping dates) — acceptable: display only (WhatsApp/call buttons), nothing is changed; the actual
   declines are decided by `liveHoldsOverlapping` on the server and are limited to the same car and overlapping dates
   (T18). Worst case: one extra web customer from another walk-in on the same car is listed, only on the page right
   after saving.

## Not verified

- **Live database:** applying `202612101200`, verify script rows 05/06 on real data, F5 `rows=39` — founder's run per runbook.
- **Real pgTAP** (`supabase test db`) — shim only; CI `db.yml` is the gate.
- **Concurrency:** two simultaneous public requests → one hold (AC4), two approvers at once — needs two connections.
- **Running app / Vercel preview:** rendering, countdown ticking, dialogs, 360 px layout, dark mode, keyboard, real
  `x-forwarded-for` on Vercel, real emails, the CSV export download.
- **`REQUEST_IP_HASH_SECRET`** presence on Vercel (without it the key is derived from the service key — works, but set it).

## Notes (pre-existing, not from this branch)

- `rental-form.tsx` uses `t("Email (for the confirmation)")`, which has no Albanian entry (on `main` since commit `d1965d2`).
- 16 `tsc` errors (duplicate dict keys, `s/[slug]/layout.tsx`) and the lint findings above exist on `main`.
- Merge order: `pay02-recorded-by` (PR 3.9) is not on `main` yet; whichever of the two merges second must rebase and
  re-check the fingerprint folder and pinned policy counts.

## Verdict and risks

**Pass with known issues.** Safe to merge after the founder has applied `202612101200` and the verify script shows
6 × `true` (runbook order). The customer path never writes rentals/clients or counts a code, time is read in Tirane
on every day incl. DST, the IP limit fails closed and nothing personal reaches the logs, and every back-office action
goes through `authorize` plus a database function. Open items are P3 and can follow in M1.

**Check by eye on the Vercel preview:** public site at 360 px — held car shows its dates as taken, confirmation with
the hold time "(ora lokale)", today → "Për sot, na thirrni" card, > 30 days → contact card, WhatsApp prefill text;
Requests — countdown, "Afati skadoi" without reload, approve (keep / change price) / decline / release / block sheets,
staff lock line, History WhatsApp, dark mode; new rental over a held car → warning → "Rezervo dhe refuzo kërkesën
online" → rental page WhatsApp card; Settings hold section (manager can save, staff read-only); Export includes
"Kërkesat online" and "Numrat e bllokuar" without `client_ip_hash`.
