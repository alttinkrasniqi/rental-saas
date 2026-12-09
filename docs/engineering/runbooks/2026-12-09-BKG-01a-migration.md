# Apply guide: BKG-01a, online booking requests with a short hold (database part) (2026-12-09)

**For:** the founder · **Prepared by:** Backend Engineer · **Time needed:** about 10 minutes
(plus about 15 minutes for six fingerprint queries at the end) · **Backlog item:** BKG-01 part a
(PR 3.12) · **Decisions:** PDR-0007 (online requests: a short hold that ends by itself), including
your 2026-12-08 safeguards (F1); ADR-0003 (each person only does what their role allows, and one
company never sees another's data)

You will paste **one file** into Supabase and then run **one check that only reads**.
Nothing here changes any customer, car, rental, payment or team member, and **nothing changes for
your customers or your team today**: the website and the Requests screen keep working exactly as
now. They switch to the new way in the next step (PR 3.13), after this is applied.

> **This sitting is combined with VEH-00b.** Follow the one guide [2026-12-09-VEH-00b-BKG-01a-sitting.md](2026-12-09-VEH-00b-BKG-01a-sitting.md) (VEH-00b first, then this file, fingerprint once at the end). This page keeps the details and the way back for BKG-01a.

---

## What it does, in plain words

Today a web request is saved as a real booking and can block a car forever. This file prepares the
database for the new way you approved on 2026-12-08:

| What is added | What it is for |
|---|---|
| A separate list of **online requests** | A web request is its own thing, not a booking. It never changes the car's status and never shows up in revenue. Nothing is ever deleted: declined and expired requests stay in the history. |
| A **short hold** per request | The car is held for the customer for 6 hours (you will be able to choose 2, 6, 12 or 24). A hold that would end at night (after 21:00 or before 09:00) lasts until 10:00 the next morning, and never past the pickup time. When it ends, the car is free again by itself, no background job needed. |
| **Your safeguards against fake requests** | At most 2 holds per phone number, at most 3 holds at the same time per business, so at most 3 cars (you can set 1–10; two holds on the same car for different dates count as two). Requests beyond that still arrive, but **without** a hold, so the car stays bookable. Pickup only from tomorrow up to 12 months ahead, at most 30 days. |
| A **list of blocked numbers** | Owner or manager can block a number: its new requests are refused and its holds end at once. Unblocking keeps the record. Both are written to the activity log (without the number). |
| **Approve / decline / release hold**, checked inside the database | Approving re-checks in one step that the car is really free (other bookings, maintenance, other customers' holds) and creates the booking at the price the customer was shown. A second click by a colleague is refused, so only one confirmation email can go out. A discount code is counted only when you approve, not when the form is sent. A counter customer can always be booked over a hold; the web request is then declined automatically and recorded. |

The "how many requests per hour from one device" limit (3 per hour, 6 per day) stays in the app and
comes with the next steps.

## Why it is safe

- **Additive only:** two new lists (tables), two new settings on your business (with defaults
  6 hours and 3 holds), and the checked functions. No existing rule, list or function is changed or
  removed. Our automatic tests confirm every existing guard rule is byte-for-byte the same.
- **Nobody notices:** the app you run today does not use any of it.
- **Protected from day one:** a visitor who is not logged in cannot read or write the new lists at
  all; team members can only read them (requests: whoever has the Rentals section; blocked numbers:
  owner and manager), and every change goes through a function that checks the person's role.
- **Safe to re-run:** running it twice does nothing the second time.
- **All-or-nothing:** if anything fails, nothing is changed.
- **Instant:** no waiting, no downtime.
- **Tested** on a local test database: applied twice; 163 new automatic checks plus 50 more written by QA (dates, night rule
  and both clock changes, holds, back-to-back bookings, phone and business limits, blocked numbers,
  approvals, declines, walk-ins, roles, one company never seeing another's requests) all passed;
  the existing 1,841 database checks (incl. VEH-00b's 67) still pass. The test run on GitHub (CI) is the final gate:
  **don't apply before we tell you that run is green.**

## ORDER

1. Wait for our message that the PR's automatic database run is green.
2. Apply this file (this guide). No app update is needed before or after.
3. Refresh six parts of the fingerprint (step 4).

If we also send you **VEH-00b** (`202612091200_…`) for the same sitting: apply VEH-00b first, run
its check, then this one, run its check, and do the fingerprint **once at the end** (step 4 explains
how the counts add up). The two files don't depend on each other.

---

## Step 1: apply the file

1. Log in to **supabase.com** and open the MenaxhoRentin project.
2. Left menu → **SQL Editor** → **New query** (the "+" button).
3. Open the file on GitHub:
   https://github.com/alttinkrasniqi/rental-saas/blob/veh00b-rental-functions/supabase/migrations/202612091300_bkg01a_booking_requests.sql
   and click the **Copy raw file** button (two-squares icon, top right of the file). Paste into the
   empty query box (Ctrl+V). (After the PR is merged, the same file is also in your project folder
   under `supabase\migrations\`.)
4. Click **Run** (or Ctrl+Enter).

**Success looks like:** "Success. No rows returned".
Supabase should **not** show a "destructive operation" warning. If it does, click **Cancel** and tell us.

**If you see a red error:** open a new query, type `rollback;` and click Run. Nothing was changed.
Copy the error text (it contains no customer data) and send it to us.

## Step 2: check it (reads only)

New query, paste the whole content of
https://github.com/alttinkrasniqi/rental-saas/blob/veh00b-rental-functions/supabase/checks/202612091300_bkg01a_booking_requests.verify.sql
(same "Copy raw file" button) and Run. It only reads: the database's description of itself, two
counts and two small calculations.

**Expected: exactly 13 rows, and `ok` is `true` on every row:**

| item | ok |
|---|---|
| 01 table booking_requests exists, guard rules (RLS) on | true |
| 02 table blocked_phones exists, guard rules (RLS) on | true |
| 03 businesses has request_hold_hours and request_hold_cap | true |
| 04 every business got the defaults (6 hours, cap 3) | true |
| 05 exactly one read-only guard rule per new table | true |
| 06 not-logged-in visitors (anon) cannot touch either table | true |
| 07 team members can only read (writes go through the checked functions) | true |
| 08 create_online_request: only the website server (service_role) may call it | true |
| 09 approve/decline/release/block/unblock: team members yes, anon no | true |
| 10 tenant guard trigger on booking_requests | true |
| 11 hold rule: created 20:00 -> ends 10:00 next morning (Europe/Tirane) | true |
| 12 signed-out answer is "no business" (SQL editor has no login) | true |
| 13 both new tables are empty (nothing uses them yet) | true |

Any `false`, or an error: tell us which row (nothing is broken; the app does not use it yet).

## Step 3: tell us

Send: the date you ran it, "Success" from step 1, and "13 rows, all true" from step 2.
We add the line to the log in `docs/engineering/database.md`.

## Step 4: refresh the database "fingerprint" (six parts this time)

Our automatic checker compares the database with a saved "fingerprint" of the live one. This file
changes six parts of it: tables and columns (**F1**), constraints (**F2**), indexes (**F3**), guard
rules (**F4**), functions (**F5**) and who may use what (**F6**). **F7 does not change.**

1. Do the steps in [the fingerprint guide](FND-01-capture-fingerprint.md) **for F1 to F6 only**
   (each from its `-- >>> Fn START` line to its `-- <<< Fn END` line in
   `supabase/checks/fingerprint.sql`), one new query each. Take the file from GitHub (main branch)
   if your project folder is not up to date.
2. Check the last row of each. This file adds exactly these rows; the "count" column assumes you
   applied **only this file** since the 2026-12-09 capture:

   | File | Last row starts with | This file adds | Count if only this file was applied | Last capture (2026-12-09) |
   |---|---|---|---|---|
   | F1 | `~END F1` | +41 (2 settings on businesses; the 2 new lists and their 37 columns) | `rows=329` | 288 |
   | F2 | `~END F2` | +29 (rules on the new lists and the 2 settings) | `rows=98` | 69 |
   | F3 | `~END F3` | +7 (indexes of the new lists) | `rows=62` | 55 |
   | F4 | `~END F4` | +2 (one read rule per new list) | `rows=51` | 49 |
   | F5 | `~END F5` | +13 (12 functions + 1 trigger) | `rows=36` | 23 |
   | F6 | `~END F6` | +14 (12 functions + 2 lists) | `rows=49` | 35 |

   **If VEH-00b was applied in the same sitting:** each count is 2026-12-09's count + VEH-00b's
   "+N" (from its own guide) + this file's "+N" above. A different number: send it anyway and tell us.
3. Save them as `F1.csv` … `F6.csv` in a new folder outside the project and tell us which folder.

**What we do with it:** we put your six files in a new dated folder next to the old capture, copy
F7 unchanged from the 2026-12-09 capture, check that each new file is the old one plus exactly the
rows above (and VEH-00b's, if applied), and point the checker at the new folder. Until then the
checker shows these 106 rows as "new" on the pull request. That is expected and does not affect the
live app.

## If something looks wrong later

Nothing uses these lists or functions until the next step (PR 3.13), so there is nothing to undo
for the app. If we ever need to remove them **before** PR 3.13 ships, this is the statement (we
would send it to you; don't run it on your own). It refuses to run if any request or blocked
number has been stored:

```sql
begin;
do $$
begin
  if exists (select 1 from public.booking_requests) or exists (select 1 from public.blocked_phones) then
    raise exception 'STOPPED: requests or blocked numbers exist. Nothing was changed. Tell the team.';
  end if;
end
$$;
drop table if exists public.booking_requests;
drop table if exists public.blocked_phones;
drop function if exists public.create_online_request(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, text, text);
drop function if exists public.approve_online_request(uuid, integer, text);
drop function if exists public.decline_online_request(uuid, text, boolean);
drop function if exists public.release_hold(uuid);
drop function if exists public.block_phone(text, text);
drop function if exists public.unblock_phone(uuid);
drop function if exists public.booking_request_conflict(uuid, uuid, timestamptz, timestamptz, uuid);
drop function if exists public.booking_requests_tenant_guard();
drop function if exists public.booking_hold_until(timestamptz, integer, timestamptz);
drop function if exists public.lock_vehicle_for_booking(uuid);
drop function if exists public.normalize_phone(text);
drop function if exists public.my_tenant_id();
alter table public.businesses drop column if exists request_hold_hours, drop column if exists request_hold_cap;
commit;
```

Once PR 3.13 uses them, they must stay; any fix then comes as a new numbered file.
