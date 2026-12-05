# Before M1 — team decisions and founder briefing

- **Prepared:** 2026-12-04 by the orchestrator, from independent reviews by the Product Manager
  (Arta), Technical Lead (Driton) and Backend Engineer (Valon), challenged by the QA Engineer (Teuta).
- **Status:** the team has **made its decisions** (§6.1, under the delegated authority you gave on
  2026-12-04). They take effect when you give the M1 go-ahead. No code, database record or setting
  was changed to prepare this.
- **What you need to do (§6.2):** (1) give or withhold the go-ahead for M1, (2) ✅ run the read-only
  database checks in §5 — done, results in §5.6, (3) correct any wrong assumption about your market in §8. Everything else
  is background you can read if you want to understand the reasoning.

**How to read the labels**

| Label | Meaning |
|---|---|
| **FACT** | Verified by reading the code in this repository (file:line given). Says nothing about whether the live system matches. |
| **LIVE?** | Depends on the live database; unknown until you run the checks in §5. |
| **REC** | The team's recommendation; where it is a team decision, §6.1 says so. |
| **ASSUMPTION** | Believed, not proven (no customer research exists yet). To validate with pilots. |
| **NEW WORK** | Something a decision relies on that doesn't exist in the product yet. |
| ⚠️ **SEC / 💶 MONEY / 📅 AVAIL** | Affects security, financial records, or booking availability. |

**A few words used throughout:** the *database* is the filing cabinet holding every car, rental and
payment; *production* or *live* means the real system your customers use; a *migration* is a numbered
instruction sheet that changes how the cabinet is organised; *authorization* means "is this person
allowed to do this?"; a *Server Action* is the code that runs when someone presses Save or Record
payment. §3 explains the rest when they come up.

---

## 0. One-page summary

1. **Who can do what.** Today the role settings only *hide pages*. In the code, any staff login can
   still record or refund money, delete rentals or export every customer by going around the screens
   (FACT in code; LIVE? Q3/Q4). **Team decision:** three roles (Owner, Manager, Rental agent), simple
   on/off settings plus six switches for sensitive actions, four things that only the owner can ever
   do (team, full export, bank/legal settings, subscription), and nobody — you included — can
   permanently delete financial history. ⚠️ 💶
2. **Online requests.** Today any anonymous visitor can block a car with no time limit, even for past
   dates or years ahead, and *Decline* permanently deletes the record (FACT). **Team decision:** a
   6-hour hold that ends by itself; staff at the counter are never blocked; approval re-checks that the
   car is still free and can never create a double booking. 📅 ⚠️
3. **Technical foundations.** The Technical Lead accepted all eight technical decisions (with
   improvements from the review). One sequencing change: part of the "car status" work moves into M1,
   because the security work depends on it (§3).
4. **New problems found** (FACT, §7), most serious: a car on an open-ended rental can be double-booked
   📅; a public login-protection function can be abused to lock you out of your account ⚠️; *Decline*
   leaves the car marked reserved 📅; every staff member sees revenue on the dashboard ⚠️; two invoices
   can get the same number 💶.
5. **What we need from you:** the M1 go-ahead, the 22 read-only database checks (§5), and corrections
   to our market assumptions — see §6.2.

---

## 1. Staff permission matrix — PDR-0008

### 1.1 Facts — how it works today

- Three roles: owner, manager, staff; anything else is treated as staff — FACT `src/lib/permissions.ts:46-48`.
- Eight on/off sections: rentals, calendar, clients, cars, marketing, finance, website, settings — FACT `permissions.ts:4-6`.
  Defaults: **manager gets all eight** (incl. finance, settings); staff gets rentals, calendar, clients — FACT `permissions.ts:34-38`.
- The owner can customise role defaults (`role_permissions`) and per-person overrides; a per-person
  override can *grant* as well as remove — FACT `settings/staff-actions.ts:113-153`, `permissions.ts:61-67`.
- **Sections only hide pages.** Middleware (the "receptionist" that runs before a page opens)
  redirects by URL, is the *only* gate for every section except Team, gives up silently on errors,
  and treats "no membership" as owner — FACT `src/lib/supabase/middleware.ts:148-180`, `:160`.
  The Save/Record/Delete actions check only "is this user in the business", not the role —
  `requirePermission()` exists but is never used (FACT `src/lib/business.ts:99-106`). Only Team
  management checks for the owner, in both middleware (`permissions.ts:88`) and its actions
  (`staff-actions.ts:34,81,98,114,134`) — FACT.
- In the database, one rule (`members_access`, "FOR ALL") lets every member read and change every
  business table — FACT `supabase/migrations/staff_memberships.sql:48-69`; LIVE? (Q3).
- Pages open to **every** member regardless of role: `/dashboard` (revenue cards,
  `dashboard/page.tsx:423-455`), `/export` (all clients + IBAN), `/activity`, `/waitlist`,
  `/invoice/[id]` — FACT `permissions.ts:87-98`. ⚠️
- Permanently deleted today: a car **with all its rentals and payments** (`cars/[id]/page.tsx:38-44`),
  rentals (`rentals/[id]/page.tsx:38`), expenses (`expenses/actions.ts:57`), fines
  (`fines/actions.ts:96`), declined online requests even if approved and paid
  (`requests/actions.ts:74-92`), catalog extras (`settings/extras-actions.ts:42`) — FACT. 💶
- The rental total and daily rate typed in the form are trusted by the server — FACT `rentals/actions.ts:139-147`. 💶
- Payments record **no "who recorded it"** (no user column, `schema.sql:108-117`) and recording a
  payment or refund writes no activity-log entry (`rentals/actions.ts:272-350`). Refunds have no upper
  limit (`:316-349`) — FACT. 💶
- `/export` contains rentals, clients, cars, payments and the business row only — not expenses,
  fines or deposits (`export/route.ts:48,61-66`) — FACT.
- Each user's own 2-step login and trusted devices live inside the Settings page
  (`settings/two-factor.tsx`, `devices-section.tsx`) — FACT. Switching Settings off for a staff member
  could cut them off from their own login security.

### 1.2 Access levels

| Level | Meaning |
|---|---|
| None | Doesn't see the area. |
| View | Sees records, changes nothing. |
| Create | View + add new records; cannot change or remove them afterwards. |
| Edit | Create + change existing records. Cannot cancel/void or reverse money. |
| Approve | Edit + decisions that commit the business (approve requests, cancel, refund). |
| Full | Everything in the area, incl. archiving and its settings. |

**Rule for every role, including the owner (REC, ADR-0006):** rentals, payments, deposits, expenses,
fines and invoices are never permanently deleted — they are cancelled, voided or archived with
who/when/why and stay in history. Payments are never edited; mistakes are corrected with a new
adjustment entry. 💶

### 1.3 Recommended default matrix (REC)

"Rental agent" = today's "Staff" role, renamed in the UI only.
**"Enforced by"** says what the owner can actually change on the Team screen:
*section* = the existing on/off section switch · *switch* = one of six new sensitive switches (§1.6) ·
*fixed* = set by the role, not configurable.

| Area | Owner | Manager | Rental agent | Enforced by |
|---|---|---|---|---|
| **Cars** — view list, status, documents | Full | Full | View | fixed (everyone who has Rentals can see cars) |
| Cars — add, edit, prices, maintenance status | Full | Edit | None | section `cars` |
| Cars — maintenance blocks on the calendar 📅 | Full | Edit | View | section `cars` |
| Cars — archive (never delete) | Full | Approve | None | section `cars` |
| **Rentals** — create, edit, handover, return, condition photos, extend; includes the calendar | Full | Full | Edit | section `rentals` |
| Approve / decline **online requests** 📅 | Full | Approve | Approve | switch `requests.decide` |
| Cancel a booking with **no money taken** | Full | Approve | Approve | section `rentals` |
| Cancel / void a booking **with payments** 💶 | Full | Approve | None | switch `rentals.void` |
| **Clients** — create (needed to book) | Full | Full | Create | fixed (comes with `rentals`) |
| Clients — edit name, phone, notes | Full | Edit | Edit | section `clients` |
| Client ID / licence documents ⚠️ | Full | Edit | Create + View (needed at handover) | fixed |
| Client documents — remove; client archive | Full | Approve | None | fixed |
| **Record a payment** at handover/return 💶 | Full | Create | Create | switch `payments.record` |
| Edit or delete a recorded payment | **Nobody** | Nobody | Nobody | fixed |
| **Refund / adjustment** 💶 | Full | Approve | None | switch `payments.refund` |
| Deposits — take | Full | Approve | Create | switch `payments.record` |
| Deposits — return / keep for damage 💶 | Full | Approve | None | switch `payments.refund` |
| **Manual price / discount override** 💶 | Full | Edit | None by default | switch `pricing.override` |
| Apply an existing promo code / catalog extras | Full | Edit | Create | section `rentals` |
| **Revenue, reports, dashboard money cards** | Full | View | None (only "what I collected today" — NEW WORK) | section `finance` |
| **Expenses, traffic fines** 💶 | Full | Edit | None | section `finance` + switch `finance.write` |
| **Invoices** (proforma) 💶 | Full | Create | None | section `finance` + switch `finance.write` |
| Prices, price rules, promo codes, loyalty, marketing | Full | Edit | None | section `marketing` |
| **Public website** builder & settings | Full | Edit | None | section `website` |
| Business settings — operational (extras catalog, review link) | Full | Edit | None | section `marketing` (moved from settings) |
| **Business identity — IBAN, fiscal/VAT no., currency, timezone, deposit policy** ⚠️💶 | **Owner only** | None | None | fixed, owner-only |
| **Team & permissions** ⚠️ | **Owner only** | None | None | fixed, owner-only |
| **Full data export** ⚠️ | **Owner only** | None | None | fixed, owner-only |
| Subscription, billing, closing/transferring the business | **Owner only** | None | None | fixed, owner-only |
| Activity log | View | View | None | fixed |
| Own profile, password, 2-step login, trusted devices | Everyone, for themselves | ← | ← | fixed (moved to Profile) |

