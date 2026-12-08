# PDR-0007: Online requests — a short hold that expires by itself

- **Status:** Accepted by the team (2026-12-04, Product Manager under delegated authority) —
  **confirmed by the founder 2026-12-08 (F1) with stronger anti-abuse safeguards**, see
  "Founder addendum" below
- **Author:** Product Manager (Arta)
- **Source:** [founder decision pack](../founder-decisions-m1.md) §2 and §6 (D9, D10, D21, D22),
  reviewed by the Technical Lead, Backend Engineer and QA Engineer
- **Related:** PDR-0008 (`requests.decide`, `pricing.override`), ADR-0005 (calculated car status),
  ADR-0006 (no permanent deletes), ADR-0004 (server pricing), ADR-0007 (business timezone)

## In plain words

When a customer sends a request from the public site, the car is **held for them for a few hours**
(6 by default). During that time other website visitors see the car as taken for those dates, but
**the office is never blocked**: a real customer at the counter can always be booked, and the online
request is then declined automatically and recorded. If nobody answers in time, the hold simply ends
— no car is ever blocked forever by an anonymous form. Approving re-checks that the car is really
free, inside the database, in one step. Declining never deletes anything.

## Problem & evidence

Today `[verified: code — src/app/s/[slug]/actions.ts, requests/actions.ts]`: a web request is saved
as a real RESERVED (or ACTIVE) rental and flips the car's status; it blocks other web customers *and*
staff with **no time limit**; past dates and years-long rentals are accepted; maintenance blocks are
not checked; Approve doesn't re-check availability and can send two emails; **Decline permanently
deletes the record** (even an approved, paid one) and leaves the car marked reserved. The customer's
WhatsApp text says "e rezervova" (I reserved), which isn't true.

## Options

| | A. No hold | **B. Short hold that expires (chosen)** | C. Hold until owner acts (today) |
|---|---|---|---|
| Customer | May learn hours later the car is gone | "Held for you until 18:30" | Feels booked but isn't |
| Abuse via anonymous form | None to inventory | Limited to hours, capped per phone and IP | Anyone can block every car indefinitely |
| Owner workload | Decline duplicates, call back losers | One decision per request with a visible deadline | Must clean up every request by hand |
| Build effort | Smallest | Medium | — |

**Decision: Option B.** **Fallback: Option A** if the engineers judge B too large for M1 — A ships with
the same date limits, abuse limits and approval re-check; the hold is added later. **C is rejected.**

## Decision — how the hold works

1. **A request is its own state**: *Requested → Approved / Declined / Expired*. It is never RESERVED
   or ACTIVE and **never changes the car's status**.
