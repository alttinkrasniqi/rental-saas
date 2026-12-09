# Apply guide: PAY-02, "who recorded this payment" (2026-12-10)

**For:** the founder · **Prepared by:** Backend Engineer · **Time needed:** about 5 minutes
(plus about 5 minutes for two fingerprint queries at the end) · **Backlog item:** PAY-02 (PR 3.9) ·
**Decisions:** ADR-0006 (money history is never deleted), ADR-0002 (how we apply database changes)

You will paste **one file** into Supabase and then run **one check that only reads**.
Nothing here changes any customer, car, rental, payment amount or team member, and **nobody's access
changes**.

---

## What it does, in plain words

From now on, every payment, refund, correction and deposit return/deduction remembers **which team
member recorded it**. The booking page then shows "Regjistruar nga Arta" under each line.

| What is added | What it is for |
|---|---|
| A "recorded by" field on **payments** | The database fills it automatically with the person who is logged in. Nobody types it. |
| The same field on **deposit movements** | Same, for deposit returns and deductions. |

**Payments recorded before today** show "Regjistruar nga —" (unknown): we do not guess who recorded
old money lines.

## Why it is safe

- **Additive only:** two new empty fields. Nothing is removed or changed; no guard rule is touched.
- **The app works with or without it:** the app update shows "—" until this file is applied, so the
  order does not matter. Recommended: apply this file first, then we merge the app.
- **Safe to re-run:** running it twice does nothing the second time.
- **All-or-nothing:** if anything fails, nothing is changed.
- **Instant:** no waiting, no downtime.
- **Tested** on a local stand-in test database (PGlite, a lightweight Postgres with simplified
  Supabase parts; re-run independently by QA on 2026-12-10): applied twice; 39 automatic checks of the
  new fields (owner, manager and agent each recorded as themselves; no login gives "unknown"; old
  lines untouched; deleting a login keeps the money line) passed; the existing 2,054 database checks
  still pass. The same checks must also be green on the real local Supabase in CI (`db.yml`) before
  you apply.

## ORDER

1. Apply this file (Step 1). If the phone-number change (BKG-02, file `202612101200_...`) is applied in
   the same sitting, apply **BKG-02 first, then this one** (number order).
2. Check it (Step 2).
3. Refresh two parts of the fingerprint (Step 4) — once, after all files of the sitting.
4. We merge the app update.

---

## Step 1: apply the file

1. Log in to **supabase.com** and open the MenaxhoRentin project.
2. Left menu → **SQL Editor** → **New query** (the "+" button).
3. Open the file on GitHub:
   https://github.com/alttinkrasniqi/rental-saas/blob/bkg01b-requests-server/supabase/migrations/202612101300_pay02_recorded_by.sql
   and click the **Copy raw file** button (two-squares icon, top right of the file). Paste into the
   empty query box (Ctrl+V). (After the PR is merged, the same file is also in your project folder
   under `supabase\migrations\`.)
4. Click **Run** (or Ctrl+Enter).

**Success looks like:** "Success. No rows returned".
Supabase should **not** show a "destructive operation" warning. If it does, click **Cancel** and tell us.

**If you see a red error:** open a new query, type `rollback;` and click Run. Nothing was changed.
Copy the error text (it contains no customer data) and send it to us.

## Step 2: check it (reads only)

New query, paste this and Run:

```sql
select c.table_name as item, c.data_type, c.is_nullable, c.column_default,
       pg_get_constraintdef(k.oid) as foreign_key
from information_schema.columns c
left join pg_constraint k
  on k.conrelid = format('public.%I', c.table_name)::regclass
 and k.conname = c.table_name || '_created_by_fkey'
where c.table_schema = 'public' and c.column_name = 'created_by'
  and c.table_name in ('payments', 'deposit_transactions')
order by c.table_name;
```

(The same query is saved in `supabase/checks/202612101300_pay02_recorded_by.verify.sql`.)

**Expected: exactly 2 rows:**

| item | data_type | is_nullable | column_default | foreign_key |
|---|---|---|---|---|
| deposit_transactions | uuid | YES | auth.uid() | FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL |
| payments | uuid | YES | auth.uid() | FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL |

Fewer rows, an empty `foreign_key`, or an error: tell us (nothing is broken; the app shows "—").

## Step 3: tell us

Send: the date you ran it, "Success" from step 1, and "2 rows as expected" from step 2.
We add the line to the log in `docs/engineering/database.md`.

## Step 4: refresh the database "fingerprint" (two parts)

This file changes two parts of the fingerprint: the columns (**F1**) and the rules between tables
(**F2**). Run **only F1 and F2** (each from its `-- >>> Fn START` line to its `-- <<< Fn END` line in
`supabase/checks/fingerprint.sql`), as in [the fingerprint guide](FND-01-capture-fingerprint.md).

Check the last row of each. The numbers are **relative to the last capture (2026-12-09b)**:

| File | Last row starts with | This file alone | Last time |
|---|---|---|---|
| F1 | `~END F1` | `rows=331` | 329 (**+2**: the two "recorded by" fields) |
| F2 | `~END F2` | `rows=100` | 98 (**+2**: their links to the login table) |

**If BKG-02 was applied in the same sitting:** add BKG-02's own "+N" (from its guide) on top, for
example F1 = 329 + 2 + BKG-02's F1 change. If BKG-02 also changes F3–F7, capture those too, as its
guide says. A different number: send it anyway and tell us.

Save them as `F1.csv`, `F2.csv` in a new folder outside the project and tell us which folder.
**What we do with it:** a new dated folder next to `2026-12-09b`, F3–F7 copied unchanged (this file
does not touch them; local test confirmed), check each new file is the old one plus exactly the rows
above, and point the checker at the new folder.

## If something looks wrong later

The app shows "—" whenever the field is missing, so going back to the previous app version is enough;
the fields can stay. Removing them would erase who recorded which payment, so we only do that
**before anyone has used it** (we would send you the statement; don't run it on your own):

```sql
begin;
alter table public.payments drop column if exists created_by;
alter table public.deposit_transactions drop column if exists created_by;
commit;
```
