# Apply guide: VEH-00b, safe handover, return and discount codes (2026-12-09)

**For:** the founder · **Prepared by:** Backend Engineer · **Time needed:** about 10 minutes
(plus about 5 minutes for two fingerprint queries at the end) · **Backlog item:** VEH-00 part b
(PR 3.8) · **Decisions:** ADR-0005 (a car's status is worked out from its bookings), ADR-0003 (how the
app makes sure each person only does what their role allows, and one company never sees another's data)

You will paste **one file** into Supabase and then run **one check that only reads**.
Nothing here changes any customer, car, rental, payment or team member.

> **This sitting is combined with BKG-01a.** Follow the one guide [2026-12-09-VEH-00b-BKG-01a-sitting.md](2026-12-09-VEH-00b-BKG-01a-sitting.md) (this file first, then BKG-01a, fingerprint once at the end). This page keeps the details and the way back for VEH-00b.

---

## What it does, in plain words

Three everyday steps write to the database in a way we have to tighten before the permission lock
(SEC-01c) can go live:

| Step | Today | After this file + the app update |
|---|---|---|
| **Hand over a car** | The app writes the booking directly | One protected database step does it: it checks the person may work with Rentals in **this** business and that the booking is still open |
| **Return a car** (with km) | The app writes the booking **and the car's km** directly | The same protected step closes the booking and raises the car's km. The km never goes **down** by mistake (a typo like 12,000 instead of 120,000 no longer lowers the car's km) |
| **Discount code used** | The app reads "3 of 5 used" and writes "4". Two bookings at the same moment could both write "4" and the code could be used more often than you allowed | The database counts it in one step and never goes above your limit |

A "protected database step" is a small, fixed procedure inside the database (a "function"). It
does one job and checks permission itself, so later we can remove the broad access team members
have today without stopping your agents from handing over and taking back cars.

**What your team will notice:** nothing. Same buttons, same messages. Two small differences:
- If someone types a lower km at return than the car already shows, the booking keeps the typed km,
  but the car keeps the higher number (you can still correct the car's km on the car page).
- If a limited discount code runs out at the very same moment, the booking is saved **without** the
  discount (exactly what happens today when a code is already used up).

## Why it is safe

- **Additive only:** it adds three protected steps. It removes and changes nothing; no existing
  guard rule is touched. The app you run today does not use them, so applying the file changes
  nothing for anyone until the app update goes live.
- **Safe to re-run:** running it twice does nothing the second time.
- **All-or-nothing:** if anything fails, nothing is changed.
- **Instant:** no waiting, no downtime.
- **Tested** on a local test database: applied twice; 67 automatic checks of the three steps (owner,
  manager, agent, someone from another company, someone not logged in, a closed booking, km going
  down, a code at its limit, the website's booking form) all passed; the existing database checks
  still pass. The final test is the automatic check on GitHub (see "Not verified" in the PR).

## ORDER (important)

1. **First** apply this database file (this guide).
2. **Then** we merge and deploy the app update.

If the app update went live first, these would fail with "That didn't work and nothing was
changed" until this file is applied: **handing over a car**, **returning a car**, and **any booking
or web request that uses a discount code**. Nothing would be lost, but those buttons would not work.
That is why the app update waits for your "done" message.

---

## Step 1: apply the file

1. Log in to **supabase.com** and open the MenaxhoRentin project.
2. Left menu → **SQL Editor** → **New query** (the "+" button).
3. Open the file on GitHub:
   https://github.com/alttinkrasniqi/rental-saas/blob/veh00b-rental-functions/supabase/migrations/202612091200_veh00b_rental_functions.sql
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
select f.item,
       to_regprocedure(f.sig) is not null as present,
       has_function_privilege('authenticated', f.sig, 'execute') as authenticated_exec,
       has_function_privilege('anon', f.sig, 'execute') as anon_exec,
       has_function_privilege('service_role', f.sig, 'execute') as service_exec
  from (values (1, 'record_handover', 'public.record_handover(uuid,uuid)'),
               (2, 'record_return',   'public.record_return(uuid,uuid,integer)'),
               (3, 'use_promo_code',  'public.use_promo_code(uuid,uuid)')) f(n, item, sig)
 order by f.n;
```

(The same query is saved in `supabase/checks/202612091200_veh00b_rental_functions.verify.sql`.)

**Expected: exactly 3 rows:**

| item | present | authenticated_exec | anon_exec | service_exec |
|---|---|---|---|---|
| record_handover | true | true | false | false |
| record_return | true | true | false | false |
| use_promo_code | true | true | false | true |

`anon_exec` = `false` is correct: someone who is not logged in may not use these steps.
`service_exec` = `true` only on the discount step: your public booking page (which runs with the
server's key, never in the visitor's browser) also counts discount codes.
Any other value, or an error: tell us (nothing is broken; the app does not use it yet).

## Step 3: tell us

Send: the date you ran it, "Success" from step 1, and "3 rows as expected" from step 2.
We add the line to the log in `docs/engineering/database.md` and then merge the app update.

## Step 4: refresh the database "fingerprint" (two parts this time)

Our automatic checker compares the database with a saved "fingerprint" of the live one. This file
changes two parts of it: the functions (**F5**) and who may use them (**F6**). So you run **only F5
and F6**, not all seven.

1. Do the steps in [the fingerprint guide](FND-01-capture-fingerprint.md) **for F5 and F6 only**
   (each from its `-- >>> Fn START` line to its `-- <<< Fn END` line in
   `supabase/checks/fingerprint.sql`), one new query each.
2. Check the last row of each:

   | File | Last row starts with | Count it should show | Last time |
   |---|---|---|---|
   | F5 | `~END F5` | `rows=26` | 23 (+3: the three steps) |
   | F6 | `~END F6` | `rows=38` | 35 (+3: who may use the three steps) |

   A different number: send it anyway and tell us.
3. Save them as `F5.csv` and `F6.csv` in a new folder outside the project and tell us which folder.

**What we do with it:** we put your two files in a new dated folder next to the 2026-12-09 capture,
copy the other five (F1, F2, F3, F4, F7) unchanged from it (this file does not touch them; our local
test confirmed it), check that each new file is the old one plus exactly the 3 rows above, and point
the checker at the new folder. Until then the checker shows these 6 rows as "new" on the pull
request. That is expected and does not affect the live app.

## If something looks wrong later

- **The app update causes a problem:** we undo the app update (one click on Vercel / a revert). The
  three steps stay in the database and do nothing on their own. Handover, return and discount codes
  then work exactly as before.
- **Removing the steps** is only safe while no live app version uses them and **before** the
  permission lock (SEC-01c), which relies on them. If ever needed, this is the statement (we would
  send it to you; don't run it on your own):

```sql
begin;
drop function if exists public.record_handover(uuid, uuid);
drop function if exists public.record_return(uuid, uuid, integer);
drop function if exists public.use_promo_code(uuid, uuid);
commit;
```

Once the live app or the permission lock uses them, they must stay; any fix then comes as a new
numbered file.
