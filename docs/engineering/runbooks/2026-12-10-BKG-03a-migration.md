# Apply guide: BKG-03a, "a car on an open-ended rental stays blocked" (2026-12-10)

**For:** the founder · **Prepared by:** Backend Engineer · **Time needed:** about 5 minutes ·
**Backlog item:** BKG-03a (PR 3.10) · **Decisions:** ADR-0005, ADR-0002 · **Brief:** `docs/engineering/plans/BKG-03-brief.md`

You paste **one file** into Supabase and run **one check that only reads**. No customer, car, rental
or payment is changed.

## What it does, in plain words

- Adds an **optional "expected return" date** to rentals (empty for every existing rental) and a
  rule that it must be after the pickup.
- Makes the two online-request checks respect it: a car on an open-ended rental is blocked **until its
  expected return**, or **until it is returned** when there is none (exactly like today).
- It does **not** touch the double-booking guard (`rentals_no_overlap`). That is step 3.11, later.

## Why it is safe

- Additive: one empty column and one rule that every existing row passes.
- Safe to re-run; all-or-nothing; instant.
- **ORDER MATTERS: apply this file BEFORE the app update is deployed.** The new office screens write the
  expected return; before this file exists, saving a flexible rental *with* an expected return fails
  (without one it works). Reading is safe in either order.
- Rollback: reverting the app is enough; the column can stay. Details in the file header.

## Steps

1. supabase.com -> your project -> **SQL Editor** -> **New query**.
2. Paste `supabase/migrations/202612101400_bkg03a_expected_return.sql` (Copy raw file on GitHub) -> **Run**.
   Expected: "Success. No rows returned".
3. New query, paste `supabase/checks/202612101400_bkg03a_expected_return.verify.sql` -> **Run**.
   Expected: **3 rows, every `ok` = true**. If any is `false`, stop and send us the three rows.
4. Tell us it is done. We then merge the app update and QA checks it against the real database.

## Fingerprint (once, after the whole sitting)

Relative to `expected/2026-12-09c`: F1 +1 row (`rentals.expected_return_at`), F2 +1 row
(`rentals_expected_return_after_pickup`), F5 two function definitions change (same names), F3/F4/F6/F7
unchanged. A new capture goes to `expected/<date>/` and `EXPECTED_DIR` moves.

## Before step 3.11 (later, not now)

Run the read-only count in section 5 of `BKG-03-brief.md` after this file is applied; it must show
`clashing_pairs = 0`.

## Not verified

- The pgTAP file `supabase/tests/database/080_bkg03a_expected_return.test.sql` was written but **not run**
  by Backend (no local database in this session); it must be green in CI (`db.yml`) / by QA first.
