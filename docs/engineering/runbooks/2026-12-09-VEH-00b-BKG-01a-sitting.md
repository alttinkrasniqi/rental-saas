# Apply guide: one sitting for VEH-00b + BKG-01a (2026-12-09)

**For:** the founder · **Prepared by:** Backend Engineer · **Time needed:** about 20 minutes, plus
about 20 minutes for six fingerprint queries at the end · **Backlog items:** VEH-00 part b (PR 3.8)
and BKG-01 part a (PR 3.12), shipped as **one pull request** (branch `veh00b-rental-functions`)

You will paste **two files** into Supabase, each followed by **one check that only reads**, and
then capture **six parts of the fingerprint once**. Nothing here changes any customer, car, rental,
payment or team member.

What each file does, in plain words, and why it is safe:
- **File 1, VEH-00b:** handing over a car, returning a car and counting a discount code go through
  small protected steps inside the database. Details: [VEH-00b guide](2026-12-09-VEH-00b-migration.md).
- **File 2, BKG-01a:** prepares online requests with a short hold that ends by itself, your
  safeguards against fake requests (2 holds per phone, at most 3 cars held at once, blocked
  numbers), and approve / decline inside the database. Nothing uses it until the next step (PR 3.13).
  Details: [BKG-01a guide](2026-12-09-BKG-01a-migration.md).

Both are **additive** (they add, they don't change or remove anything), safe to re-run,
all-or-nothing and instant.

## ORDER (important)

1. Wait for our message that the pull request's automatic database run on GitHub is green.
2. **File 1 (VEH-00b)**, then its check (step 1–2 below).
3. **File 2 (BKG-01a)**, then its check (step 3–4).
4. The fingerprint, **once**, at the end (step 5).
5. Tell us (step 6). **The pull request is merged only after you have applied both files and we
   have committed your new fingerprint.** Merging earlier would break handover, return and
   discount codes in the app, because the app update in this pull request needs File 1.

If File 1 fails, **stop** and tell us; don't apply File 2. If File 2 fails after File 1 succeeded,
that's fine: File 1 stays, nothing of File 2 is kept; tell us.

For each file: if you see a red error, open a new query, type `rollback;`, click Run, and send us
the error text (it contains no customer data). Supabase should **not** show a "destructive
operation" warning; if it does, click **Cancel** and tell us.

---

## Step 1: File 1, VEH-00b

1. supabase.com → the MenaxhoRentin project → **SQL Editor** → **New query** ("+").
2. Open
   https://github.com/alttinkrasniqi/rental-saas/blob/veh00b-rental-functions/supabase/migrations/202612091200_veh00b_rental_functions.sql
   and click **Copy raw file** (two-squares icon, top right). Paste into the empty query (Ctrl+V).
3. Click **Run**. **Success looks like:** "Success. No rows returned".

## Step 2: check File 1 (reads only)

New query, paste the content of
https://github.com/alttinkrasniqi/rental-saas/blob/veh00b-rental-functions/supabase/checks/202612091200_veh00b_rental_functions.verify.sql
(**Copy raw file**) and Run. **Expected: exactly 3 rows:**

| item | present | authenticated_exec | anon_exec | service_exec |
|---|---|---|---|---|
| record_handover | true | true | false | false |
| record_return | true | true | false | false |
| use_promo_code | true | true | false | true |

## Step 3: File 2, BKG-01a

1. **New query** ("+").
2. Open
   https://github.com/alttinkrasniqi/rental-saas/blob/veh00b-rental-functions/supabase/migrations/202612091300_bkg01a_booking_requests.sql
   and click **Copy raw file**. Paste into the empty query.
3. Click **Run**. **Success looks like:** "Success. No rows returned".

## Step 4: check File 2 (reads only)

New query, paste the content of
https://github.com/alttinkrasniqi/rental-saas/blob/veh00b-rental-functions/supabase/checks/202612091300_bkg01a_booking_requests.verify.sql
(**Copy raw file**) and Run. **Expected: exactly 13 rows, and `ok` is `true` on every row**
(01 … 13; the full list is in the [BKG-01a guide](2026-12-09-BKG-01a-migration.md), step 2).

## Step 5: refresh the fingerprint once (F1 to F6; F7 does not change)

1. Do the steps in [the fingerprint guide](FND-01-capture-fingerprint.md) **for F1, F2, F3, F4, F5
   and F6** (each from its `-- >>> Fn START` line to its `-- <<< Fn END` line in
   `supabase/checks/fingerprint.sql`; take the file from GitHub, main branch), one new query each.
2. Check the last row of each. These counts are for **both files applied** since the 2026-12-09
   capture (our local rebuild with both files gives exactly these numbers):

   | File | Last row starts with | Count it should show | 2026-12-09 | Added by VEH-00b | Added by BKG-01a |
   |---|---|---|---|---|---|
   | F1 | `~END F1` | `rows=329` | 288 | 0 | +41 |
   | F2 | `~END F2` | `rows=98` | 69 | 0 | +29 |
   | F3 | `~END F3` | `rows=62` | 55 | 0 | +7 |
   | F4 | `~END F4` | `rows=51` | 49 | 0 | +2 |
   | F5 | `~END F5` | `rows=39` | 23 | +3 | +13 |
   | F6 | `~END F6` | `rows=52` | 35 | +3 | +14 |

   A different number: send it anyway and tell us.
3. Save them as `F1.csv` … `F6.csv` in a new folder outside the project and tell us which folder.

**What we do with it:** we put your six files in a new dated folder next to the 2026-12-09 capture,
copy F7 unchanged from it, check that each file is the old one plus exactly the rows above (112 in
total), point the checker at the new folder and commit that to the pull request. Until then the
checker shows these 112 rows as "new". That is expected and does not affect the live app.

## Step 6: tell us

Send: the date, "Success" for both files, "3 rows as expected" (File 1), "13 rows, all true"
(File 2), and the folder with F1–F6. We log both files in `docs/engineering/database.md`, commit the
new fingerprint, and only then merge the pull request.

## If something looks wrong later

The way back for each file is in its own guide ([VEH-00b](2026-12-09-VEH-00b-migration.md),
[BKG-01a](2026-12-09-BKG-01a-migration.md)). We would send you the statement; don't run it on your own.
