# Apply guide: M1 step 1, three urgent database fixes (2026-12-04)

**For:** the founder · **Prepared by:** Backend Engineer · **Time needed:** about 15 minutes
**Backlog items:** BKG-00, SEC-08, DAT-02 · **Known issues:** #45, #38, #37

You will paste three small files into Supabase, one after the other. After each one you run a short
check that only **reads**. Nothing here deletes or changes any customer, rental or payment.

---

## What the three fixes do

| # | File | What it does, in plain words | The one risk |
|---|---|---|---|
| 1 | `supabase/migrations/202612041200_add_rentals_no_overlap.sql` | Turns on the database's own **double-booking lock**. Today only the app checks, so two bookings made at the same moment for the same car can both get through. After this, the database refuses the second one. | If a double booking existed it would stop and change nothing. Your check on 2026-12-04 found none, so we don't expect this. |
| 2 | `supabase/migrations/202612041201_lock_rate_limit_hit.sql` | Closes the **login-protection counter** to the public. Today anyone with your website's public key can use it to lock you out of logging in or to switch off the protection against password guessing. After this, only your own server can use it. | If your server's secret key were missing or wrong on Vercel, logins would show "too many attempts". Your website's booking pages already use the same key, so we expect it to be set. |
| 3 | `supabase/migrations/202612041202_add_clients_deleted.sql` | Adds the missing **"deleted" switch on clients**. Today, deleting or restoring a client silently does nothing, and the clients report is probably empty. Existing clients all stay visible. | It briefly rebuilds the clients summary view. This happens in one step, so if anything goes wrong, nothing changes. |

### Why straight to the live system?
We don't have a test copy of the database yet (ADR-0001 is not done). Normally we'd try each change
there first. The team judged it **acceptable** to apply these three directly because they are:
- **small** (a few lines each),
- **additive** (they add a lock, a permission limit and a column, and remove nothing),
- **safe to re-run** (running a file twice does no harm),
- **on clean data** (your checks on 2026-12-04 showed no double bookings and no broken records).

---

## Before you start

1. Log in to **supabase.com** and open the MenaxhoRentin project.
2. **Do not deploy the new app version yet.** The app changes go live *after* the three database
   fixes (see the end of this guide).
3. Have the three files open from the repository folder `supabase/migrations/`.
4. **Check one hosting setting (2 minutes, nothing changes).** The app talks to the database with a
   private "server key". After this update, logging in needs that key, so we check it is there first:
   - Go to **vercel.com** → the MenaxhoRentin project → **Settings** → **Environment Variables**.
   - Find **`SUPABASE_SERVICE_ROLE_KEY`** and make sure it is ticked for **Production**.
   - **Don't open, copy or send us its value** — we only need to know it exists for Production.
   - If it's missing, stop here and tell us; don't run any file.

## How to run one file

1. In the left menu, click **SQL Editor**.
2. Click **New query** (top left, the "+" button).
3. Open the file on your computer, select everything (Ctrl+A), copy it (Ctrl+C), and paste it into
   the empty query box (Ctrl+V).
4. Click **Run** (bottom right), or press Ctrl+Enter.
5. If Supabase asks you to confirm a "destructive operation", that's expected for **file 3 only**:
   it rebuilds the clients summary view and no data is touched. Click to confirm. If this
   warning appears for file 1 or file 2, **stop** and send us a screenshot.
6. Read the result at the bottom. Then run the check for that file (in a **new query**).

**If anything shows a red error, stop.** Don't run the next file. Copy the error text (it contains
no customer data) and send it to us. Each file is all-or-nothing: if it errors, nothing changed.

---

## Step 1: Double-booking lock

**Paste:** the whole of `202612041200_add_rentals_no_overlap.sql` → **Run**.