"Finance off" hides reports, the payments ledger, expenses and fines — **not the price and balance of
the rental the agent is handling**, which they need at handover (the database guards work per record,
not per column). The UI must say this honestly.

**Accountant role — REC: defer.** ASSUMPTION: rentals of this size use an outside bookkeeper who
wants a monthly bundle, not a daily login. Instead the owner sends a monthly finance export
(payments, invoices, expenses) — **NEW WORK**: today's export doesn't include expenses, fines or
deposits (FACT §1.1), which also conflicts with "export always available". Each extra role multiplies
the security rules and tests in the riskiest M1 item. Revisit when at least two pilot owners ask.
If built later: View-only on payments, invoices, expenses, fines and reports; None on client
documents, website, team, export.

### 1.4 Owner-only — never grantable (REC)

| # | Permission | Why |
|---|---|---|
| 1 | Team & permissions (add/remove people, change roles, edit role defaults) | Otherwise a manager can give themselves more rights. Already owner-only in code (FACT). |
| 2 | Full data export | One click copies every customer's phone, ID data and the IBAN. A leaving employee could take the customer base. ⚠️ |
| 3 | IBAN, legal identity, currency, timezone | Changing the IBAN on invoices redirects customer money — classic fraud. Currency/timezone change all money and date logic. ⚠️💶 |
| 4 | Subscription, billing, closing the business | The contract with MenaxhoRentin. |
| 5 | **Nobody, not even the owner:** permanent deletion of financial history; editing/deleting a recorded payment; editing the activity log | Evidence for disputes and tax. 💶 |

