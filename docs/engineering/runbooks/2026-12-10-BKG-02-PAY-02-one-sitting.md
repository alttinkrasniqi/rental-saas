# One sitting: BKG-02 (phone numbers) + PAY-02 ("recorded by") (2026-12-10)

Two small database files, one PR (`bkg01b-requests-server`). Do them **in this order, in one
sitting, before the PR is merged**. Each has its own guide with the exact clicks; this page only
gives the order and the fingerprint you capture once at the end.

| # | What | Guide | Expected check result |
|---|---|---|---|
| 1 | Apply `202612101200_bkg02_normalize_phone.sql` (steps 1–2 only) | [BKG-02 guide](2026-12-10-BKG-02-normalize-phone.md) | 6 rows, all `true` |
| 2 | Apply `202612101300_pay02_recorded_by.sql` (steps 1–2 only) | [PAY-02 guide](2026-12-10-PAY-02-migration.md) | 2 rows (payments, deposit_transactions) |
| 3 | Capture the fingerprint **once**, parts **F1, F2 and F5 only** ([fingerprint guide](FND-01-capture-fingerprint.md)) | — | see below |

**Fingerprint expected last rows:**

| Part | Last row starts with | Should show | Last time |
|---|---|---|---|
| F1 | `~END F1` | `rows=331` | 329 (+2 "recorded by" fields) |
| F2 | `~END F2` | `rows=100` | 98 (+2 links to the login table) |
| F5 | `~END F5` | `rows=39` | 39 (one function's text changed, none added) |

Save them as `F1.csv`, `F2.csv`, `F5.csv` in Downloads and tell us: the date, "both Success", the
two check results, and that the three files are saved.

**What we do with it:** a new dated folder `supabase/checks/expected/2026-12-10` with your F1, F2,
F5 and F3, F4, F6, F7 copied unchanged from `2026-12-09b`; `EXPECTED_DIR` in `.github/workflows/db.yml`
moves to it; both lines in `docs/engineering/database.md` become "Applied". Then you merge.

**If step 1 fails:** stop, don't do step 2, send us the error (it contains no customer data).
**If step 2 fails:** step 1 stays applied — that is fine (the current app works with it); send us the error.
