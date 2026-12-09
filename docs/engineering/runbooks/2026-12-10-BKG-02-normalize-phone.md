# Apply guide: BKG-02, reading phone numbers the way people type them (2026-12-10)

**For:** the founder · **Prepared by:** Backend Engineer · **Time needed:** about 5 minutes
(plus about 5 minutes for one fingerprint query at the end) · **Backlog items:** BKG-02 / BKG-01b
(PRs 3.13 + 3.14) · **Decision:** PDR-0007 (online requests: a short hold, with limits per phone
number) · **Fixes:** known issue #94 (and the database half of #57)

You will paste **one small file** into Supabase and then run **one check that only reads**.
Nothing here changes any customer, car, rental, payment or team member.

**ORDER: apply this BEFORE we merge the app update** (branch `bkg01b-requests-server`). The new
Requests screen and website rely on the corrected rule.

---

## What it does, in plain words

The database turns every phone number into one standard form ("+383 44 …") so it can tell that
"044 123 456", "+383 44 123 456" and "00383 44 123 456" are the same customer. That is how the
"at most 2 held cars per phone number" limit, "block this number" and "reuse the existing client"
work.

The version installed yesterday got two common ways of typing wrong:

| Typed by the customer | Yesterday's reading | Correct reading (this file) |
|---|---|---|
| A Kosovo number **without the first 0** (e.g. 8 digits "4x xxx xxx") | a foreign number (wrong country) | Kosovo, +383 |
| An Albanian mobile typed locally ("06x xxx xxxx") | Kosovo (+383) — WhatsApp would fail | Albania, +355 |
| A mobile from Albania without the first 0 ("6x xxx xxxx") | a foreign number | Albania, +355 |

Everything else ("+…", "00…", Kosovo numbers with the 0) reads exactly as before. The app uses the
**same rule** (`src/lib/phone.ts`); a test makes sure the two can never disagree.

One limit, on purpose: an Albanian **landline** typed locally (starting 04…, 05…) is read as Kosovo;
such customers need to type +355. Mobiles, which is what customers use, are read correctly.

## Why it is safe

- **Replaces one function**, nothing else: no table, no guard rule, no permission changes.
- **No stored data changes meaning:** the online-request tables are new and have been used only by
  tests until this update; step 2 confirms it (rows 05 and 06).
- **Safe to re-run**, **all-or-nothing**, **instant**.
- **Tested** on a local test database: applied twice; 40 typing variants give the expected result in
  the database and in the app; all 2,060 existing database checks still pass.

---

## Step 1: apply the file

1. Log in to **supabase.com** and open the MenaxhoRentin project.
2. Left menu → **SQL Editor** → **New query** (the "+" button).
3. Open the file on GitHub:
   https://github.com/alttinkrasniqi/rental-saas/blob/bkg01b-requests-server/supabase/migrations/202612101200_bkg02_normalize_phone.sql
   and click the **Copy raw file** button (two-squares icon, top right of the file). Paste into the
   empty query box (Ctrl+V). (After the PR is merged, the same file is also in your project folder
   under `supabase\migrations\`.)
4. Click **Run** (or Ctrl+Enter).

**Success looks like:** "Success. No rows returned".
Supabase should **not** show a "destructive operation" warning. If it does, click **Cancel** and tell us.

**If you see a red error:** open a new query, type `rollback;` and click Run. Nothing was changed.
Copy the error text (it contains no customer data) and send it to us.

## Step 2: check it (reads only)

New query. Open
https://github.com/alttinkrasniqi/rental-saas/blob/bkg01b-requests-server/supabase/checks/202612101200_bkg02_normalize_phone.verify.sql,
click **Copy raw file**, paste, Run.

**Expected: exactly 6 rows, and `ok` is `true` on every row:**

| item | ok |
|---|---|
| 01 Kosovo number typed without its 0 now gets +383 | true |
| 02 Albanian mobile typed locally (06x) now gets +355 | true |
| 03 international spellings unchanged (+ / 00 / trunk 0) | true |
| 04 still only for team members and the website server (not anon) | true |
| 05 stored request keys still match the rule (expected: no rows differ) | true |
| 06 stored blocked numbers still match the rule (expected: no rows differ) | true |

A `false` on 05 or 06 means a stored number would now read differently: nothing is broken, but
tell us before we merge the app update.

## Step 3: tell us

Send: the date you ran it, "Success" from step 1, and "6 rows, all ok" from step 2.
We add the line to the log in `docs/engineering/database.md`.

## Step 4: refresh the database "fingerprint" (one part only: F5)

This file changes only the text of one function, so only the functions part (**F5**) changes.

1. Do the steps in [the fingerprint guide](FND-01-capture-fingerprint.md) **for F5 only** (from its
   `-- >>> F5 START` line to its `-- <<< F5 END` line in `supabase/checks/fingerprint.sql`).
2. The last row starts with `~END F5` and should show **`rows=39` — the same as last time**
   (one function changed, none added).
3. Save it as `F5.csv` in a new folder outside the project and tell us which folder.

**What we do with it:** a new dated folder with your F5 plus F1–F4, F6, F7 copied unchanged from
`expected/2026-12-09b`; we check that exactly one row (`normalize_phone`) differs, and point the
checker at the new folder. Until then the checker shows that one row as changed on the pull request.

## If something looks wrong later

To go back to yesterday's rule (only before the app update stores real requests), we would send you
the old function text from `202612091300_bkg01a_booking_requests.sql`; don't run anything on your own.
After the app update is live, any fix comes as a new numbered file.