Also (REC): a business always has at least one owner; the owner cannot remove themselves; every role
and permission change is written to the activity log with before/after (today it isn't — FACT).

### 1.5 Trade-offs, plainly

1. **Agent records cash.** Necessary — the owner isn't always at the counter (ASSUMPTION). Software
   cannot stop cash that is never entered; it can make entered cash honest and visible: each payment
   shows who/when, agents can never edit or delete payments, the owner sees "cash collected per person
   today", and **a returned car with an unpaid balance is flagged on the owner's dashboard** — that
   flag is the real control. **All four are NEW WORK** (payments don't record who today — FACT §1.1).
2. **Agent sees client phone numbers.** Necessary for calls and WhatsApp. The protection is "no bulk
   export", not hiding the phone.
3. **Discounts at the counter.** Haggling is probably normal (ASSUMPTION). Default: agents cannot
   override prices; the owner can switch it on per person; each override needs a short reason and
   shows on the owner's dashboard. Requires the server to calculate the normal price first (ADR-0004).
4. **Agent approves web requests.** Same commitment as taking a phone booking; faster answers for
   diaspora customers (ASSUMPTION). Low money risk because approval re-checks availability (§2.4).
5. **Refunds** are the simplest way to skim → owner and manager only, and **capped at what was
   actually paid** (not enforced today — FACT; NEW WORK).
6. **Voiding**: agent only for bookings with no money; anything with money needs a refund decision → manager/owner.

### 1.6 Technical constraints that shape the matrix (from Tech Lead & Backend)

- **Keep it coarse** (REC): today's sections (Calendar merged into Rentals) plus **six sensitive
  switches** — `payments.record`, `payments.refund`, `pricing.override`, `rentals.void`,
  `requests.decide`, `finance.write`. Team and export are owner-only and never switches. No
  50-checkbox grid: each switch multiplies tests and confuses a non-technical owner on a phone.
- **Calendar can't be separated from Rentals in the database** (same data) → merged (REC).
- **Rentals implies reading cars and creating clients** — you can't book without them.
- **Manager editing business settings**: in the repo only owners may change the `businesses` record
  (FACT `schema.sql:270`; LIVE? — Q4), yet the Settings page reports success even when that write is
  refused (FACT `settings/actions.ts:162`, known issue). REC for M1: business identity owner-only;
  operational items (extras, review link) under Marketing; personal 2-step login/devices moved to Profile.
- **Staff handovers currently write car and promo-code records** (status, mileage, promo counter —
  FACT `rentals/actions.ts:221-241,434-435,519-524`, `handover/actions.ts:33`). Locking cars to the
  `cars` section would break handovers unless those writes move into small dedicated database
  functions first (ADR-0005 M1 slice).
- **Per-person overrides** (REC): may switch sections and the six switches on or off; can never grant
  owner-only items.
- **Every rule must be enforced twice**: in the database and in each Save action. These actions use the
  service ("master") key, which skips database guards, so the action check is their only lock (FACT):
  `cars/document-actions.ts`, `clients/document-actions.ts`, `profile/actions.ts`,
  `rentals/condition-actions.ts`, `settings/staff-actions.ts`, `team/page.tsx`,
  `website/car-actions.ts`, `website/photos-actions.ts`, `website/site-actions.ts`. ⚠️
- **Until enforcement ships, the Team screen gives a false sense of safety** — don't present staff
  roles as protection before SEC-01/02 are done (REC).

---

## 2. Online request behaviour — PDR-0007

### 2.1 Facts — what happens today

- A web request is saved as a real rental with status **RESERVED**, or **ACTIVE** if pickup is now or
  past, `approved = false` — FACT `src/app/s/[slug]/actions.ts:95-113`.
- It immediately sets the car to RESERVED/RENTED — FACT `:116-119`. 📅
- The database's double-booking protection (`rentals_no_overlap`) covers every ACTIVE/RESERVED rental
  **whether approved or not** — FACT `supabase/schema.sql:343-356`. So a pending request blocks other
  web customers *and* staff at the counter (LIVE? that it exists in production — Q9). 📅
- **No expiry. No date limits**: only "return after pickup" is checked (`:51`), so past dates and
  years-long rentals are accepted. Pickup/return are fixed at 09:00/18:00 in server time (`:47-48`).
  Only the car's stored status MAINTENANCE/UNAVAILABLE is checked (`:65-73`); **the maintenance-blocks
  table is never queried** by the public form. A new client record is created for every request
  (`:86-91`). Price = days × daily price, ignoring rules and extras (`:93-94`) — FACT.
- Rate limit: 10 per hour per IP; the IP is read from the first `x-forwarded-for` entry
  (`src/lib/ratelimit.ts:7`) and the limit **switches off silently if the check errors**
  (`:15-27`) — FACT. Whether the IP can be faked depends on the hosting proxy — ASSUMPTION, to verify. ⚠️
- The customer's WhatsApp text says "**e rezervova**" ("I reserved") — FACT `:144`.
- **Approve** only sets `approved = true`: no availability re-check, no check that the request is
  still pending, no role check, no activity-log entry, and it emails the customer even if nothing
  changed (double click → two emails) — FACT `requests/actions.ts:24-70`. 📅
- **Decline** permanently deletes the record — even an approved, paid one (payments go with it) — and
  does **not** reset the car's status — FACT `requests/actions.ts:74-92`. 💶📅
- **So today is effectively Option C, with no time limit and no date limits.**

### 2.2 Options compared

| | A. No hold | **B. Short hold that expires (REC)** | C. Hold until owner acts (today) |
|---|---|---|---|
| Customer experience | May be told hours later the car is gone; two people can request the same slot | Clear: "held for you until 18:30"; never left waiting forever | Feels booked but isn't; today's copy says "e rezervova" |
| Abuse via anonymous form | None to inventory; spam only fills the inbox | Limited to hours; capped per phone and IP | **High**: anyone can block every car indefinitely |
| Availability accuracy | Public site may show a car free that's already requested; office accurate | Public accurate during hold; office never blocked | Unconfirmed requests block real customers; car status drifts |
| Owner workload | Decline duplicates; call back the losers | One decision per request with a visible deadline; missing it breaks nothing | Must clean up every request by hand; forgotten ones lose revenue |
| Build effort | Smallest | Medium | n/a |

### 2.3 Recommendation — Option B, "soft hold" (REC)

Meets your preference: a pending request never blocks a car indefinitely.

1. **Hold length** default **6 hours** (ASSUMPTION), owner-configurable 2 / 6 / 12 / 24 h. If pickup
   is sooner, the hold ends at pickup. The hold end is an exact moment (created + N real hours, so
   daylight-saving changes don't distort it), displayed in the business's local time. A hold counts
   only while its end is still in the future; a hold ending exactly when another booking starts does
   not block that booking (same "back-to-back allowed" rule as rentals).
2. **Firm for the public, soft for the office.** While held, the car shows *unavailable* for those
   dates on the public site. Inside the office the hold **never blocks staff**: anyone allowed to
   create rentals can book a walk-in over a hold after a warning ("Ka një kërkesë online për këto
   data, mbahet deri 18:30 — nëse vazhdon, kërkesa refuzohet"); the request is then declined
   automatically with reason "walk-in booked by {name}" — even if that person can't decide requests
   (team decision, §6.1). A real customer at the counter beats an unconfirmed form.
3. **A request is its own state** (*Requested → Approved / Declined / Expired*), never
   RESERVED/ACTIVE, and **never changes the car's status**.
4. **Expiry needs no background job to be correct**: every availability check compares the hold's end
   with "now", so an expired hold stops counting the moment it ends; a periodic job only tidies the
   list. (Technical note: the database's double-booking protection cannot use "now", so holds are
   checked by the booking functions under a per-car lock instead — §2.4 — which is also what makes
   them "soft" for the office.)
5. **On expiry** the request stays in Requests marked "Afati skadoi"; it can still be approved if the
   car is still free **and no other customer's hold now covers those dates**. Old expired/declined
   requests move to history — never deleted.
6. **A second web request for a held slot is not accepted** in M1: the car shows unavailable; offer
   other free cars or "Na lini numrin" (existing waitlist).
7. **Date limits, checked on the server** (team decision; numbers are ASSUMPTIONS to tune in pilots): pickup no earlier than
   tomorrow — **same-day requests get "call us" instead**, because the form fixes pickup at 09:00 and
   a same-day hold would expire at birth (the alternative — same-day holds until a fixed local time — was rejected as more complex for little gain); at most 12 months ahead; at most 30 days
   per online request ("Na kontaktoni" beyond); maintenance blocks count as unavailable. Until the
   business-timezone work (ADR-0007, M2) ships, "today/tomorrow" uses Kosovo/Albania time
   (Europe/Tirane) explicitly.
8. **Abuse limits**: phone required; phones normalised before comparing (+383 / 00383 / 0… , spaces);
   at most 2 live holds per phone per business (a third is accepted as a request without a hold); keep
   the per-IP limit — the real bound, since phone numbers can be invented — and make it **fail safe**
   (refuse when the check errors); reuse the existing client with the same phone instead of creating
   duplicates.
9. **Copy**: customer screen "Kërkesa juaj u dërgua. Vetura mbahet për ju deri në 18:30. Biznesi do
   t'ju konfirmojë me telefon ose WhatsApp." WhatsApp prefill replaces "e rezervova" with "sapo
   dërgova një kërkesë … A mund të ma konfirmoni?". Final copy by the designer.
10. **Owner sees** a countdown per request ("Mbahet edhe 3 orë" / "Afati skadoi"), new vs existing
    client, server-calculated price, tap-to-call/WhatsApp.

**Fallback:** if engineers judge B too large for M1, ship **A** with the same date limits, abuse
limits and approval re-check; add the hold later. A is safe; C is not.

### 2.4 How approval must work (all options) 📅 ⚠️

Approval happens **inside the database as one all-or-nothing step**, never as separate app steps:

1. **Check the person may approve** (`requests.decide`). Refuse when in doubt.
2. **Lock the car** for the moment of the decision. The same lock is taken when creating rentals,
   maintenance blocks **and holds** — so two simultaneous web submissions for the same slot produce
   exactly one hold, and two staff approving overlapping requests are handled one after the other
   (the second sees the first booking and fails cleanly).
3. **Only a still-pending (or expired) request can be approved** — zero rows changed → "Kjo kërkesë
   është trajtuar tashmë nga një koleg"; no second email.
4. **Re-check**: other confirmed bookings, **other customers' live holds**, maintenance blocks
   (converted to the business's local days), car not archived, dates still valid.
5. **Price**: recalculate on the server; if it differs from what the customer was shown, show both and
   **team decision (§6.1): honour the price the customer was shown**; changing it needs the price-override permission.
6. **Final safety net**: the database double-booking protection refuses any overlap and the whole step
   is undone.
7. Record who approved and when in the activity log; send the confirmation email only after success.
8. **If the car is no longer free**: don't approve; show "Kjo veturë nuk është më e lirë për këto
   data" with choices — offer another free car for the same dates (with the price difference), decline
   with a polite prefilled WhatsApp, or call the client. Show the dates of the conflict, never the
   other customer's details.
9. **Decline never deletes**: it sets "declined" with an optional reason and frees the car. An
   already-approved or paid booking can't be declined from Requests — it goes through normal
   cancellation with money rules.

### 2.5 Must be fixed in the same work — open-ended rentals 📅

A rental "with no return date yet" is stored with return = pickup (FACT `rentals/actions.ts:112-114`).
The database protection sees a zero-length period and ignores it, **and creating an open-ended rental
skips the app's overlap check entirely** (FACT `:112-132`; its maintenance check uses a zero-length
window, `:134`). Result: a car out on an open-ended rental can be booked or approved for next week.
**Team decision (§6.1):** block the car until it is returned, with an optional expected-return date. The options were: an open-ended rental either **blocks the car until it is
returned** (simple, but blocks all future bookings on that car, including ones that already exist —
Q10 counts them) or carries an **expected return date** that blocks until then.

### 2.6 Acceptance criteria QA will verify (proposed)

1. A request creates a hold only; car status and the double-booking protection are unaffected; a pending request never shows as RESERVED or ACTIVE.
2. While the hold is live, the public site shows the car unavailable for overlapping dates and refuses a second request.
3. At the hold's end the public site shows the car available with no background job run — tested at the exact second, one second before, and across the March and October clock changes.
4. Two simultaneous public requests for the same slot → exactly one hold.
5. A staff booking over held dates succeeds after a warning; the request becomes Declined ("walk-in") with the acting user recorded.
6. Approval fails cleanly if the request was already handled (one approval, one email), if any confirmed booking, maintenance block or other live hold overlaps, or if the user lacks `requests.decide`; every approval writes an activity-log row.
7. Decline never deletes a row and cannot be applied to an approved or paid booking.
8. The server rejects pickups before the allowed first day, more than 12 months ahead, or longer than 30 days, using local days.
9. A third live hold for the same normalised phone is stored without a hold; an existing client with that phone is reused.
10. If the rate-limit check errors, the request is refused.
11. Albanian copy contains no "e rezervova"; the hold end time is shown in local time.

---

## 3. The eight ADRs in plain language

**Words used once:** *database* = the filing cabinet with all cars, rentals and payments; *schema* =
the cabinet's design; *migration* = a numbered instruction sheet that changes the design, run once,
in order; *production* = the live system; *scratch project* = a throw-away copy for testing;
*RLS / policies* = guards inside the database that check your badge on every drawer, whichever screen
you came from; *middleware* = a receptionist who points people to doors, not a lock; *Save action* =
the code that runs when someone presses Save / Record payment; *service ("master") key* = a key that
skips all guards; *foreign key* = a link like "this payment belongs to that rental" — *cascade* means
deleting the rental silently deletes its payments, *restrict* means the database refuses;
*CI* = a robot that builds and tests every change before it can go live.

### ADR-0001 — Rebuild the database design from production; the repo becomes the single source of truth
- **Proposal:** take a *structure-only* copy of the live database (no customer data), save it as the
  first migration, archive the old loose SQL files, and prove it by rebuilding a scratch database.
- **Why it matters:** today nobody could rebuild the system after an accident. Four tables exist only
  in production (FACT: no SQL for `price_rules`, `promo_codes`, `maintenance_blocks`,
  `rental_conditions`), and `schema.sql` fails on an empty database (FACT `schema.sql:40-41` runs before
  `:83`). Every security fix must be tested against a true copy, or it may behave differently live —
  e.g. lock staff out of handovers on a Saturday.
- **Alternatives:** rebuild by hand from the code (slow, will miss things); only add numbered
  migrations from now on (cheap, never rebuildable).
- **Pros/cons:** exact and fast; costs ~1 hour of your time plus a scratch Supabase project; the copy
  must be checked for secrets before it is saved.
- **If postponed:** database security work (ADR-0003) and database tests can't be done safely; app-only
  fixes can proceed. Don't postpone past the start of SEC-01.
- **What you'll notice:** nothing in the app; you run one export and approve the result.
- **REC: Approve with revisions** — (i) the §5 checks are step 0; (ii) the copy covers structure,
  rules, functions, storage rules and extensions — **never** user accounts, data, secrets or
  passwords — and is reviewed for secrets before saving; (iii) moving old files is a separate approval;
  (iv) a written "drift report" of what production had that the repo lacked.
- Flags: ⚠️ (contains every security rule).

### ADR-0002 — How future database changes are written and applied
- **Proposal:** migration files named by timestamp (strict order), never edited once applied, one
  change per file with purpose/dependencies/check query; each new table brings its own guard rules (no
  "loop over all tables" tricks); agents write, **you apply** — scratch first, then production.
- **Why it matters:** a file run twice or out of order can silently add or skip a security rule. FACT:
  `staff_memberships.sql:48-69` applies its rule to whatever tables exist at that moment; LIVE? if it
  was re-run after `role_permissions` was created, staff may be able to rewrite their own permissions (Q4).
- **Alternatives:** Supabase command-line tool (records what ran automatically); SQL editor + a manual
  log; no convention (today).
- **Pros/cons:** pure process, costs nothing; the command-line tool needs installing and a database
  password kept safe on your own machine.
- **If postponed:** nothing breaks today, but no new migration should be written without it.
- **What you'll notice:** each database change arrives as one file with instructions and a check you run.
- **REC: Approve.** Command-line tool for scratch/CI; for production, your choice — tool, or SQL editor
  with a log line per file. "Rollback notes" should mean "the forward fix we'd apply".
- Flags: ⚠️.

### ADR-0003 — Permissions enforced inside the database and in every Save action
- **Proposal:** the database becomes the real lock (role-aware guards using one helper); every Save
  action runs one `authorize(permission)` check that refuses when in doubt; middleware becomes
  navigation only and fails closed for 2-step login; linked records must belong to the same business;
  master-key file actions only touch that business's own files.
- **Why it matters:** today a staff member with a normal login can, with browser developer tools,
  read revenue, delete payments, change prices, or download every client plus the IBAN via `/export`
  (FACT in code; LIVE? Q3/Q4). An employee leaving on bad terms could take your customer list.
- **Alternatives:** Save-action checks only — fast but bypassable by calling the database directly;
  disable staff logins until later — safe but removes a feature owners use.
- **Pros/cons:** a real boundary that also protects GjejRent and mobile later; the largest M1 item; a
  mistake could lock staff out of daily work → tested on scratch with automated database tests first.
- **If postponed:** safe interim = Save-action checks (SEC-02) + owner-only export (SEC-03), which need
  no baseline. Don't present "role protection" until the database part ships.
- **What you'll notice:** staff see "not allowed" where the matrix says None; a Team screen with the
  six switches.
- **REC: Revise, then approve.** Changes: (i) don't put permissions in login tokens (they stay stale for
  up to ~1 h after someone is removed — ASSUMPTION on the default lifetime); (ii) list the master-key
  actions where the Save check is the only lock (§1.6); (iii) one source of role defaults, in the
  database; (iv) **sequencing**: car and promo writes during handovers move into small functions
  (ADR-0005 slice) **with or before** this; (v) check permissions once per query for speed; (vi) one
  business per account until multi-business is designed (today the membership is picked with an
  unordered `limit(1)` in two places that could disagree — FACT `business.ts:21-26`,
  `middleware.ts:154-159`); (vii) roll out by adding new rules, testing, then removing the blanket rule
  in one step with a written way back. **Requires PDR-0008 first.**
- Flags: ⚠️ primary · 💶 · 📅.

### ADR-0004 — One price calculator on the server for every booking path
- **Proposal:** one server function calculates every price (car, dates, extras, promo, timezone); each
  rental stores how its price was made; a manual price change is a separate, permission-gated, logged field.
- **Why it matters:** the public site charges days × daily price while the back office applies tiers
  and seasonal rules (FACT `s/[slug]/actions.ts:93-94` vs `rental-form.tsx:166`), so a July customer may
  dispute the price at the counter; any staff member can type €50 for a week unnoticed (FACT
  `rentals/actions.ts:140-146`); a weekly tier **and any promo discount** are lost on extension (FACT
  `:484`) and on returning an open-ended rental (FACT `:427`) — both recompute days × daily rate + extras.
- **Alternatives:** keep the browser calculation and have the server re-check it (no record of why);
  a price function inside the database (reusable for GjejRent, but duplicates logic today).
- **Pros/cons:** one truth and explainable invoices; medium size, touches create/extend/return/public.
- **If postponed:** planned for M2 (PRC-01) — acceptable. Cheap M1 interim: only owner/manager may
  submit a typed total.
- **What you'll notice:** the public site shows the same price as the back office; overrides ask for a reason.
- **REC: Approve with revisions** — depends on ADR-0007 (day counting needs the right timezone); the
  calculator lives in app code, not the database, until Stage 2; the server ignores a typed total unless
  the user holds `pricing.override`; the public site applies seasonal rules and tiers.
- Flags: ⚠️ · 💶.

### ADR-0005 — A car's "available / reserved / rented" status is calculated, not stored
- **Proposal:** store only what a human sets (maintenance, unavailable, archived); "rented / reserved /
  available" is always calculated from bookings and maintenance blocks.
- **Why it matters:** cancelling one future booking sets the car "Available" even while it's out with
  another customer (FACT `rentals/actions.ts:514-524`), so the owner may promise it to a walk-in; an
  unapproved web request marks a car RESERVED (FACT `s/[slug]/actions.ts:116-119`); a declined request
  leaves it RESERVED (FACT).
- **Alternatives:** keep the stored status and recompute it automatically after each change (still a
  second truth that drifts); fix only the cancel bug.
- **Pros/cons:** one truth that cannot drift, and it removes staff's need to write car records
  (required by ADR-0003); medium size across dashboard, fleet, public site, calendar.
- **If postponed:** the backlog had it in M2, which **conflicts with M1's security work**.
- **What you'll notice:** car badges always match the calendar; you can no longer set "Rented" by hand.
- **REC: Approve with revisions** — split it: an **M1 slice** (stop writing car status from rentals,
  handovers, returns, cancels and web requests; show the calculated status; check maintenance blocks on
  every booking path; record mileage through a small permission-checked function) and an M2 remainder.
- Flags: 📅 primary.

### ADR-0006 — Never permanently delete financial history
- **Proposal:** rentals are cancelled/voided (reason, who, when), never deleted once confirmed or paid;
  cars archived; money mistakes corrected with refund/adjustment entries; the database refuses deletes
  on financial tables; declined requests get a "declined" state; any legal data purge is a separate,
  owner-only, logged process.
- **Why it matters:** an owner sells an old car and taps Delete — every rental and payment it ever
  earned disappears and last year's revenue silently drops (FACT `cars/[id]/page.tsx:38-44`; payments
  cascade with rentals, `schema.sql:111`). A mistaken Decline can erase an approved, paid booking (FACT).
  Also FACT: deleting a rental ignores errors but still logs "deleted" (`rentals/[id]/page.tsx:38-40`).
- **Alternatives:** hidden "deleted" flags everywhere (easy to leak into reports); copy rows to an
  archive table before deleting (keeps the dangerous button).
- **Pros/cons:** matches how accounting works; medium size (wording, confirm dialogs, database rules
  after the baseline).
- **If postponed:** every press of a delete button loses data permanently. The app part (replace delete
  buttons) can start immediately with no migration.
- **What you'll notice:** "Delete" becomes "Archive" (cars) or "Cancel/Void" (rentals, expenses,
  fines); history stays visible.
- **REC: Approve with revisions** — list the tables (rentals, payments, deposit transactions, expenses,
  fines); add "no delete for any logged-in user" as a database rule; reuse CANCELLED with
  reason/who/when plus a "declined" outcome for requests (with PDR-0007); deleting a whole
  business/account must offer an export first and be an explicit, logged owner action.
- Flags: 💶 primary · ⚠️ · 📅.

### ADR-0007 — All dates and times in the business's own timezone
- **Proposal:** one helper converts between local time and the world reference clock (UTC) and defines
  "today", day and month boundaries using the business's timezone setting; used everywhere; tested
  around daylight-saving changes and midnight.
- **Why it matters:** times are read in the *server's* clock (FACT `rentals/actions.ts:30-35`;
  `s/[slug]/actions.ts:47-48`). If servers run on UTC (ASSUMPTION), a "09:00" pickup is shown as 10:00
  (winter) or 11:00 (summer) Prishtina time; a cash payment at 00:30 on 1 July can count in June;
  reminders can go out on the wrong day. The timezone setting is saved but never used (FACT
  `settings/actions.ts:180`).
