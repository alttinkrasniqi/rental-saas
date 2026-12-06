# Apply guide: DAT-01 2b, "cancel and void" notes in the database (2026-12-06)

**For:** the founder · **Prepared by:** Backend Engineer · **Time needed:** about 10 minutes
(plus about 5 minutes for one fingerprint query at the end) · **Backlog item:** DAT-01 part 2b ·
**Decision:** ADR-0006 (money history is never deleted)

You will paste **one small file** into Supabase and then run **one check that only reads**.
Nothing here deletes or changes any customer, rental, payment, expense or fine.

---

## What it does, in plain words

Today an expense or a traffic fine can only be **deleted**, and then it is gone for good. With the next
app update you will **cancel ("Anulo")** it instead: it stays in your records, marked as cancelled with
who did it, when and why, and it stops counting in your totals and reports.

For that, the database needs a few empty "notes" fields:

| Where | New fields | Used for |
|---|---|---|
| Rentals | reason, who, when it was cancelled | The cancel reason is saved on the booking itself (today it is only in the Activity log) |
| Expenses | when, who, reason it was cancelled | "Anulo shpenzimin" |
| Traffic fines | when, who, reason it was cancelled | "Anulo gjobën" |

## Why it is safe

- **Additive only:** it adds 9 empty fields. It removes and changes nothing; existing rows stay exactly as they are.
- **Harmless to the app you run today:** the current app doesn't know about these fields and ignores them.
- **Safe to re-run:** running it twice does nothing the second time.
- **All-or-nothing:** if anything fails, nothing is changed.
- **Instant:** no waiting, no downtime.
- Tested on a local test database: applied twice, check returned the 9 expected rows.

## ORDER (important)

1. **First** apply this database file (this guide).
2. **Then** we merge and deploy the app update (the "Anulo" buttons).

If the app went live first, these would fail with "That didn't work" until this file is applied
(nothing would be lost, but they wouldn't work): **cancelling a booking**, **declining an online
request**, and cancelling an expense or fine. The Expenses, Fines and Profit pages and the dashboard
would still open and show correct totals. (Checked by QA, 2026-12-06.)

---

## Step 1: apply the file

1. Log in to **supabase.com** and open the MenaxhoRentin project.
2. Left menu → **SQL Editor** → **New query** (the "+" button).
3. Open `F:\projects\rental-saas\rental-saas\supabase\migrations\202612061200_financial_cancel_void_metadata.sql`
   with Notepad, select everything (Ctrl+A), copy (Ctrl+C), paste into the empty query box (Ctrl+V).
4. Click **Run** (or Ctrl+Enter).

**Success looks like:** "Success. No rows returned".
Supabase should **not** show a "destructive operation" warning. If it does, click **Cancel** and tell us.

**If you see a red error:** open a new query, type `rollback;` and click Run. Nothing was changed.
Copy the error text (it contains no customer data) and send it to us.

## Step 2: check it (reads only)

New query, paste this and Run:

```sql
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and (   (table_name = 'rentals'
           and column_name in ('cancel_reason', 'cancelled_by', 'cancelled_at'))
       or (table_name in ('expenses', 'traffic_fines')
           and column_name in ('voided_at', 'voided_by', 'void_reason')))
order by table_name, column_name;
```

(The same query is saved in `supabase/checks/202612061200_financial_cancel_void_metadata.verify.sql`.)

**Expected: exactly 9 rows**, every `is_nullable` = `YES`, every `column_default` empty:

| table_name | column_name | data_type |
|---|---|---|
| expenses | void_reason | text |
| expenses | voided_at | timestamp with time zone |
| expenses | voided_by | uuid |
| rentals | cancel_reason | text |
| rentals | cancelled_at | timestamp with time zone |
| rentals | cancelled_by | uuid |
| traffic_fines | void_reason | text |
| traffic_fines | voided_at | timestamp with time zone |
| traffic_fines | voided_by | uuid |

Fewer than 9 rows means it was not applied: tell us.

## Step 3: tell us

Send: the date you ran it, "Success" from step 1, and the number of rows from step 2 (9). We add the
line to the log in `docs/engineering/database.md` and then merge the app update.

## Step 4: refresh the database "fingerprint" (same as last time)

Our automatic checker compares the database with a saved "fingerprint" of the live one. Only one
part of it changes: the list of fields (**F1**). So you run **only F1**, not all seven.

1. Do the steps in [the fingerprint guide](FND-01-capture-fingerprint.md) **for F1 only** (from the
   line `-- >>> F1 START` to `-- <<< F1 END` in `supabase/checks/fingerprint.sql`).
2. Check the last row says `~END F1` and `rows=288` (last time it was 279; the 9 new fields).
   A different number: send it anyway and tell us.
3. Save it as `F1.csv` in a new folder outside the project and tell us which folder.

**What we do with it:** we put your new `F1.csv` in a new dated folder next to the old capture, copy
the other six files (F2–F7) unchanged from the old one (this file does not touch them; QA checked),
check that the new F1 is the old one plus exactly these 9 fields, and point the checker at the new
folder. Until then the checker shows these 9 fields as "new" on the app update; that is expected and
does not affect the live app.

## If something looks wrong later

Nothing to undo: the fields are empty until the new app uses them, and older app versions ignore
them. Please **never delete these fields** once the app has cancelled expenses or fines, because the
cancelled ones would then count in your totals again. Any fix comes as a new numbered file.
