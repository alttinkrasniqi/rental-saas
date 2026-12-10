# Apply guide: BKG-03b, "the database itself stops double-booking a car that is out" (2026-12-10)

**For:** the founder · **Time needed:** about 5 minutes · **Backlog item:** BKG-03 step 3.11 ·
**Decisions:** ADR-0005, ADR-0002 · **Brief:** `docs/engineering/plans/BKG-03-brief.md`

You paste **one file** into Supabase and run **one check that only reads**. No customer, car, rental
or payment is changed.

## What it does, in plain words

Today the app already refuses to book a car that is out with no return date, but the database's own
safety net cannot see such rentals. This replaces the safety net so it can: a car out with no return
date is blocked until it comes back (or until the expected return date, if you entered one).
Back-to-back bookings stay allowed. Nothing changes for normal bookings with dates.

## Why it is safe

- The file first counts any clashes (your count was 0). If it ever finds one it **stops and changes nothing**, and tells you the number to send us.
- All-or-nothing: the old guard is dropped and the new one added in one step. Takes a moment.
- Safe to re-run. No app update is needed: the app already works with it (a refused double booking shows the existing friendly message).
- Rollback is a corrected migration from us, never "remove the guard".

## Steps

1. supabase.com -> your project -> **SQL Editor** -> **New query**.
2. Paste `supabase/migrations/202612101500_bkg03b_open_ended_guard.sql` -> **Run**.
   Expected: "Success". If it says **STOPPED**, send us the message; nothing was changed.
3. New query, paste `supabase/checks/202612101500_bkg03b_open_ended_guard.verify.sql` -> **Run**.
   Expected: **2 rows, both `ok` = true**.
4. Re-run the 7 fingerprint queries (F1-F7) and tell us they are done.

## Fingerprint

Relative to `expected/2026-12-10`: only F2 (the `rentals_no_overlap` definition) and F3 (its index
definition) change. Everything else is identical. See the `db-change-flow` skill.

## Not verified

- pgTAP `090_bkg03b_open_ended_guard.test.sql` (17 assertions) has not been run locally (no local database); CI must run it first.