- **Alternatives:** hardcode Europe/Tirane everywhere (simple; wrong for any other market and ignores the
  setting); use the browser's clock (unreliable; scheduled jobs have no browser).
- **Pros/cons:** correct and testable; medium size across many files.
- **If postponed:** wrong times continue and every new rental adds history to correct. M2 is acceptable;
  M1 booking rules use Europe/Tirane explicitly in the meantime.
- **What you'll notice:** times match the clock on the wall everywhere, including emails and reports.
- **REC: Revise, then approve** — (i) add a plan for **existing** rentals, which were stored in server
  time and will shift 1–2 h when displayed correctly: a one-time correction you approve, tested on
  scratch first; (ii) keep storing `Europe/Tirane` (same rules as Kosovo's official zone — ASSUMPTION
  from the timezone database, to verify), labelled "Kosovë / Shqipëri" as onboarding already does (FACT
  `onboarding/page.tsx:50`); (iii) reports compute day/month boundaries with the same helper.
- Flags: 💶 (revenue by day/month) · 📅 (pickup/return times).

### ADR-0008 — Automatic quality gate
- **Proposal:** automated tests for calculations (Vitest), database rules (pgTAP) and a short
  click-through of the real app (Playwright), run by GitHub on every pull request; type/lint checks start
  as "report only" and become blocking at zero errors; then remove the "ignore errors at build" setting;
  stop tracking a build cache file; block leftover merge markers.
