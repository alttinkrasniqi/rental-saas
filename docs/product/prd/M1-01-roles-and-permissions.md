# M1-01 Roles and permissions that really protect the business

Status: **Approved — M1 go-ahead 2026-12-04** (founder go-ahead for M1; requirements by the team under delegated authority)
Size: **L** (SEC-01 is L; the rest M/S) · Backlog: SEC-02, SEC-03, SEC-06, SEC-07, SEC-09 (+ SEC-01 as users see it; SEC-04 rides along) · Owner: PM (Arta)
Decisions this implements (not repeated here): [PDR-0008](../../decisions/pdr/PDR-0008-staff-permission-matrix.md) (matrix, six switches, owner-only list) · [ADR-0003](../../decisions/adr/ADR-0003-authorization-model.md) (how it is enforced) · [decision pack §1, §5.6](../../decisions/founder-decisions-m1.md)

## Problem & evidence

- Role settings only hide pages. Any member can still record or refund money, delete rentals or download every client plus the IBAN by going around the screens `[verified: code — business.ts, members_access]` and the blanket staff rule exists live on all 17 business tables `[verified: live DB Q3, 2026-12-04]`.
- The dashboard money cards, `/activity`, `/export`, `/waitlist` and `/invoice/[id]` open for every member `[verified: code — permissions.ts:87-98]`. Export misses expenses, fines and deposits `[verified: code — export/route.ts]`.
- An agent's own 2-step login and devices live inside Settings, so switching Settings off cuts them off from their own security `[verified: code — settings/two-factor.tsx, devices-section.tsx]`.
- Agents (counter staff) need to view cars, but `/cars` today requires the `cars` section `[verified: code — permissions.ts:90]`, which conflicts with the matrix ("everyone with Rentals sees cars").
- Scale today: **4 businesses, 1 staff account, 0 managers** `[verified: live DB Q18]`. The change touches one real person now, and every business we sign from here on.
- Owners leave agents at the counter and worry about cash and customer lists `[assumption — validate with pilots]`.

## Users & context

- **Owner (Pronar)** — on a phone, between handovers; sets up the team once, checks the dashboard daily.
- **Manager (Menaxher)** — runs the day when the owner is away. None exist yet.
- **Rental agent (Agjent qiraje)** — counter/handover work on a phone or shared desk PC: bookings, handovers, returns, taking cash.

## Scope / Non-scope

**In scope**
1. Every Save/Record/Cancel action checks the person's permission on the server and refuses when in doubt (SEC-02); the database enforces the same rules (SEC-01).
2. Role names in the UI: Pronar / Menaxher / Agjent qiraje (code value `staff` unchanged).
3. Sections as today with **Calendar merged into Rentals**; the six **Leje të veçanta**; owner-only items not grantable.
4. Gated pages (SEC-06): dashboard money cards → `finance`; `/activity` → owner + manager; `/invoice/[id]` → `finance`; `/waitlist` → `clients`; `/cars` viewable with `rentals`, editable with `cars`.
5. A clear "not allowed" experience (below).
6. Export (SEC-03): owner-only, complete, safe to open in Excel, logged.
7. Personal 2-step login and trusted devices move to **Profile** (SEC-07).
8. Team screen (SEC-09) — **mockup first**.
9. Role and permission changes written to the activity log with before/after.
10. Rollout message to existing owners and agents.

**Not in scope (M1):** Accountant role (deferred, PDR-0008 D5); "what I collected today" and cash-per-person (OPS-01, M2); monthly finance export (EXP-01, M2); multi-business accounts (one business per login — a second membership is refused, ADR-0003 §5); full server price calculator (PRC-01, M2); forced 2-step login for staff.

## Acceptance criteria

Roles below: **O** owner, **M** manager, **A** rental agent with defaults unless stated. "Refused" means: nothing changes in the data, the user sees the not-allowed message, no partial write.

