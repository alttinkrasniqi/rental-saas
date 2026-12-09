# Apply guide: SEC-01a, the permission check inside the database (2026-12-08)

**For:** the founder · **Prepared by:** Backend Engineer · **Time needed:** about 10 minutes
(plus about 10 minutes for three fingerprint queries at the end) · **Backlog item:** SEC-01 part a
(PR 3.7) · **Decisions:** ADR-0003 (how the app makes sure each person only does what their role
allows, and one company never sees another's data), PDR-0008 (who may do what)

You will paste **one file** into Supabase and then run **one check that only reads**.
Nothing here changes any customer, car, rental, payment or team member, and **nobody's access
changes today**.

---

## What it does, in plain words

Today the app checks "may this person do this?" in its own code. The database itself still lets
any team member do almost everything (that is the known gap we close in a few weeks with SEC-01b/01c).

This file teaches the database **the same rule the app uses**, so that later the database can
refuse on its own:

| What is added | What it is for |
|---|---|
| A **permission check** (`has_perm`) | Answers yes or no: "may the person who is logged in do X in this business?" It follows exactly the rules on your Team screen: owner can do everything; manager and agent get their role's settings; per-person switches; the six special switches only work when their section is on; team management and full export stay owner-only. |
| The **built-in role settings** (`role_default_perms`) | The default list per role (owner, manager, agent), the same as in the app. Your own changes on the Team screen still win, exactly as today. |
| A **faster lookup** of team members (an "index", like the index at the back of a book) | Keeps pages fast once the database checks permissions on every request. |

**Nothing uses these yet.** The rules that actually lock things come in later steps
(SEC-01b, then SEC-01c, which you will try first on a test copy). Today you only install the check.

## Why it is safe

- **Additive only:** it adds two checks and one index. It removes and changes nothing; no existing
  rule ("guard rule") is touched. Our automatic tests confirm every existing guard rule is
  byte-for-byte the same.
- **Nobody notices:** the app you run today does not call it.
- **Safe to re-run:** running it twice does nothing the second time.
- **All-or-nothing:** if anything fails, nothing is changed.
- **Instant:** no waiting, no downtime.
- **Tested** on a local test database: applied twice; 735 automatic checks of the permission rule
  (every role × every section and switch, per-person switches, your own role settings, broken
  data, a member of two businesses, a removed member, not logged in) all passed; the existing
  1,039 database checks still pass.

## ORDER

1. Apply this file (this guide). No app update is needed before or after.
2. Refresh three parts of the fingerprint (step 4) so our automatic checker matches again.

---

## Step 1: apply the file

1. Log in to **supabase.com** and open the MenaxhoRentin project.
2. Left menu → **SQL Editor** → **New query** (the "+" button).
3. Open the file on GitHub:
   https://github.com/alttinkrasniqi/rental-saas/blob/sec01a-has-perm/supabase/migrations/202612081200_sec01a_has_perm.sql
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
select 'has_perm' as item,
       to_regprocedure('public.has_perm(uuid,text)') is not null as present,
       has_function_privilege('authenticated', 'public.has_perm(uuid,text)', 'execute') as authenticated_exec,
       has_function_privilege('anon', 'public.has_perm(uuid,text)', 'execute') as anon_exec
union all
select 'role_default_perms',
       to_regprocedure('public.role_default_perms(text)') is not null,
       has_function_privilege('authenticated', 'public.role_default_perms(text)', 'execute'),
       has_function_privilege('anon', 'public.role_default_perms(text)', 'execute')
union all
select 'index business_memberships_user_id_idx',
       to_regclass('public.business_memberships_user_id_idx') is not null, null, null
union all
select 'staff defaults = rentals,clients,payments.record,requests.decide',
       public.role_default_perms('staff')
         = array['rentals', 'clients', 'payments.record', 'requests.decide'], null, null
union all
select 'signed-out answer is no (SQL editor has no login)',
       public.has_perm((select b.id from public.businesses b order by b.id limit 1), 'rentals') = false, null, null;
```

(The same query is saved in `supabase/checks/202612081200_sec01a_has_perm.verify.sql`.)

**Expected: exactly 5 rows, and `present` is `true` on every row:**

| item | present | authenticated_exec | anon_exec |
|---|---|---|---|
| has_perm | true | true | false |
| role_default_perms | true | true | false |
| index business_memberships_user_id_idx | true | (empty) | (empty) |
| staff defaults = rentals,clients,payments.record,requests.decide | true | (empty) | (empty) |
| signed-out answer is no (SQL editor has no login) | true | (empty) | (empty) |

`anon_exec` = `false` is correct: someone who is not logged in may not even ask the question.
Any `false` under **present**, or an error: tell us (nothing is broken; the app does not use it yet).

## Step 3: tell us

Send: the date you ran it, "Success" from step 1, and "5 rows, all present = true" from step 2.
We add the line to the log in `docs/engineering/database.md`.

## Step 4: refresh the database "fingerprint" (three parts this time)

Our automatic checker compares the database with a saved "fingerprint" of the live one. This file
changes three parts of it: the indexes (**F3**), the functions (**F5**) and who may use them
(**F6**). So you run **only F3, F5 and F6**, not all seven.

1. Do the steps in [the fingerprint guide](FND-01-capture-fingerprint.md) **for F3, F5 and F6
   only** (each from its `-- >>> Fn START` line to its `-- <<< Fn END` line in
   `supabase/checks/fingerprint.sql`), one new query each.
2. Check the last row of each:

   | File | Last row starts with | Count it should show | Last time |
   |---|---|---|---|
   | F3 | `~END F3` | `rows=55` | 54 (+1: the faster lookup) |
   | F5 | `~END F5` | `rows=23` | 21 (+2: the two checks) |
   | F6 | `~END F6` | `rows=35` | 33 (+2: who may use the two checks) |

   A different number: send it anyway and tell us.
3. Save them as `F3.csv`, `F5.csv`, `F6.csv` in a new folder outside the project and tell us which folder.

**What we do with it:** we put your three files in a new dated folder next to the old capture,
copy the other four (F1, F2, F4, F7) unchanged from the 2026-12-06 capture (this file does not
touch them; our local test confirmed it), check that each new file is the old one plus exactly
the rows above, and point the checker at the new folder. Until then the checker shows these 5 rows
as "new" on the pull request. That is expected and does not affect the live app.

## If something looks wrong later

Nothing uses these checks yet, so there is nothing to undo for the app. If we ever need to remove
them **before** the later steps (SEC-01b / VEH-00b) start using them, this is the statement (we
would send it to you; don't run it on your own):

```sql
begin;
drop function if exists public.has_perm(uuid, text);
drop function if exists public.role_default_perms(text);
drop index if exists public.business_memberships_user_id_idx;
commit;
```

Once later steps use the check, it must stay; any fix then comes as a new numbered file.