- **Why it matters:** today a change that breaks pricing or opens a permission hole goes live unnoticed;
  type errors don't stop the build (FACT `next.config.mjs:3-4`); there are no tests at all (FACT).
  Without automated database tests, every M1 claim "staff cannot read finance" is just someone's word.
- **Alternatives:** unit tests + CI only, database tests run by hand; manual checklists only.
- **Pros/cons:** proof for every change, essential for permission work; costs setup time and possibly
  GitHub Actions minutes (ASSUMPTION: the free minutes suffice; the test database runs inside CI at no cost).
- **If postponed:** M1's exit criteria can't be met.
- **What you'll notice:** each pull request shows green/red checks before you merge.
- **REC: Approve** — phase 1 now (calculation tests, report-only checks, merge-marker guard; no database
  needed), phase 2 after ADR-0001 (database tests). CI never holds production secrets.
- Flags: ⚠️ (verifies all of the above).

### 3.1 Order and dependencies (REC)

1. Live checks (§5) + approve ADR-0002.
2. ADR-0001 baseline. In parallel: ADR-0008 phase 1; app-only parts of ADR-0006 (replace delete
   buttons) and ADR-0003 (Save-action checks SEC-02, owner-only export SEC-03).
3. ADR-0008 phase 2 (database tests).
4. ADR-0005 M1 slice + PDR-0007 booking changes + open-ended fix.
5. ADR-0003 database part (SEC-01), then ADR-0006 database part.
6. M2: ADR-0007 → ADR-0004 → ADR-0005 remainder.

| ADR | Security | Financial records | Booking availability |
|---|---|---|---|
| 0001 | ⚠️ | indirect | indirect |
| 0002 | ⚠️ | — | — |
| 0003 | ⚠️ primary | 💶 | 📅 |
| 0004 | ⚠️ | 💶 | — |
| 0005 | — | — | 📅 primary |
| 0006 | ⚠️ | 💶 primary | 📅 |
| 0007 | — | 💶 | 📅 |
| 0008 | ⚠️ verifies all | indirect | indirect |

### 3.2 Acceptance criteria for the permission work (proposed, QA)

1. For every matrix cell, an automated database test as owner, manager and agent (scratch project) allows or refuses read/add/change/delete exactly as the cell says.
2. Calling any Save action directly as a role without the permission returns "not allowed" and changes nothing — including master-key actions.
3. An agent cannot read expenses, fines or reports, cannot write role permissions or memberships, and `/export` refuses them.
4. Deleting rentals, payments, deposit transactions, expenses or fines is refused for every role, owner included.
5. A per-person override cannot grant team, export, IBAN/legal or billing access, even via a crafted form.
6. Every role or permission change writes an activity-log row with who, whom, before and after.
7. A removed member loses access on their next action, not when their login token expires.
8. A user in two businesses is either blocked or always resolved to the same business everywhere.

---

## 4. Plan changes (team decision)

- **Move into M1:** website uses the back office's price calculation (PRC-00); ADR-0005 slice (no car-status side effects; mileage/promo via small functions);
  open-ended rental fix (§2.5); Decline → "declined" state; gate `/dashboard` money cards, `/activity`,
  `/invoice/[id]`; move personal 2-step login/devices to Profile; close the public rate-limit function
  (F11); payments record who recorded them (needed for the cash controls in §1.5).
- **Add to M2:** invoice numbering inside the database with a uniqueness rule (F6); owner-only monthly
  finance export including expenses, fines and deposits (accountant workaround).
- **Housekeeping:** add §7 to `docs/quality/known-issues.md` (done by the Technical Lead, 2026-12-04).

---

## 5. Live database verification — read-only (you run it; we never touch production)

### 5.1 Where to go
1. Open supabase.com → your MenaxhoRentin project.
2. Left sidebar → **SQL Editor** → **New query** (or "+").
3. Paste **one numbered query at a time** → **Run**.
4. Helpful read-only screens (optional): **Database → Tables** (RLS badge per table), **Database →
   Policies**, **Database → Extensions** (look for `btree_gist`, `pg_cron`), **Database → Functions**.
5. **Do not open Table Editor rows** of clients, rentals, memberships or businesses — they contain
   personal data, and none of this needs row contents.

### 5.2 Safety
- **Every query below is a plain `SELECT`** — reading only — and was independently reviewed by QA. None
  contains INSERT, UPDATE, DELETE, ALTER, CREATE, DROP, GRANT or TRUNCATE, and none calls a function that
  changes anything. Queries on system catalogs show *structure*; queries on business tables return
  **counts or totals across all records only** — never names, phones, emails, ID numbers, document paths
  or a single customer's amount.
- The SQL editor runs with full privileges and sees all businesses, so safety comes from the query text.
  **Optional safety belt:** run Q0 once with `begin read only;` as the first line and `rollback;` as the
  last. If the result shows `read_only_on = on`, use the same two lines around every query (the database
  then refuses any change). If the result panel is empty, run the queries without them — they are safe on
  their own.
- If Supabase ever shows a **"destructive operation"** warning, press Cancel and tell us. None of these
  should trigger it.
- **Never send us:** API keys, the service-role key, JWT secret, database password, connection strings,
  `.env` contents, or any customer name, phone, email, ID number or document path. If a result
  unexpectedly shows personal data, don't send it — tell us which query did it.
- An error like *relation … does not exist* **is an answer** — send the error text. If Q16 or Q18 fails
  that way, also delete the line naming that table and run it again.

### 5.3 What to send back
For each query: its number and the result grid (copied as text or a screenshot).
Q5, Q6 and Q8 show rule, function and trigger definitions. The repo's versions contain no personal data
or secrets, but anything created by hand in the dashboard might. **Before sending, scan those results for
an `@`, a long string starting with `eyJ`, or a 36-character id like `1b4e28ba-2fa1-…`; replace any with
`<redacted>` and tell us you did.**

### 5.4 The queries

**Q0 — session check**
```sql
select current_user, current_setting('server_version') as pg_version,
       current_setting('transaction_read_only') as read_only_on;
```
Checks who the editor runs as, the database version, and whether the safety belt is active.

**Q1 — guards switched on for every table** ⚠️
```sql
select c.relname as table_name, c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced,
       (select count(*) from pg_policies p where p.schemaname='public' and p.tablename=c.relname) as policies
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relkind in ('r','p')
order by c.relname;
```
Any `rls_enabled = false` is critical. `policies = 0` with RLS on means only the master key can use the
table (fine for `rate_limits`, a problem for business tables).

**Q2 — unguarded tables reachable by the public or by logged-in users** ⚠️
```sql
select c.relname as table_name,
       has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
       has_table_privilege('anon', c.oid, 'INSERT,UPDATE,DELETE') as anon_write,
       has_table_privilege('authenticated', c.oid, 'SELECT') as auth_select,
       has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE') as auth_write
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relkind in ('r','p') and not c.relrowsecurity
order by 1;
```
Expected: no rows, or every column `false`. Any `true` is urgent.

**Q3 — staff rule per business table (audit P0-1, P0-1b)** ⚠️
```sql
select c.table_name,
       bool_or(p.policyname='members_access')                         as has_members_access,
       max(p.cmd) filter (where p.policyname='members_access')        as members_access_cmd,
       bool_or(p.policyname like 'own %')                             as has_owner_policy,
       count(p.policyname) filter (where p.permissive='RESTRICTIVE')  as restrictive_policies,
       count(p.policyname)                                            as total_policies
from information_schema.columns c
join information_schema.tables t
  on t.table_schema=c.table_schema and t.table_name=c.table_name and t.table_type='BASE TABLE'
left join pg_policies p on p.schemaname='public' and p.tablename=c.table_name
where c.table_schema='public' and c.column_name='business_id'
group by c.table_name order by c.table_name;
```
- `has_members_access = true` with `ALL` and 0 restrictive rules confirms staff can change that table
  freely (P0-1).
- `false` on a business table other than `audit_log`, `business_memberships` and `role_permissions`
  means staff can't use that feature at all (P0-1b) — watch `price_rules`, `promo_codes`,
  `maintenance_blocks`, `rental_conditions`.
- **For `role_permissions`, `true` is critical** (staff could raise their own permissions — see Q4).
- For `email_log`, `true` means any member could alter or delete the email history.

**Q4 — can staff rewrite permissions? (P0-1a)** ⚠️
```sql
select tablename, policyname, cmd, permissive, roles::text as roles, qual, with_check
from pg_policies
where schemaname='public'
  and tablename in ('role_permissions','business_memberships','audit_log','businesses')
order by tablename, policyname;
```
Safe state: `role_permissions` → only `role_perms_read` (SELECT); `business_memberships` → SELECT only;
`audit_log` → SELECT only; `businesses` → `own businesses` (owner) + `members_read_business` (SELECT).
**If `role_permissions` has `members_access`, or any non-SELECT rule appears on memberships or
audit_log, tell us immediately.**