2. **Firm for the public, soft for the office.** While held, the public site shows the car unavailable
   for those dates. In the office, **anyone allowed to create rentals** can book a walk-in over a hold
   after a warning (*"Ka një kërkesë online për këto data, mbahet deri në 18:30 — nëse vazhdon, kërkesa
   refuzohet."*). The request becomes Declined with reason "walk-in booked by {name}" — even if that
   person can't decide requests. A real customer at the counter beats an unconfirmed form.
   **Team addition:** the auto-declined request then shows a one-tap prefilled Albanian WhatsApp
   ("Na vjen keq, vetura u zu ndërkohë…") so the web customer isn't left believing the car is theirs.
3. **Expiry needs no background job to be correct**: every availability check compares the hold's end
   with "now". A periodic job only tidies the list.
4. **Expired requests** stay in Requests marked "Afati skadoi" and can still be approved if the car is
   still free **and no other customer's live hold covers those dates**. Old expired/declined requests
   move to history — never deleted.
5. **A second web request for a held slot is not accepted**: the car shows unavailable; offer other
   free cars or "Na lini numrin" (existing waitlist).

### Parameters (D10)

| Parameter | Decision |
|---|---|
| Hold length | **6 h default**; owner can choose 2 / 6 / 12 / 24 h. If pickup is sooner, the hold ends at pickup. Exact moment (created + N real hours), shown in local time |
| Night rule (team addition, see Challenges) | A hold that would end between 21:00 and 09:00 local time is extended to **10:00** the next morning (never past pickup) |
| Earliest online pickup | **Tomorrow** (local day). Same-day requests get "Për sot, na thirrni" with tap-to-call/WhatsApp instead of a form |
| Latest online pickup | **12 months** ahead |
| Longest online rental | **30 days**; longer → "Na kontaktoni" |
| Live holds per normalised phone | **2** per business; a third is stored as a request **without** a hold |
| Second request into a held slot | **Not accepted** |
| Expired but still free | **Can be approved**, if no other live hold covers the dates |
| Walk-in over a hold | **Allowed** for anyone who can create rentals; request auto-declined and recorded |

- "Today/tomorrow" and night hours use **Europe/Tirane** explicitly until ADR-0007 (M2) ships.
- A hold ending exactly when another booking starts does not block it (back-to-back allowed).
- Maintenance blocks count as unavailable on the public site.
- Abuse limits: phone required; phones normalised (+383 / 00383 / 0…, spaces) before comparing; keep
  the per-IP limit and make it **fail safe** (refuse when the check errors); reuse the existing client
  with the same phone instead of creating duplicates.

### Approval rules (all options)

Approval happens **inside the database as one all-or-nothing step**:

1. Check the person may approve (`requests.decide`). Refuse when in doubt.
2. Lock the car for the moment of the decision — the same lock used when creating rentals,
   maintenance blocks and holds, so two simultaneous submissions produce one hold and two approvers
   are handled one after the other.
3. Only a still-pending (or expired) request can be approved; otherwise "Kjo kërkesë është trajtuar
   tashmë nga një koleg" and no second email.
4. Re-check: confirmed bookings, **other customers' live holds**, maintenance blocks (in local days),
   car not archived, dates still valid.
5. **Price (D22 — team decision): honour the price the customer was shown** — it is the quote they
   accepted. If today's calculated price differs, the approver sees a note with both amounts; changing
   the price requires `pricing.override` (PDR-0008) and a reason, and the customer should be told
   before approval. To make the quoted price correct in the first place, the public site uses the
   back office's existing price calculation (seasonal rules, weekly/monthly rates) from M1 — backlog
   PRC-00 (orchestrator + Tech Lead decision; the full server price calculator stays in M2, ADR-0004).
6. Final safety net: the database double-booking protection refuses any overlap and the whole step is
   undone.
7. Record who approved and when in the activity log; send the confirmation email only after success.
8. If the car is no longer free: don't approve; show "Kjo veturë nuk është më e lirë për këto data"
   with choices — another free car for the same dates (with price difference), decline with a polite
   prefilled WhatsApp, or call. Show the conflicting dates, never the other customer's details.
9. **Decline never deletes**: it sets Declined with an optional reason and frees the dates. An approved
   or paid booking can't be declined from Requests — it goes through normal cancellation with money rules.

### Open-ended rentals (D21 — team decision, same work)

An open-ended rental is stored with return = pickup today, so the double-booking protection ignores
it and creation skips the overlap check `[verified: code — rentals/actions.ts]`. **Decision (resolved
by the orchestrator between PM and Tech Lead, recorded in ADR-0005): an open-ended rental blocks the
car until it is returned. Staff may add an optional *expected return* date**; then the block runs until
that date and later bookings are allowed. If the date passes without a return, the rental shows as
**overdue** on the dashboard and calendar, later bookings in the office get a conflict warning, and on
the public site the car counts as unavailable until it is back. Creating an open-ended rental runs the
normal overlap and maintenance checks.

*Disagreement recorded:* the PM proposed making the expected date **required**, so a forgotten estimate
can't block a car's future bookings. The Tech Lead's version won because, when nobody knows the return
date, "not available" is the only honest answer ("availability is never wrong"), and it forces no
invented dates on existing rentals. Mitigation for the PM's concern: the rental screen nudges staff to
add an estimate, and the calendar shows open-ended blocks clearly. Any bookings already behind
open-ended rentals (check Q10) must be resolved before the new protection is switched on.

### Copy (final wording by the Product Designer)

- Customer screen: "Kërkesa juaj u dërgua. Vetura mbahet për ju deri në 18:30. Biznesi do t'ju
  konfirmojë me telefon ose WhatsApp."
- WhatsApp prefill: "sapo dërgova një kërkesë … A mund të ma konfirmoni?" — never "e rezervova".
- Owner sees a countdown per request ("Mbahet edhe 3 orë" / "Afati skadoi"), new vs existing client,
  the price shown to the customer, tap-to-call/WhatsApp.

## Acceptance criteria (QA)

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
12. *(added)* Approval keeps the price stored on the request; a different price is accepted only from a user with `pricing.override` and a reason, and is logged.
13. *(added)* With a 6 h length and pickup two or more days away: a hold created at 20:00 local ends at 10:00 next morning; one created at 14:00 ends at 20:00. With pickup at 09:00 tomorrow, a hold created at 20:00 ends at 09:00 (never after pickup).
14. *(added)* An open-ended rental without an expected return date blocks every later booking on that car until it is returned; one with a date blocks until that date; once overdue, the office shows a conflict warning and the public site shows the car unavailable.

## Founder addendum (2026-12-08, F1): safeguards against hold abuse

The founder approved the 6-hour hold, with one condition: someone must not be able to block many
cars by sending fake requests (e.g. changing phone numbers). The per-phone limit alone does not
stop that, so these safeguards are part of BKG-01/BKG-02 (none needs a paid service, PDR-0002):

| Safeguard | Rule (default) |
|---|---|
| Holds per phone | **2** live holds per normalised phone (unchanged) |
| **Holds per business at once** (new) | At most **3** cars held by web requests at the same time; owner can set 1–10. Further requests still arrive in Requests but **without** a hold — the car stays bookable |
| Requests per device/connection (tightened) | **3 per hour, 6 per day** per IP (today: 10 per hour); refuses when the check errors |
| **Release a hold** (new) | Owner/approver can end any hold with one tap (recorded, request stays visible) |
| **Block a number** (new) | Owner can block a phone number: its future requests are refused politely, existing holds end. Recorded in the activity log; unblock any time |
| Owner alert | Every web request notifies the business (existing email), so abuse is seen quickly |

Phone/SMS verification codes were considered and **not** chosen for M1: they need a paid SMS
provider (PDR-0002). Revisit if pilots show abuse beyond these limits.

## Assumptions to validate in pilots

- **Hold length**: owners answer web requests within a few hours `[assumption]`. Today's data cannot
  measure it (approval time isn't recorded, declines are deleted). Once approval time is recorded,
  measure median and 90th-percentile response time per business; if many holds expire unanswered,
  revisit the default.
- **Same-day demand**: how many customers want a car today (airport, diaspora arrivals)
  `[assumption]`. If frequent, design a same-day path (held until a fixed local time).
- **Night rule** helps more than it hurts `[assumption]` — check how many holds would otherwise expire overnight.
- Customers are often diaspora booking from abroad `[assumption]`.

## What would make us revisit

Pilot data showing most holds expire unanswered (→ longer default or notifications), abuse beyond the
phone/IP limits, or owners asking for instant confirmation on selected cars (former option 3, not in scope).
