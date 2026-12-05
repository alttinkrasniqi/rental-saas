# M1-03 Online requests and availability you can trust

Status: **Approved — M1 go-ahead 2026-12-04** (founder go-ahead for M1; requirements by the team under delegated authority)
Size: **L** (BKG-01 M–L plus VEH-00, BKG-03, PRC-00, BKG-02) · Backlog: BKG-01, BKG-02, BKG-03, PRC-00, VEH-00 (BKG-00 ships first, step 1) · Owner: PM (Arta)
Decisions this implements (not repeated here): [PDR-0007](../../decisions/pdr/PDR-0007-online-request-semantics.md) (hold, parameters, approval rules, open-ended) · [ADR-0005](../../decisions/adr/ADR-0005-derived-vehicle-status.md) (calculated car status, open-ended window) · [ADR-0006](../../decisions/adr/ADR-0006-no-hard-delete-financial.md) · [PDR-0008](../../decisions/pdr/PDR-0008-staff-permission-matrix.md) (`requests.decide`, `pricing.override`)

## Problem & evidence

- A web request today becomes a real booking that blocks the car for everyone, with no time limit, any dates (past, years ahead), no maintenance check; Approve doesn't re-check; Decline deletes and leaves the car "reserved" `[verified: code — PDR-0007 §Problem]`.
- There was no database double-booking protection live `[verified: live DB Q9]` — added by BKG-00 before this work.
- A car on an open-ended rental can be booked again `[verified: code — known-issues #28]`.
- A car is shown free while it is out `[verified: live DB Q21 — 1 car]`.
- The public site prices days × daily price, the back office applies seasonal rules and weekly/monthly rates `[verified: code — s/[slug]/actions.ts:93-94 vs rental-form.tsx]` — a summer web price would be honoured too low.
- No web requests are waiting today `[verified: live DB Q17]`; how fast owners answer is unknown `[assumption — validate with pilots]`.

## Users & context

- **Web customer** (often diaspora, on a phone, maybe abroad, evenings) `[assumption]`.
- **Owner / agent** answering requests between handovers; booking walk-ins at the counter.

## Scope / Non-scope

**In scope:** request states and hold per PDR-0007 (incl. night rule, hold-length setting, date limits, abuse limits, phone normalisation, client reuse); walk-in over a hold; approval and decline rules; open-ended rentals with optional expected return and overdue behaviour; calculated car status everywhere (VEH-00); maintenance blocks on every booking path; public site priced with the back office's calculation (PRC-00).
**Not in scope:** same-day online booking (phone call instead); instant confirmation; online payment (💳, PDR-0002); SMS/WhatsApp API notifications; full server price calculator with snapshot (PRC-01, M2); business-timezone setting (ADR-0007, M2 — M1 uses Europe/Tirane explicitly); choosing pickup/return times on the public form (stays 09:00 / 18:00 local).

## Acceptance criteria

PDR-0007 acceptance criteria 1–14 apply in full; QA tests them as written. Below are the **additional** user-facing criteria and edge cases.

**Public site**
1. Given a customer picks today, Then the form is replaced by "Për sot, na thirrni" with tap-to-call and WhatsApp.
2. Given pickup more than 12 months ahead or a rental longer than 30 days, Then the date picker prevents it and the server refuses it; longer than 30 days shows "Për më shumë se 30 ditë, na kontaktoni" with call/WhatsApp.
3. Given a request with a hold, Then the confirmation shows "Kërkesa juaj u dërgua. Vetura mbahet për ju deri në {HH:mm, dd/MM/yyyy}. Biznesi do t'ju konfirmojë me telefon ose WhatsApp." (local time).
4. Given the same normalised phone already has 2 live holds at this business, When a third request arrives, Then it is saved **without** a hold, the car stays available to others, and the customer sees "Kërkesa juaj u dërgua. Biznesi do t'ju kontaktojë për ta konfirmuar." — no hold promise.
5. Given the rate-limit check errors, Then the request is refused with "Diçka nuk shkoi. Provoni përsëri pas pak ose na thirrni." (never silently accepted).
6. Given "+383 44 123 456", "0038344123456" and "044123456", Then they count as the same phone and reuse the same client.
7. Given a car and dates, Then the price shown equals what the back-office rental form calculates for the same car and dates (seasonal rules, weekly/monthly rates), calculated on the server; a tampered price in the request is ignored. QA compares both for a July week, a 30-day rental and a range crossing a price-rule boundary.
8. Given a car is held, booked, overdue on an open-ended rental, archived, under maintenance (manual or a block on any of those local days), Then it shows unavailable for those dates.
9. The WhatsApp prefill reads "Përshëndetje, sapo dërgova një kërkesë për {car} nga {dd/MM} deri {dd/MM}. A mund të ma konfirmoni?" — never "e rezervova".