**Q5 — all guard rules, full text (for the baseline)**
```sql
select schemaname, tablename, policyname, permissive, roles::text as roles, cmd, qual, with_check
from pg_policies where schemaname in ('public','storage')
order by schemaname, tablename, policyname;
```
Rule definitions only. Scan before sending (§5.3), then send the whole grid.

**Q6 — database functions**
```sql
select p.proname, pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer, p.provolatile as volatility, p.proconfig::text as settings
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public'
  and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')
order by 1;
```
```sql
select pg_get_functiondef(to_regprocedure('public.my_business_ids()')) as my_business_ids_def;
```
Checks that the membership helper exists and only looks at the signed-in user, and that `rate_limit_hit`
exists — **if it's missing, all rate limits are silently off** (the code fails open) ⚠️. The filter hides
functions belonging to installed extensions. Unknown functions are listed for the baseline. Scan before
sending (§5.3).

**Q7 — who may run those functions** ⚠️
```sql
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as security_definer,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public'
  and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')
order by 1;
```
**`rate_limit_hit` with `anon_exec = true` confirms finding F11** (anyone with the public key can lock an
owner out of login or reset the brute-force counters). `my_business_ids` with `anon_exec = true` is
harmless (it returns nothing to anonymous callers) but should be tidied.

**Q8 — hidden automatic logic (triggers), with secrets masked**
```sql
select event_object_table as table_name, trigger_name, action_timing,
       string_agg(event_manipulation, ',') as events,
       regexp_replace(regexp_replace(action_statement,
         'eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+', '<REDACTED_JWT>', 'g'),
         '(Bearer|apikey|key|secret|token)([^,'')]{0,6})[A-Za-z0-9_\-\.]{16,}', '\1\2<REDACTED>', 'gi') as action_statement
from information_schema.triggers where trigger_schema='public'
group by 1,2,3,5 order by 1,2;
```
The repo defines no triggers, so any row was made by hand in production (often a Database Webhook). **If
a row mentions `http_request`, `net.http_post` or a URL, send only the table, trigger name and the URL's
host name — never the headers.**

**Q9 — double-booking protection and extensions** 📅
```sql
select conname, contype, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = to_regclass('public.rentals') and contype in ('x','c','u','p')
order by conname;
```
```sql
select extname, extversion from pg_extension
where extname in ('btree_gist','pg_cron','pg_net','pgcrypto') order by 1;
```
Expected: a row `rentals_no_overlap`, type `x`, covering `ACTIVE`/`RESERVED`, and `btree_gist` installed.
**No row = no database protection against double bookings** — run Q10 before anyone adds it. A different
condition changes the PDR-0007 analysis. `pg_cron` present = hold clean-up could run inside the database.

**Q10 — existing double bookings and open-ended rentals** 📅 (counts only)
```sql
select
 (select count(*) from public.rentals a join public.rentals b
    on a.vehicle_id=b.vehicle_id and a.id<b.id
  where a.status in ('ACTIVE','RESERVED') and b.status in ('ACTIVE','RESERVED')
    and a.return_at > a.pickup_at and b.return_at > b.pickup_at
    and a.pickup_at < b.return_at and b.pickup_at < a.return_at)                        as overlapping_open_pairs,
 (select count(*) from public.rentals where status in ('ACTIVE','RESERVED') and open_ended)            as open_ended_open,
 (select count(*) from public.rentals where status in ('ACTIVE','RESERVED') and return_at <= pickup_at) as open_empty_or_reversed,
 (select count(*) from public.rentals o join public.rentals x on x.vehicle_id=o.vehicle_id and x.id<>o.id
  where o.open_ended and o.status in ('ACTIVE','RESERVED') and x.status in ('ACTIVE','RESERVED')
    and x.return_at > o.pickup_at)                                                      as bookings_behind_open_ended;
```
`overlapping_open_pairs` must be 0. `open_ended_open` / `open_empty_or_reversed` count live rentals the
protection can't see. `bookings_behind_open_ended > 0` means the open-ended fix needs a data clean-up first.

**Q11 — tables that have no SQL in the repo** (P0-5)
```sql
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema='public'
  and table_name in ('price_rules','promo_codes','maintenance_blocks','rental_conditions')
order by table_name, ordinal_position;
```
A table missing from the result does not exist in production — report which.

**Q12 — columns the code uses: present in production?** (P0-5)
The first six have no SQL anywhere in the repo; the rest are created by loose or migration files that
may never have been run; the last two are expected to be missing today.
```sql
select e.table_name, e.column_name, (c.column_name is not null) as present, c.data_type
from (values
 ('vehicles','weekly_price_cents'),('vehicles','monthly_price_cents'),('vehicles','service_due'),
 ('rentals','discount_cents'),('rentals','promo_code'),('clients','deleted'),
 ('vehicles','cover_position'),('vehicles','service_interval_km'),('vehicles','last_service_km'),
 ('rentals','extras'),('rentals','invoice_no'),('rentals','handed_over_at'),('rentals','signature'),
 ('rentals','pickup_reminded_at'),('clients','documents'),
 ('businesses','timezone'),('businesses','deposits_enabled'),('businesses','monthly_revenue_target_cents'),
 ('businesses','mk_pricing_on'),('businesses','loyalty_discount_pct'),
 ('payments','kind'),('business_memberships','permissions'),('business_memberships','avatar_url'),
 ('payments','created_by'),('rentals','approved_at')
) as e(table_name, column_name)
left join information_schema.columns c
  on c.table_schema='public' and c.table_name=e.table_name and c.column_name=e.column_name
order by 1,2;
```
Any `present = false` among the first 23 is a feature that errors in production. The last two
(`payments.created_by`, `rentals.approved_at`) should be `false` — confirming that "who recorded this
payment" and "when was this approved" aren't stored today.

**Q13 — uniqueness rules** (promo codes, invoice numbers)
```sql
select tablename, indexname, indexdef from pg_indexes
where schemaname='public'
  and tablename in ('price_rules','promo_codes','maintenance_blocks','rental_conditions','rentals','payments')
order by tablename, indexname;
```
Look for promo codes unique **per business** (not globally) and any uniqueness rule on invoice numbers
(none is expected).

**Q14 — what happens on delete (P0-4)** 💶
```sql
select conrelid::regclass as child_table, conname, confrelid::regclass as parent_table,
       case confdeltype when 'a' then 'NO ACTION' when 'r' then 'RESTRICT' when 'c' then 'CASCADE'
                        when 'n' then 'SET NULL' when 'd' then 'SET DEFAULT' end as on_delete
from pg_constraint
where contype='f' and connamespace='public'::regnamespace
order by 1,2;
```
`payments → rentals = CASCADE` confirms deleting a rental silently erases its payments.

**Q15 — "paid" amounts vs the payments ledger** 💶 (counts and one overall total)
```sql
with s as (select rental_id, sum(amount_cents) as ledger from public.payments group by rental_id)
select count(*)                                                        as rentals_total,
       count(*) filter (where r.paid_cents <> coalesce(s.ledger,0))    as mismatching,
       count(*) filter (where r.paid_cents >  coalesce(s.ledger,0))    as cached_higher,
       count(*) filter (where r.paid_cents <  coalesce(s.ledger,0))    as cached_lower,
       coalesce(sum(abs(r.paid_cents - coalesce(s.ledger,0))),0)       as total_abs_diff_cents,
       count(distinct r.business_id) filter (where r.paid_cents <> coalesce(s.ledger,0)) as businesses_affected
from public.rentals r left join s on s.rental_id = r.id;
```
`mismatching = 0` means "who owes me" is consistent; otherwise a reconciliation is needed.

**Q16 — records pointing at another business's data** ⚠️ (counts only)
```sql
select
 (select count(*) from public.rentals r join public.vehicles v on v.id=r.vehicle_id where v.business_id<>r.business_id) as rental_vehicle_mismatch,
 (select count(*) from public.rentals r join public.clients  c on c.id=r.client_id  where c.business_id<>r.business_id) as rental_client_mismatch,
 (select count(*) from public.payments p join public.rentals r on r.id=p.rental_id where p.business_id<>r.business_id) as payment_rental_mismatch,
 (select count(*) from public.deposit_transactions d join public.rentals r on r.id=d.rental_id where d.business_id<>r.business_id) as deposit_rental_mismatch;
```
All four must be 0.

**Q17 — online requests waiting now** 📅 (counts only)
```sql
select status,
       count(*)                                                          as requests,
       count(*) filter (where created_at < now() - interval '24 hours')  as older_than_24h,
       count(*) filter (where created_at < now() - interval '7 days')    as older_than_7d,
       count(*) filter (where pickup_at < now())                         as pickup_already_passed,
       count(*) filter (where return_at - pickup_at > interval '30 days') as longer_than_30d
from public.rentals
where source='online' and approved = false
group by status order by status;
```
```sql
select count(*) filter (where source='online')                          as online_total,
       count(*) filter (where source='online' and approved)             as online_approved,
       count(*) filter (where source='online' and status='CANCELLED')   as online_cancelled
from public.rentals;
```
Shows how many requests are still waiting, how old they are, and whether any are blocking a car as
ACTIVE. It **cannot** measure how fast you answer — approval time isn't recorded and declined requests
are deleted — so the hold length must be validated in pilots.

