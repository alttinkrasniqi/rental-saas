# ADR-0007: Business timezone

- **Status:** Accepted by the team (2026-12-04, Technical Lead under delegated authority) — takes effect when the founder gives the M1 go-ahead
- **History:** Proposed 2026-12-03 · revised 2026-12-04 per [decision pack §3](../founder-decisions-m1.md) (D17)
- **Milestone:** M2 (TIME-01); M1 uses an explicit interim (below)
- **Evidence class:** Confirmed by code inspection; server timezone `[assumption: UTC on Vercel]`

## In plain words
Times typed into the app are read using the *server's* clock, not Kosovo's, and the business's
timezone setting is saved but never used. If the server runs on UTC, a 09:00 pickup can show as 10:00
or 11:00, and a payment at 00:30 on 1 July can count in June's revenue. We will use **one helper** that
turns local time into a universal time and back using your business's timezone, and use it
everywhere — forms, reports, dashboard, emails and reminders. Existing rentals will be corrected once,
in a step you approve after it has been tested on a copy.

## Context
User-entered dates/times are parsed in server local time (`rentals/actions.ts:30-35`,
`s/[slug]/actions.ts:47-48`); `businesses.timezone` is saved but never read (`settings/actions.ts:180`);
`Europe/Tirane` is hard-coded in cron, activity and notify; maintenance-block matching slices UTC dates
(known-issues #41).

## Decision
1. One pure helper in `src/lib/time.ts` (zone-aware local ↔ UTC conversion, "today", day and month
   boundaries) using `businesses.timezone`; all actions, dashboard, cron, emails **and reports**
   (day/month revenue boundaries) use it. Tests run with `TZ=UTC` across both daylight-saving changes
   and around midnight.
2. **Stored value:** keep `Europe/Tirane` as the default stored zone, labelled "Kosovë / Shqipëri" as
   onboarding already does (`onboarding/page.tsx:50`). Kosovo's IANA zone is `Europe/Belgrade`; it and
   `Europe/Tirane` follow the same offsets and DST rules for all dates the product handles
   `[assumption: verify against the tz database during TIME-01]`.
3. **M1 interim:** every new M1 booking rule ("today/tomorrow", online date limits, maintenance-block
   days, hold display) uses `Europe/Tirane` explicitly — never the server clock.
4. **Historical data correction:** rentals and other timestamps entered so far were stored as if
   server time were local time, so they will appear shifted by 1–2 hours once displayed correctly.
   Plan: (a) a read-only script counts and characterises affected rows per business (which columns
   came from user-typed local times vs. real event times like `created_at`, which are already correct);
   (b) a one-time correction migration re-interprets only the user-typed columns, written per ADR-0002
   and tested on the scratch project, with before/after counts and a sample check; (c) the founder
   approves and applies it in the same release as the helper, so display and data change together.
   Rows created between helper release and correction must not be possible (same release).

## Consequences
Correct and testable; medium size across many files. Every new rental before TIME-01 adds history to
correct, which the correction step absorbs. Prerequisite for ADR-0004 (day counting).
