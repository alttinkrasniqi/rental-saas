# Guide: capture the database "fingerprint" (FND-01)

**For:** the founder · **Prepared by:** Backend Engineer · **Tested:** all seven queries ran cleanly on a local Postgres 17 test database (2026-12-05), and hidden secrets were blanked out · **Time needed:** about 20 minutes
**Backlog item:** FND-01 · **Decision:** ADR-0001 (amendment 2026-12-05), M1 step 2 plan §2

## What this is and why it matters

We are writing down exactly how your live database is built (its tables, rules and settings) so we
can rebuild an identical, empty copy for testing. To prove our copy matches, we need a
"fingerprint" of the live one: seven lists describing its **structure**.

- **Nothing is changed.** All seven queries only read. None of them adds, edits or removes anything.
- **No customer data.** They read the database's own description of itself. They never open your
  clients, rentals, payments or user accounts. Passwords, keys and email addresses are blanked out
  automatically (you'll see words like `<REDACTED_...>` if any were found).
- **No password or installation needed.** You use the same Supabase SQL Editor as last time.

## Before you start

1. Open the file `supabase/checks/fingerprint.sql` in the project folder on your computer
   (`F:\projects\rental-saas\rental-saas\supabase\checks\fingerprint.sql`, open it with Notepad). It holds seven
   queries, **F1 to F7**. Each one starts at a line `-- >>> F1 START: select from here` and ends
   at a line `-- <<< F1 END: select up to here`.
2. In a second browser tab, log in to **supabase.com** and open the MenaxhoRentin project.
3. Make a folder on your computer for the seven result files, **outside** the project folder
   (for example `Documents\fingerprint-2026-12`).
4. Please don't change anything in Supabase while you do this, so all seven lists show the same moment.

## For each query, F1 to F7 (one at a time)

1. In Supabase, left menu → **SQL Editor** → **New query** (the "+" button). Use a **new, empty
   query each time**.
2. In the file, select everything from the **START** line of that query down to its **END** line
   (including both lines), and copy it (Ctrl+C).
3. Paste it into the empty query box (Ctrl+V) and click **Run** (or Ctrl+Enter).
4. **Quick read-only check:** each query is one single read. After the comment lines it begins with
   the word `with` and it ends with `limit 100000;`. Supabase should **not** show a "destructive
   operation" warning. If it ever does, click **Cancel** and tell us.
5. A table of results appears at the bottom. **Scroll to the very last row: it must start with
   `~END F1`** (or F2, F3… matching the query you ran). If it doesn't, or Supabase says the results
   were limited, tell us; don't send that file.
6. Above the results, click **Export** (or the download icon) and choose **Download CSV**. Save the
   file in your folder as **`F1.csv`** (then `F2.csv` … `F7.csv` for the others).

You don't need the `begin read only;` / `rollback;` lines from last time. With them, the results
panel stays empty.

## Optional quick look before sending (1 minute)

Open each file in **Notepad** (not Excel: if Excel saves the file it can quietly change it) and
press Ctrl+F:
- Search **`eyJ`**: it should find nothing. If it finds something, don't send that file; tell us which.
- Search **`REDACTED`**: if found, that's fine (it was hidden automatically), but please mention
  which file, so we know something private was nearby.

We also check every file again before anything is saved in the project.

## What to send us

- The seven files **F1.csv … F7.csv**: just tell us in the chat which folder they're in, and we read them from there.
- The date you ran them.
- Any error messages (see below).

## If something goes wrong

- **A red error:** nothing was changed (these queries can't change anything). Copy the error text
  (it contains no customer data), note which query (F1–F7) it was, and carry on with the next one.
- **The last row isn't `~END …`:** the list was cut short. Tell us which query; we'll adjust it.
- **You accidentally copied two queries at once:** Supabase only shows the last one. Just redo that
  query in a new, empty query box.
- **Unsure about anything:** stop and ask us. There's no time pressure, and doing nothing is always safe.

## What happens next

We use your seven files to write the "starting point" file for the database, then an automatic
checker rebuilds an empty copy from it and compares fingerprints. You won't need to apply
anything: this starting point describes what is already live. If the copy doesn't match yet, we
may ask you to run the queries once more after we fix things.