**Q18 — team setup** ⚠️ (counts only)
```sql
select
 (select count(*) from public.businesses b where not exists
    (select 1 from public.business_memberships m where m.business_id=b.id and m.role='owner')) as businesses_without_owner_membership,
 (select count(*) from public.business_memberships where role='owner')   as owners,
 (select count(*) from public.business_memberships where role='manager') as managers,
 (select count(*) from public.business_memberships where role='staff')   as staff,
 (select count(*) from (select user_id from public.business_memberships group by user_id having count(*)>1) x) as users_in_multiple_businesses,
 (select count(*) from public.business_memberships where permissions is not null) as members_with_overrides,
 (select count(*) from public.role_permissions) as role_default_rows;
```
Shows how many real people the staff-permission gap affects today, and whether anyone belongs to two
businesses (the app could then check permissions in one and show data from the other).

**Q19 — duplicate invoice numbers** 💶
```sql
select count(*) as duplicate_invoice_groups
from (select business_id, invoice_no from public.rentals
      where invoice_no is not null group by 1,2 having count(*)>1) x;
```
Must be 0.

**Q20 — file storage and views** ⚠️
```sql
select id as bucket, public from storage.buckets order by 1;
```
```sql
select c.relname as view_name, c.reloptions::text as options
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relkind='v' order by 1;
```
Expected: `site` and `avatars` public; **`client-docs` and `vehicle-docs` must be `public = false`**.
The `client_stats` view should show `{security_invoker=on}` (otherwise it skips the guards).

**Q21 (optional) — stored car status vs reality** 📅 (counts only)
```sql
select v.status, count(*) as cars,
       count(*) filter (where not exists (select 1 from public.rentals r
          where r.vehicle_id=v.id and r.status in ('ACTIVE','RESERVED'))) as no_open_rental,
       count(*) filter (where exists (select 1 from public.rentals r
          where r.vehicle_id=v.id and r.status='ACTIVE')) as has_active_rental
from public.vehicles v where not v.archived group by v.status order by 1;
```
RESERVED/RENTED rows with `no_open_rental > 0` have a stale status; AVAILABLE rows with
`has_active_rental > 0` are cars that are out but shown as free.

**Removed from the old checklist:** running `rls_verify.sql` / `staff_rls_verify.sql` — they contain an
UPDATE (inside a rolled-back transaction), list business names and need real user IDs, so they are not
strictly read-only. Q3–Q5 answer the same questions from the rule catalog. Tests that log in as
different roles come later, with dedicated test accounts on the scratch project.

### 5.5 What the results decide
| Result | Decides |
|---|---|
| Q4 / Q3: `role_permissions` writable by staff | Becomes the first M1 fix ⚠️ |
| Q7: `rate_limit_hit` callable by anon | Close it early in M1 ⚠️ |
| Q9/Q10: protection missing, double bookings, bookings behind open-ended rentals | Data clean-up before the protection can be added or changed 📅 |
| Q3: missing rules on newer tables | Scope of SEC-01 |
| Q5/Q6/Q8/Q11/Q12 | Content and drift report for the ADR-0001 baseline |
| Q14 | Scope of the ADR-0006 database part 💶 |
| Q15 / Q19 | Whether a money or invoice reconciliation is needed 💶 |
| Q16 | Whether cross-business references already exist ⚠️ |
| Q17 | How many stale requests exist today (hold length still needs pilots) |
| Q18 | How urgent the staff-permission work is in practice |

---

### 5.6 Results — run by the founder on 2026-12-04

All 22 checks came back; nothing sensitive was included. The safety belt was off (Q0), which is fine:
every query only reads. Interpreted by the orchestrator; facts below are **verified live**.

**Good news**
- Every table has its guards switched on (Q1) and nothing is open to the public (Q2).
- **Staff cannot raise their own permissions** (Q3/Q4) — the feared P0-1a problem does not exist.
- No hidden logic: only the two expected database functions (Q6) and no triggers (Q8).
- The four tables missing from the repo exist live, with the expected columns (Q11) — the baseline (ADR-0001) is simpler than feared.
- Data is clean: no double bookings (Q10), the "paid" amounts match the payments (Q15), no record points at another business (Q16), no duplicate invoice numbers (Q19), no stale online requests (Q17).
- Private documents are private (Q20); promo codes are unique per business (Q13).

**Confirmed problems**
| What | Result | Plain meaning | Fix |
|---|---|---|---|
| ⚠️📅 **No double-booking protection in the database** | Q9: `rentals_no_overlap` does not exist | Only the app's own check prevents double bookings, and two bookings made at the same moment can both get through | BKG-00 — add it now; data is clean so it's safe (XS) |
| ⚠️ **The login-protection function is open to anyone** | Q7: `anon_exec = true` on `rate_limit_hit` | Someone with the website's public key could lock you out of logging in, or switch off the protection against password guessing | SEC-08 — close it now (XS) |
| ⚠️ Staff can change any record | Q3: member rule FOR ALL on all 17 business tables | What the code review predicted. Today this affects **1 staff account** (Q18) | SEC-01/02 (M1 as planned) |
| 💶 Deleting a rental erases its money history | Q14: payments, deposits, condition reports CASCADE | As predicted | DAT-01 (M1) |
| 📅 A car is shown as free while it's out | Q21: 1 car AVAILABLE with an active rental | The stored car label has drifted, exactly the ADR-0005 problem | VEH-00 (M1) |
| Client delete/restore doesn't work | Q12: `clients.deleted` missing | Deleting or restoring a client silently does nothing; the client list uses a slower backup path; the clients report is probably empty | DAT-02 — add the column (XS) |
| Deleting an owner's login deletes their whole business | Q14: businesses → users CASCADE | Only matters for account closure | DAT-01 account-closure flow |

**Scale:** 4 businesses, 9 rentals, 5 team accounts (4 owners, 1 staff), no pending web requests
(Q15/Q17/Q18). Changes now carry little data risk — a good moment to fix foundations.

**What changes in the plan:** three tiny urgent database fixes go first (BKG-00, SEC-08, DAT-02), then M1
as planned. See `docs/backlog.md` → M1 order. Results are recorded per issue in `docs/quality/known-issues.md`.

## 6. Who decides what

Following your instruction of 2026-12-04, the specialists made every decision that is theirs to make,
debated where they disagreed, and wrote down the reasoning. Only founder-level items remain for you (§6.2).

### 6.1 Decided by the team (with reasons)

These take effect when you give the M1 go-ahead (§6.2). You can overrule any of them — but you don't need to answer them.

**Who can do what (decided by the Product Manager with the Technical Lead — PDR-0008)**