**Success looks like:** "Success. No rows returned". There may also be a notice saying
`rentals_no_overlap added.` (or `already exists - nothing to do` if it was run before; that's fine too).

**If it says `STOPPED: … overlap …`:** nothing was changed. Send us the message.

**Check (new query, paste and Run):**
```sql
select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.rentals'::regclass
  and conname  = 'rentals_no_overlap';
```
**Expected:** exactly **1 row**, name `rentals_no_overlap`, and the definition starts with
`EXCLUDE USING gist (vehicle_id WITH =, tstzrange(pickup_at, return_at) WITH &&)` and mentions
`ACTIVE` and `RESERVED`. No rows means it was not applied, so tell us.

## Step 2: Close the login-protection counter

**Paste:** the whole of `202612041201_lock_rate_limit_hit.sql` → **Run**.

**Success looks like:** "Success. No rows returned" (notice: `rate_limit_hit is now executable by
service_role only.`). If the notice says `not found`, tell us; nothing was changed.

**Check (new query, paste and Run):**
```sql
select
  has_function_privilege('anon',          'public.rate_limit_hit(text,integer,integer)', 'execute') as anon_exec,
  has_function_privilege('authenticated', 'public.rate_limit_hit(text,integer,integer)', 'execute') as authenticated_exec,
  has_function_privilege('service_role',  'public.rate_limit_hit(text,integer,integer)', 'execute') as service_role_exec;
```
**Expected:** `anon_exec = false`, `authenticated_exec = false`, `service_role_exec = true`.

**Then:** nothing to test in the app yet. The current live app doesn't use this counter the new
way; the real login check comes right after you deploy (see the end of this guide).

## Step 3: Client "deleted" switch

**Paste:** the whole of `202612041202_add_clients_deleted.sql` → **Run** (confirm the
"destructive operation" prompt if it appears, as explained above).

**Success looks like:** "Success. No rows returned".

**If you see a red error in this step:** open a new query, type `rollback;` and click Run. This
makes sure the half-started step is cancelled cleanly. Then send us the error text.

**Check (new query, paste and Run):**
```sql
select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'clients'
      and column_name = 'deleted' and data_type = 'boolean'
      and is_nullable = 'NO')                                   as clients_column,
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'client_stats'
      and column_name = 'deleted')                              as view_column,
  (select reloptions::text from pg_class
    where oid = 'public.client_stats'::regclass)                as view_options,
  (select count(*) from public.clients where deleted)           as deleted_clients;
```
**Expected:** `clients_column = 1`, `view_column = 1`, `view_options = {security_invoker=on}`,
`deleted_clients = 0`.

Open **Klientët** (Clients) in the app. Your clients should all still be there.

---

## After all three: record it, then deploy the app

1. **Tell us** the date and the result of each check (just "as expected" is fine). We'll fill in
   the log in `docs/engineering/database.md` → *Applied migrations log*. If you prefer, add the lines
   yourself.
2. **Only then deploy** the new app version (branch `m1-trustworthy-core`). Why this order:
   - **Client delete/restore** in the new app checks whether the save really worked. Before step 3
     the "deleted" switch doesn't exist, so deleting a client would show an error message (honest,
     but useless). After step 3 it works.
   - **Login protection** in the new app now blocks for a minute if it can't check the counter,
     instead of letting everyone through. That's safe because the counter exists and your server can
     still use it after step 2.
   - **Double-booking messages:** the new app shows a friendly "this car is already booked" message
     when the database lock from step 1 blocks a booking. Without step 1 there is nothing to catch.
3. **Right after the deploy finishes: log out and log back in.** This is the real test of step 2.
   If it fails, see "If something goes wrong" below: one click puts the old version back.
4. **Then a short check (5 minutes).** This is your real system, so we keep it harmless:
   - **Clients:** open a client, delete them, check they appear under the "Deleted" filter, then
     restore them. (Use a test client if you have one.)
   - **Double-booking message:** skip this unless you want to see it. If you do: pick a car that is
     **not out today**, use dates **next month**, and a client **without an email address** (so
     nobody gets an email). Create the booking, then try a second booking for the same car and dates:
     you should see the friendly "already booked" message. Then **cancel** the first booking.
     Don't use a car that is currently rented: cancelling can mark it as free.

## If something goes wrong

- **A red error while running a file:** stop. Nothing changed. Send us the error text.
- **A check shows something other than expected:** don't run the next file. Send us the result.
- **After deploying, nobody can log in ("Shumë përpjekje…"):** don't wait. Undo the update with one
  click: **vercel.com** → MenaxhoRentin → **Deployments** → the previous deployment (the one before
  this update) → **⋯** → **Instant Rollback**. The old version works with the three database fixes,
  so you lose nothing. Then tell us; the likely cause is the server key setting, not the database.
- **Deleting a client still shows an error after deploying:** open a new query in Supabase, run
  `notify pgrst, 'reload schema';` (it only tells Supabase to refresh its list of columns), wait a
  few seconds and try again. If it still fails, tell us.
- **A booking is refused as "already booked" but you think the car is free:** tell us the date and
  car (no customer names needed). Don't remove the lock. Open-ended rentals (no return date) are
  not covered by the lock yet; that comes later in M1 (BKG-03).