**A. Enforcement (the matrix is the test oracle)**
1. Given any cell of the PDR-0008 matrix, When O, M and A each try to view / add / change / remove that record — through the screen *and* by calling the action directly *and* through the database with their own login — Then each is allowed or refused exactly as the cell says. (QA automates this per cell; master-key actions in ADR-0003 §4 are included.)
2. Given A without `payments.refund`, When A submits a refund (crafted form), Then refused.
3. Given A with `finance` off, When A opens `/reports`, `/expenses`, `/fines`, `/invoices` or `/invoice/<id>`, Then they see the not-allowed page, and the dashboard shows no revenue/money cards.
4. Given A with `finance` off, When A opens a rental they are handling, Then they **do** see that rental's price, what's paid and what's owed (needed at handover) — and nothing about other rentals' money beyond what the rental list already shows.
5. Given M, When M tries to change IBAN, fiscal/VAT number, currency, timezone or deposit policy, open Team, or download the full export, Then refused ("Këtë mund ta bëjë vetëm pronari.").
6. Given an owner sets a per-person override, When the override tries to grant Team, export, business identity or billing (including a crafted request), Then refused and nothing is saved.
7. Given O removes M or changes A's role, When that person does their **next** action, Then the new rights apply (not after a login expiry).
8. Given a login belongs to two businesses, When it signs in, Then it is refused with "Kjo llogari është e lidhur me më shumë se një biznes. Na kontaktoni." (live count today: 0 — Q18).
9. Given the business has one owner, When the owner tries to remove themselves or change their own role, Then refused ("Biznesi duhet të ketë të paktën një pronar.").
10. Given a permission check errors (database unreachable, missing membership), Then the action is refused, never allowed; 2-step-login checks in middleware also fail closed (SEC-04).
11. Given an agent with `rentals` but not `cars`, When they open `/cars`, Then they see the list, status and documents read-only, with no Add/Edit/Archive buttons; Given `rentals` is off too, Then not-allowed.
12. Given an agent without `pricing.override`, When they create or edit a rental, Then they cannot set a price different from the calculated one; Given a user **with** it, When they change the price, Then a reason is required ("Arsyeja e ndryshimit të çmimit") and the change is logged. (How the server detects a typed total in M1 is defined in the Tech Lead's SEC-02 plan.)

**B. Not-allowed experience**
13. Given a section is off, Then it is not in the navigation (as today), and its buttons/links do not appear on other pages (e.g. no "Rimburso" on a rental for A without `payments.refund`).
14. Given A types or follows a link to a page they can't open, Then a "Nuk ke qasje" page shows with the explanation and a button back to the Panel — never a silent redirect, blank page or error.
15. Given rights changed while a page was open, When A presses a button that is no longer allowed, Then the action is refused with "Nuk ke leje për këtë veprim. Nëse të duhet, kërkoja pronarit." and the form keeps its inputs.
16. Copy is Albanian by default and available in English; no technical words (no "RLS", "permission denied", error codes).

**C. Export (SEC-03)**
17. Given O, When O downloads the full export, Then it contains every business table they own: cars, clients (incl. archived), rentals (incl. cancelled and declined/expired requests), payments, deposit transactions, expenses, fines, invoices, maintenance blocks, price rules, discount codes, extras catalog, condition reports (data and file names, not the photo files), team members (name, role — no passwords or 2FA secrets), activity log, site settings, business details.
18. Given a business with more than 1,000 rows in a table, When exported, Then every row is included (paged; QA tests with ≥ 2,500 rows).
19. Given a cell starts with `=`, `+`, `-`, `@`, tab or carriage return, When exported as CSV, Then it is neutralised so Excel/Sheets don't execute it, and Albanian characters (ë, ç) open correctly in Excel.
20. Given any export, Then an activity-log row records who, when and what format.
21. Given M or A, When they open `/export` (link, crafted URL), Then not-allowed; the export link is not shown to them.
22. Given a future read-only/suspended subscription (PDR-0006), export stays available to the owner (noted for BIL-01; nothing to build now).

**D. Profile (SEC-07)**
23. Given any member, When they open Profile, Then they can set up/disable their own 2-step login and see/remove their own trusted devices; these no longer appear in Settings.
24. Given A with Settings off, Then A still reaches all of the above.

**E. Team screen (SEC-09) — after the Designer's mockup is accepted**
25. Only the owner can open it. It lists members with role, email and a "Ndryshuar" marker when a person has overrides, with "Kthe në parazgjedhje".
26. Role defaults: Manager and Agjent qiraje each show the seven sections and six Leje të veçanta with one plain-Albanian line each (copy below). Owner column is not editable.
27. A fixed, read-only block "Vetëm pronari" lists: Ekipi dhe lejet · Eksporti i plotë · IBAN, numri fiskal, valuta, zona kohore · Abonimi dhe mbyllja e biznesit. No toggles.
28. The finance switch shows the honest note: "Pa qasje në financa nuk sheh të hyrat, raportet, shpenzimet dhe gjobat. Sheh megjithatë çmimin dhe borxhin e rentës që po e dorëzon — i duhen për dorëzim."
29. Every role/permission change writes an activity-log row: who, for whom, before → after.
30. Works on a 360 px phone: 44 px targets, no horizontal scroll, no grid of checkboxes.
31. SEC-09 is **not released before SEC-02** (the screen must not promise protection that isn't enforced). Until SEC-01 ships, the screen makes no claim about database-level protection.

**F. Rollout**
32. Existing customised role settings carry over for sections. Merge rule: a person's `rentals` access decides; a separate `calendar` setting is dropped. The six switches start at the role defaults. Any stored grant of an owner-only item is ignored.
33. The one-time messages below appear once per person after release, can be dismissed, and are not shown again.

### Copy keys (English key → Albanian; final wording by the Designer)

| Key (EN) | SQ |
|---|---|
| Rental agent | Agjent qiraje |
| Special permissions | Leje të veçanta |
| Record payments and take deposits | Regjistron pagesa dhe merr depozita |
| Refunds and returning deposits | Rimburson dhe kthen depozita |
| Change the price or give a discount | Ndryshon çmimin ose jep zbritje |
| Cancel bookings that already have payments | Anulon rezervime që kanë pagesa |
| Approve or decline online requests | Aprovon ose refuzon kërkesat online |
| Add and edit expenses, fines and invoices | Shton dhe ndryshon shpenzime, gjoba dhe fatura |
| Owner only | Vetëm pronari |
| You don't have access | Nuk ke qasje |
| This part isn't open for your role. If you need it, ask the business owner. | Kjo pjesë nuk është e hapur për rolin tënd. Nëse të duhet, kërkoja pronarit të biznesit. |
| You're not allowed to do this. If you need it, ask the owner. | Nuk ke leje për këtë veprim. Nëse të duhet, kërkoja pronarit. |
| Only the owner can do this. | Këtë mund ta bëjë vetëm pronari. |
| A business needs at least one owner. | Biznesi duhet të ketë të paktën një pronar. |
| Changed | Ndryshuar |
| Reset to default | Kthe në parazgjedhje |
| Reason for the price change | Arsyeja e ndryshimit të çmimit |

## Rollout & communication

**What existing owners will notice:** a Team screen with clearer roles and "Leje të veçanta"; 2-step login now under Profile; Export only for them; "Fshi" disappears from money records (see M1-02).
**What the one existing agent will notice (defaults):** no revenue cards on the Panel; no Export, Activity, Reports, Expenses, Fines, Invoices; no refunds; cannot cancel a booking that has payments; **cannot type a different price** (owner can switch it on). They can still book, hand over, return, take payments and decide web requests.
**Recommendation (PM):** before release, the founder (or we, via a note to the owner) tells that one business what changes for their agent — one conversation avoids a "the app is broken" call on a Saturday.

**In-app message — owners** (card on Panel and Team, once):
- SQ: **"Ekipi tani mbrohet vërtet."** "Secili person sheh dhe bën vetëm atë që ia lejon ti. Agjentët e qirasë nuk i shohin më të hyrat, nuk eksportojnë të dhënat dhe nuk bëjnë rimbursime — përveç nëse ua lejon ti te Ekipi. Pagesat dhe rentat nuk fshihen më: anulohen me arsye dhe mbeten në histori. Verifikimi në dy hapa tani është te Profili." Button: "Shiko Ekipin".
- EN: **"Your team is now really protected."** "Each person sees and does only what you allow. Rental agents no longer see revenue, export data or make refunds — unless you allow it under Team. Payments and rentals are no longer deleted: they're cancelled with a reason and stay in history. 2-step login is now under Profile." Button: "Open Team".

**In-app message — managers and agents** (once):
- SQ: **"Disa gjëra kanë ndryshuar."** "Pronari i biznesit vendos çka mund të bësh në aplikacion. Nëse diçka nuk të shfaqet më, kërkoja pronarit. Verifikimi në dy hapa dhe pajisjet e tua tani janë te Profili."
- EN: **"A few things have changed."** "The business owner decides what you can do in the app. If something no longer shows, ask the owner. Your 2-step login and devices are now under Profile."

## Success measure

- QA: every matrix cell has an automated allow/refuse test, all green in CI (M1 exit criterion).
- Zero support reports of an agent locked out of handover/return/payment in the first 30 days after release `[assumption: support requests reach the founder]`.
- Pilot check: owners can say, unprompted, what an agent can't do (validation question in PDR-0008).

## Design (Product Designer)

**Mockup required before implementation:** Team screen (role defaults, per-person view with overrides, owner-only block, finance note, phone layout); "Nuk ke qasje" page; rental page as A without finance/refund/override (what's hidden vs read-only); Profile with 2-step login/devices; the two rollout cards. Link: [`docs/design/mockups/M1-01-roles-and-permissions.html`](../../design/mockups/M1-01-roles-and-permissions.html) (delivered 2026-12-05, Elira).

**Design decisions** (full table in the mockup):

| # | Decision | Reason |
|---|---|---|
| D1 | Rule: areas you can't use → hidden (nav and cross-links); data you need but can't change → read-only with lock; an action on your record that someone else does → no button + one line saying who | Calm screens, no "where did the price go?", no "the app is broken" calls |
| D2 | Agent rental page: price/paid/owed visible; price field read-only ("Çmimi llogaritet automatikisht"); Rimburso, deposit return/keep and Invoice link hidden; paid-rental cancel replaced by the explanation line; Record payment visible | AC4, AC13; the agent quotes and collects at handover |
| D3 | **Recommendation to Tech Lead: retire the `settings` section switch.** Settings becomes owner-only and leaves the Team screen; stored values ignored, not deleted | After M1 Settings holds only owner-only identity (the `businesses` row is owner-write already — schema.sql:270, live Q4), owner-only Export and the public link; Extras/Reviews → Marketing, 2FA/devices/Language → Profile. A switch that grants nothing undermines trust in the others. **PM: AC26 "seven sections" becomes six.** |
| D4 | Language picker moves to Profile | Personal choice; otherwise D3 removes it from agents |
| D5 | Team tabs "Anëtarët" / "Rolet"; phone shows one role at a time; desktop shows a 3-column matrix with the owner column locked | AC30 (no checkbox grid on phones) |
| D6 | Explicit sticky "Ruaj ndryshimet (n)" save, not save-per-tap | Prevents accidental changes; one log entry with before → after |
| D7 | Switches whose area is off are greyed with "Kërkon: …" | Shows the dependency instead of a switch that does nothing |
| D8 | Per-person override marker (dot + "ndryshuar") per switch; "Ndryshuar" badge on the member; "Kthe në parazgjedhje" | Owner sees who differs from the role at a glance |
| D9 | "Vetëm pronari" block is read-only with lock icons; it names "Cilësimet e biznesit (IBAN, numri fiskal, valuta, zona kohore)" | AC27; can't be granted, so it mustn't look grantable |
| D10 | Finance honest note always visible under the switch | AC28; no tooltips on phones |
| D11 | Changing a person's role confirms that their overrides reset to the new role's defaults | Overrides for the old role are rarely right for the new one |
| D12 | "Nuk ke qasje" page inside the app shell, names the owner, one button "Kthehu te Paneli" | Concrete next step; shows the app works |
| D13 | Refused action → inline rose alert at the top of the same form; inputs kept | AC15 |
| D14 | Rollout messages = dismissible cards at the top of Panel (and Team for owners), "E kuptova" | AC33; no modal blocking counter work |
| D15 | Section "Rentat" labelled "Rentat dhe kalendari" | Makes the Calendar merge visible |

## Technical plan (Technical Lead)

To be written in `docs/engineering/plans/` (SEC-01/02/03/04/06/07). Must cover: the `authorize()` guard and master-key actions list, role defaults in the database, calendar→rentals merge of stored settings, export paging/CSV safety, server treatment of a typed price without `pricing.override`, rollout/rollback per ADR-0003.

## Team decisions & reasoning

| Decision (PM, this PRD) | Why |
|---|---|
| `/cars` viewable with `rentals`; editing needs `cars` | PDR-0008 says agents view cars; today's path rule blocks them — fixes the conflict without a new switch |
| `/waitlist` under `clients` | Waitlist entries are customer contacts; matches IA item UX-05 |
| Dedicated "Nuk ke qasje" page instead of silent redirect | A silent bounce looks like a bug; the owner gets "the app is broken" calls |
| Calendar merge: `rentals` setting wins, `calendar` dropped | Fail closed; the calendar is the same data as rentals (PDR-0008) |
| Export includes the activity log and team list (no secrets) | "Export always available" and complete; owners need the history for disputes |
| Condition photos not in the export file (file names only) | Size; photos stay downloadable per rental. Revisit if an owner leaves and asks |
| A login in two businesses is refused | ADR-0003 §5; live count is 0, so nobody is affected |
| Rollout cards shown once, dismissible | Enough to explain; not nagging |

## For the founder

Nothing new to decide — the roles, switches and owner-only list were decided under PDR-0008 and covered by your M1 go-ahead. One **optional** action: tell the one business that has an agent account what will change for their agent before release (we'll give you a two-line message).