**Hold timing (local time, Europe/Tirane)**
10. Order of rules: created + hold length → if that ends between 21:00 and 08:59 it moves to 10:00 the next morning → never later than pickup. Examples for QA (6 h, pickup two or more days away unless stated): created 14:00 → 20:00; 15:00 → 21:00 moves to 10:00; 02:30 → 08:30 moves to 10:00 same morning; 20:00 with pickup tomorrow 09:00 → 09:00.
11. Given O or M (section `website`), When they set the hold length (2 / 6 / 12 / 24 h), Then it applies to new requests only; existing holds keep their end time.

**Requests screen (office)**
12. Each request shows: car, dates, the price shown to the customer, new vs existing client, a countdown "Mbahet edhe 3 orë" / "Afati skadoi" / "Pa mbajtje", tap-to-call and WhatsApp. Declined and expired requests move to a "Historiku" tab; nothing is deleted.
13. Given A with `requests.decide` off, Then they see requests but not Approve/Decline; a crafted request is refused.
14. Given the price calculated today differs from the price shown, When approving, Then the approver sees both ("Klientit iu shfaq {a}. Sot çmimi do të ishte {b}.") and the shown price is kept unless they have `pricing.override` and give a reason.
15. Given approval fails because the car is no longer free, Then the sheet shows "Kjo veturë nuk është më e lirë për këto data", the conflicting dates only (no other customer's name), and three choices: another free car for the same dates with the price difference, decline with a polite WhatsApp, or call.
16. Given Decline, Then the reason is optional, the dates free immediately, and a prefilled WhatsApp is offered: "Na vjen keq, vetura nuk është e lirë për këto data. A ju intereson një veturë tjetër?"

**Walk-in over a hold**
17. Given any user who can create rentals books dates covered by a live hold, Then they see the PDR-0007 warning first; on confirm the booking is saved and the request becomes Declined with reason "Rezervim në zyrë nga {name}" — even if the user lacks `requests.decide`. If the save fails, the request is untouched.
18. Then a one-tap WhatsApp to the web customer is offered right after saving and stays on the declined request: "Na vjen keq, vetura u zu ndërkohë për këto data. A ju intereson një veturë tjetër?"

**Open-ended rentals (BKG-03)**
19. Given a new open-ended rental, Then the form offers "Kthimi i pritshëm (opsional)" with the nudge "Shto një datë të përafërt që vetura të mund të rezervohet pas saj."
20. Given a car with a future booking, When someone creates an open-ended rental without an expected return (or with one after that booking starts), Then refused: "Kjo veturë ka rezervim më {dd/MM/yyyy}. Vendos kthimin e pritshëm para kësaj date ose zgjidh një veturë tjetër."
21. Given a car out on an open-ended rental without an expected return, When anyone tries to book it, Then refused: "Kjo veturë është me qira pa datë kthimi që nga {dd/MM/yyyy}. Mund të rezervohet kur të kthehet, ose vendos kthimin e pritshëm." with a link to the rental (if the user may edit it).
22. Given an expected return is set or moved, Then it is re-checked like a new booking; a clash shows the standard double-booking message.
23. Given the expected return has passed and the car isn't back, Then the rental shows "Me vonesë" on the dashboard, calendar and rental page; later bookings on that car show a conflict warning in the office; the public site shows the car unavailable from now until it is returned.
24. Given existing open-ended rentals at release, Then they block until returned (no guessed dates); any booking already behind one is listed for the owner to resolve before the database protection for open-ended rentals is switched on.

**Calculated car status (VEH-00)**
25. Given any booking, handover, return, extension, cancellation, web request, approval or decline, Then the car's badge is calculated from bookings, blocks and manual state — never stored as a side effect. A web request never changes the badge.
26. Given the car form, Then the manual choices are only "Automatik" (calculated), "Mirëmbajtje" and "E padisponueshme"; "E zënë" / "E rezervuar" can no longer be set by hand.
27. Given the car that is out but shown free today (Q21), Then after release it shows "E zënë" with no manual fix.
28. Given a maintenance block on 15/12 (local), When anyone books with pickup at 00:30 on 15/12 local through the office, the public site or an approval, Then it is refused or shown unavailable.
29. Given an agent does a handover or return, Then mileage and the discount-code counter update without the agent having car-editing rights.

### Copy keys (English key → Albanian; Designer finalises)

| Key (EN) | SQ |
|---|---|
| For today, please call us | Për sot, na thirrni |
| For more than 30 days, contact us | Për më shumë se 30 ditë, na kontaktoni |
| Your request was sent. The car is held for you until {time}. The business will confirm by phone or WhatsApp. | Kërkesa juaj u dërgua. Vetura mbahet për ju deri në {time}. Biznesi do t'ju konfirmojë me telefon ose WhatsApp. |
| Your request was sent. The business will contact you to confirm it. | Kërkesa juaj u dërgua. Biznesi do t'ju kontaktojë për ta konfirmuar. |
| Something went wrong. Try again shortly or call us. | Diçka nuk shkoi. Provoni përsëri pas pak ose na thirrni. |
| Held for {n} more hours | Mbahet edhe {n} orë |
| Hold expired | Afati skadoi |
| No hold | Pa mbajtje |
| History | Historiku |
| Hold length for online requests | Sa mbahet vetura për kërkesat online |
| This request was already handled by a colleague | Kjo kërkesë është trajtuar tashmë nga një koleg |
| This car is no longer free for these dates | Kjo veturë nuk është më e lirë për këto data |
| The customer was shown {a}. Today the price would be {b}. | Klientit iu shfaq {a}. Sot çmimi do të ishte {b}. |
| Booked at the office by {name} | Rezervim në zyrë nga {name} |
| Expected return (optional) | Kthimi i pritshëm (opsional) |
| Add an approximate date so the car can be booked after it. | Shto një datë të përafërt që vetura të mund të rezervohet pas saj. |
| Automatic | Automatik |

Existing keys reused: "Overdue" → "Me vonesë", "Rented" → "E zënë", "Reserved" → "E rezervuar", "Available" → "E lirë", "Maintenance" → "Mirëmbajtje", "Unavailable" → "E padisponueshme".

## Success measure

- Zero double bookings and zero cars blocked by an anonymous request beyond its hold (database check queries, monthly).
- Public price = back-office price for the same car/dates in 100 % of QA comparisons.
- Pilot measures (once approval time is recorded): median and 90th-percentile time to answer a request; share of holds that expire unanswered; share of requests that hit the night rule (PDR-0007 validation).

## Design (Product Designer)

**Mockup/prototype required before implementation** — customers will clearly see these, so the founder sees the mockup (for information): public request flow (same-day, >30 days, confirmation with and without hold); Requests screen (countdown, history, approval sheet, price-difference note, conflict sheet with alternatives); walk-in-over-hold warning and post-save WhatsApp; open-ended expected-return field, nudge, blocked-booking message, overdue badge; car badges and the reduced manual status choice. Link: [`docs/design/mockups/M1-03-online-requests.html`](../../design/mockups/M1-03-online-requests.html) (delivered 2026-12-05, Elira; file name shortened from the earlier placeholder).

**Design decisions** (full table in the mockup):

| # | Decision | Reason |
|---|---|---|
| D1 | Confirmation title "Kërkesa u dërgua"; hold sentence in a highlighted box, time bold, "(ora lokale)" appended | It's a request, not a booking; customers abroad need the time zone |
| D2 | Confirmation primary = "Shkruaj biznesit në WhatsApp" (PRD prefill); Call secondary; one honest line that the car may go to someone else after the hold | WhatsApp is how businesses confirm; sets true expectations |
| D3 | Today stays selectable; picking it swaps the price panel for "Për sot, na thirrni" + Call + WhatsApp | A greyed-out day gives no reason; the card turns a dead end into a lead |
| D4 | >30 days / >12 months use the same "contact us" card | One pattern for all offline cases |
| D5 | No-hold confirmation = same layout without the hold box | No false promise (AC4) |
| D6 | Countdown badges: amber "Mbahet edhe 3 orë", rose under 1 h, neutral "Afati skadoi" / "Pa mbajtje"; sorted soonest first | Urgency at a glance, text + icon |
| D7 | Admin Approve uses cherry primary, not yellow | Yellow is public-site only; today's `requests-list.tsx` uses #FED600 and gray-* (drift to fix) |
| D8 | Approve opens a short confirm sheet | It commits the car and emails the customer; the sheet hosts price note and conflicts |
| D9 | Shown price kept by default; "Ndrysho çmimin" + reason only with `pricing.override` | PDR-0007 D22 |
| D10 | Conflict sheet: dates only, up to 3 alternatives by smallest price difference, then decline-with-WhatsApp and call | Most requests can be saved; three fits a phone |
| D11 | Decline: optional reason chips, WhatsApp prefill shown right after | The message is what matters to the customer |
| D12 | Walk-in: inline amber warning + save button relabelled "Rezervo dhe refuzo kërkesën online"; no extra modal | Read before the tap that matters; one fewer step |
| D13 | After walk-in save: "Lajmëro klientin online" card; button stays on the declined request | AC18 |
| D14 | Open-ended: "Pa datë kthimi" switch reveals the optional expected return with chips +3 ditë / +1 javë / +2 javë | Makes estimating a one-tap habit (PM's concern in PDR-0007) |
| D15 | Overdue: rose "Me vonesë" badge with clock everywhere + banner with Call / WhatsApp / "Vendos datë të re" | Overdue blocks others; next step one tap away |
| D16 | Car status = radio list Automatik (shows calculated badge and why) / Mirëmbajtje / E padisponueshme | ADR-0005; "why" builds trust |
| D17 | Hold length in Website settings: 2/6/12/24 h segmented + "Vlen vetëm për kërkesat e reja" + night-rule sentence | Explains why customers see 10:00 |

**New copy keys introduced by the mockup** (Frontend adds to `dict.ts`): "Request sent" → "Kërkesa u dërgua"; "(local time)" → "(ora lokale)"; "Message the business on WhatsApp" → "Shkruaj biznesit në WhatsApp"; "Not a confirmed booking yet. If the business doesn't answer by then, the car may go to someone else." → "Ende s'është rezervim i konfirmuar. Nëse biznesi s'ju përgjigjet deri atëherë, vetura mund t'i jepet dikujt tjetër."; same-day WhatsApp prefill "Përshëndetje, a keni {car} të lirë për sot?"; "Book and decline the online request" → "Rezervo dhe refuzo kërkesën online"; "Tell the online customer" → "Lajmëro klientin online"; "Applies to new requests only" → "Vlen vetëm për kërkesat e reja".

## Technical plan (Technical Lead)

To be written in `docs/engineering/plans/` (BKG-01/02/03, VEH-00, PRC-00), per PDR-0007 approval rules and ADR-0005 (open-ended window, constraint switch-on order). Fallback to Option A must be decided there before build starts, not mid-way.

## Team decisions & reasoning

| Decision (PM, this PRD) | Why |
|---|---|
| A third request from the same phone gets different copy ("will contact you") | It has no hold; promising one would be untrue |
| Hold length is a Website setting (O, M) | It shapes what the public site promises; Website is where the owner looks for it |
| Changing hold length affects new requests only | A customer was already told a time |
| Night-rule boundary: ends 21:00–08:59 → 10:00 | Makes PDR-0007's "between 21:00 and 09:00" testable at the edges |
| Walk-in auto-decline: WhatsApp offered immediately and kept on the request | The agent at the counter is the one who knows; the message must not depend on someone remembering later |
| Manual car status reduced to Automatik / Mirëmbajtje / E padisponueshme | ADR-0005: only human decisions are stored |
| Public pickup/return times stay 09:00/18:00 local | Fewer moving parts in M1; time choice can come with ADR-0007 |
| Option A fallback chosen in the technical plan, upfront | Switching mid-build wastes work and confuses copy |

## For the founder

Nothing new to decide — hold, night rule, walk-in rule, date limits, honoured price and open-ended behaviour were decided in PDR-0007/ADR-0005 under your M1 go-ahead. You'll see the public-site mockup before build because your customers' customers will notice it; no approval is needed unless you want changes. Assumptions still worth correcting if you know better: owners answer within a few hours; same-day online demand is rare.
