# ADR-0007: Business timezone

- **Status:** Proposed (2026-12-03, Technical Lead) — awaiting founder approval
- **Evidence class:** Confirmed by code inspection

## Context
User-entered dates/times are parsed in server local time (UTC on Vercel); `businesses.timezone` is never read; `Europe/Tirane` is hardcoded in cron, activity and notify.

## Decision
One pure helper in `src/lib/time.ts` (zone-aware conversion local ↔ UTC, day boundaries, "today") using `businesses.timezone`; all actions, reports, dashboard, cron and emails use it. Tests run with `TZ=UTC` across DST transitions and midnight. Kosovo = Europe/Belgrade, Albania = Europe/Tirane (same offsets today).