| Question | Team decision | Why |
|---|---|---|
| Roles for M1 | Owner, Manager, Rental agent (today's "Staff"); matrix §1.3 | Matches how a 10–40 car business is staffed; each extra role multiplies security rules and tests |
| Can agents take payments? | Yes, and never edit or delete them | The counter can't wait for the owner; every payment will show who took it |
| Can agents change prices? | Off by default; you can switch it on per person; a reason is required and shows on your dashboard | Typed prices are the easiest place for money to leak |
| Managers: refund / cancel paid bookings | Yes (refunds capped at what was paid — check added in M1); you can switch cancelling off | A manager runs the day when you're away |
| Agents: cancel unpaid bookings | Yes, but always with a reason; logged and shown on your dashboard | Otherwise it's a quiet way to free a car for a friend (PM addition) |
| Managers: bank details, export, team | No — owner only, permanently | IBAN changes redirect money; export copies the whole customer base; team rights let someone promote themselves |
| Managers: activity log | View only | They supervise staff |
| Agents: decide online requests | Yes; you can switch it off | Same commitment as a phone booking; faster replies win customers |
| Accountant role | Not now; you'll send your bookkeeper a monthly finance export instead | Most small rentals use an outside bookkeeper (assumption — correct us if wrong) |
| Maintenance blocks (taking a car off the road) | Owner and manager; agents see them | It removes a car from sale |
| Personal overrides | You can switch sections and the six switches per person; owner-only items can never be granted | Flexibility without a back door |

**Online requests (decided by the Product Manager with Backend and QA — PDR-0007)**

| Question | Team decision | Why |
|---|---|---|
| Does a web request hold the car? | Yes, briefly: a 6-hour hold (you can choose 2/6/12/24 h) that ends by itself. A hold that would end during the night (21:00–09:00) runs to 10:00 next morning | Your preference: never block a car indefinitely. The night rule stops evening requests from abroad expiring while you sleep (PM addition) |
| Who wins, a walk-in or a web request? | The walk-in. Staff can book over a hold after a warning; the request is declined automatically and recorded | A paying customer at the counter beats an unconfirmed form. Staff get a one-tap WhatsApp message to tell the web customer (PM addition) |
| Earliest / latest / longest online booking | From tomorrow (same day → "call us"), up to 12 months ahead, at most 30 days | Stops fake "block everything for years" requests; same-day needs a phone call anyway |
| Two requests for the same slot | Second one not accepted; the customer is offered other free cars or the waitlist | Simple and honest |
| An expired request whose car is still free | Can still be approved | No reason to lose a customer over a few hours |
| Price at approval if prices changed since | **Honour the price the customer was shown** — it's the quote they accepted; changing it needs the price-override permission. From M1 the website uses the same price calculation as the back office (seasonal rules, weekly/monthly rates), so the quoted price is right | Trust. The PM flagged that otherwise summer web bookings would be honoured at off-season prices — so we moved the website's pricing into M1 |
| Fallback if the hold is too big for M1 | No hold at all (still safe), hold added later | Never back to today's behaviour |

**Open-ended rentals** (no return date yet): the car is blocked **until it comes back**. Staff may add an
*expected return* date; then bookings after that date are allowed. If the car isn't back by then, your
dashboard flags it as overdue, office bookings get a warning, and the website shows the car as unavailable.
*Why:* "availability is never wrong" is the promise you sell. *Debate:* the PM wanted the date to be
required so a forgotten estimate can't block a car's future; the Technical Lead argued that when nobody
knows the date, "not available" is the only honest answer. We chose the Technical Lead's version, with the
screen nudging staff to add an estimate.

**The eight technical foundations (decided by the Technical Lead; QA reviewed — ADR-0001 to 0008)**

An *ADR* is a short written record of a technical decision and why we made it, so future work stays consistent.

| What it's about, in plain words | Team decision |
|---|---|
| **0001** Make an exact, data-free copy of how your live database is built, so the system can always be rebuilt and safely tested | Accepted, with a secrets check before saving the copy |
| **0002** A strict, numbered way of writing every future database change, so nothing is applied twice or out of order | Accepted. Until you're comfortable with a command-line tool, you apply changes by pasting one file into Supabase, following our step-by-step note |
| **0003** The database itself (not just the screens) checks who may see or change what — so one rental company can never see another's data, and staff can only do what their role allows | Accepted with seven safeguards (§3) |
| **0004** One price calculator on the server for every booking, so the website, back office and invoice always agree | Accepted, planned for M2 |
| **0005** A car's "free / reserved / rented" label is calculated from bookings, never typed, so it can't go stale | Accepted; the part security depends on moves into M1 |
| **0006** Financial history is never deleted — cancel, void or archive instead | Accepted |
| **0007** All dates and times follow the business's own clock (Kosovo/Albania), including a one-time correction of past records | Accepted, planned for M2 |
| **0008** An automatic checker that tests every change before it can go live | Accepted; uses free tiers only |

**Plan changes** (§4): the items listed there move into M1/M2 — decided by the PM and Tech Lead.

### 6.2 What we need from you

Only three things are genuinely yours:

**1. Go-ahead to start M1 "Trustworthy core"** — *a founder decision because it changes how security and
financial records work for your customers, and they will notice some changes.*

M1 makes the product safe to sell: staff can only do what their role allows (enforced by the database,
not just hidden buttons); one company can never touch another's data; financial history can't be deleted;
anonymous web visitors can't block your cars; double bookings are impossible, including open-ended rentals;
and every change is automatically tested.

What rental owners will notice:
- "Delete" becomes "Archive" for cars and "Cancel/Void" for rentals, expenses and fines; history stays visible.
- Staff lose access to things their role doesn't allow (finance, export, refunds by default) — owners may get "why can't my employee…" questions; the Team screen explains it.
- Web customers see "held for you until 18:30"; no same-day or past bookings online; requests expire.
- Only the owner can change bank details or export all data.
- Personal 2-step login settings move to each person's Profile.

**Our recommendation: yes.** Without M1 we can't honestly sell "your data and money are safe". Saying
"later" leaves the current risks open (§7). We start with the parts that don't need your database
checks (automatic testing, permission checks in the app, owner-only export, replacing delete buttons)
and do the database-level parts after step 2.

**2. ✅ Done 2026-12-04 — results in §5.6.** ~~Run the read-only database checks in §5~~ — *only you have access to the live database, by design.*
22 copy-and-paste queries; nothing changes; send us the results as described in §5.3. These tell us
whether the problems we found in the code also exist in production, and which fix comes first.

**3. Tell us if any of our assumptions about your market are wrong (§8)** — no decision needed, just
correct us where you know better: agents handle cash at the counter; bookkeepers are external; discounts
are negotiated at the counter; owners reply to web requests within a few hours; same-day online bookings
are rare enough to send to a phone call.

*Not yours to worry about:* the team uses only free tools (a test copy of the database on Supabase's
free tier, GitHub's free testing minutes). If anything would ever cost money, it comes to you first
(PDR-0002). Later, when database changes are ready, you'll apply them to the live system with a
step-by-step note — that safety rule stays.

Already decided and unchanged: PDR-0001…0005. Still open and **not needed for M1**: PDR-0006
(how much MenaxhoRentin costs) — the PM will bring you a recommendation before M3.

---

## 7. New findings from this review (FACT — recorded in known-issues)

| # | Finding | Evidence | Flag |
|---|---|---|---|
| F1 | Open-ended rentals are stored with return = pickup → invisible to the database double-booking protection, **and their creation skips the app's overlap check**; a car out on one can be booked again | `rentals/actions.ts:112-134`; protection `schema.sql:343-356` | 📅 P1 |
| F2 | Decline doesn't reset the car's stored status → car stays RESERVED/RENTED | `requests/actions.ts:74-92` vs `s/[slug]/actions.ts:116-119` | 📅 |
| F3 | Dashboard shows finance cards to every member; `/activity`, `/waitlist`, `/invoice/[id]` not gated | `dashboard/page.tsx:423-455`; `permissions.ts:87-98` | ⚠️ |
| F4 | Rental edit action has no business/role check of its own; updates by id only (database guards are the only protection) | `rentals/[id]/edit/page.tsx:26-133` | ⚠️ |
| F5 | Deleting price rules and maintenance blocks, and deleting/toggling promo codes, isn't limited to the business in code (database guards are the only protection) | `pricing/actions.ts:74`, `marketing/promo-actions.ts:67,77`, `calendar/block-actions.ts:65` | ⚠️ |
| F6 | Invoice number = highest + 1, read then written → two at once can get the same number | `invoice/[id]/actions.ts:22-36` | 💶 |
| F7 | Delete rental ignores errors but still logs "rental_deleted" and redirects | `rentals/[id]/page.tsx:38-40` | 💶 |
| F8 | Role/permission changes aren't written to the activity log | `settings/staff-actions.ts` | ⚠️ |
| F9 | Personal 2-step login and trusted devices sit inside the Settings section | `settings/two-factor.tsx`, `devices-section.tsx` | ⚠️ |
| F10 | `clients.deleted` column used but not created in repo SQL | `clients/[id]/page.tsx:16-40` | — |
| F11 | **The rate-limit function can be called by anyone holding the public key** with any key/limit/window: it can lock an owner out of login, or reset counters to defeat brute-force protection. The app only needs it via the master key. Also fails open on error. | `supabase/migrations/rate_limits.sql:14-44` (grant to anon at `:44`); `src/lib/ratelimit.ts:15-27` | ⚠️ P1 (LIVE? Q7) |
| F12 | Staff handovers/returns write car and promo-code records; blocks role-aware database rules until moved | `rentals/actions.ts:221-241,434-435,519-524`; `handover/actions.ts:33` | ⚠️ |
| F13 | Payments don't record who entered them; recording payments/refunds writes no activity-log entry; refunds have no upper limit | `schema.sql:108-117`; `rentals/actions.ts:272-350` | 💶 |
| F14 | Maintenance-block date matching uses UTC date slices → off by one day around local midnight | `rentals/actions.ts:62-63` | 📅 P2 |
| F15 | Approve sends a confirmation email even when nothing changed (double click → two emails) | `requests/actions.ts:29-60` | P3 |
| F16 | Code comment claims approve/decline "run ONLY for the signed-in business owner" — false; any member can | `requests/actions.ts:9-13` | P3 |
| F17 | Export omits expenses, fines and deposits | `export/route.ts:48,61-66` | ⚠️ (export promise) |

Already in known-issues, confirmed again: payment balance read-modify-write race (#12), extend/return
use the form's car id (#18), unordered membership choice in two places (#19).

---

## 8. Assumptions to validate

- Small Kosovo rentals use an outside bookkeeper rather than an in-house accountant.
- Haggling/discounts at the counter are common; agents need to record cash.
- Owners answer web requests within a few hours (6 h default) — validate in pilots (Q17 can't measure it).
- Customers are often diaspora booking from abroad.
- Servers run on UTC; default login-token lifetime ~1 h; free GitHub Actions minutes suffice;
  `Europe/Tirane` has the same rules as Kosovo's zone; the hosting proxy may or may not let a visitor fake their IP.
- Production matches the repo SQL for the staff rule, owner rules, cascades, function grants and the
  double-booking protection — **this is exactly what §5 verifies**.

_Next step: when you give the M1 go-ahead, the Product Manager writes the M1 requirements, the
Designer the affected screens, and the Technical Lead the technical plans; engineers build in small
steps and QA verifies each one. You get plain-language progress updates and a go-ahead request before
anything goes live._
