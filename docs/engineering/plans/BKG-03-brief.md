# BKG-03 founder brief — a car on an open-ended rental must stay blocked

Prepared 2026-12-09 by the Technical Lead. Plain language. Evidence is labelled: *code* = read in the repository, *not verified* = could not check. Steps 3.10 / 3.11 are from [M1-step3-plan](M1-step3-plan.md) §4.4; the rule is [ADR-0005](../../decisions/adr/ADR-0005-derived-vehicle-status.md).

## 1. The problem
An "open-ended" rental has no return date (the customer keeps the car until they bring it back). Today the app stores such a rental with return = pickup, i.e. a booking that lasts **zero minutes**. Result (*code*):
- The database's double-booking guard (`rentals_no_overlap`, the rule that stops two open bookings of one car overlapping) **cannot see** open-ended rentals — a zero-length period overlaps nothing.
- The office form **skips the "is this car already booked?" check** when you tick "flexible" (`src/app/(app)/rentals/actions.ts`, the open-ended branch only checks maintenance, and with a zero-length window).
- The public booking page only looks at pickup/return dates (`src/app/s/[slug]/page.tsx`), so a car that is out on an open-ended rental **shows as free** to web customers.

So a car that is physically out can be sold again. Live data on 2026-12-04 had 0 open-ended rentals (earlier read-only check), so nothing has gone wrong yet — this is a gap, not a known incident `[not re-verified today]`.

## 2. What we would do
Rule (already decided in ADR-0005): **an open-ended rental blocks its car until it is returned.** Staff may optionally enter an *expected return date*; then the block ends there and later bookings are allowed.

- **3.10 — safe, additive part, now.** One new optional field `expected_return_at` on rentals (with a sanity rule: it must be after pickup). Nothing is removed or rewritten, so existing data and screens keep working. The app then: runs the overlap + maintenance checks when you create or edit an open-ended rental; offers the "expected return" field; warns in the office when a car is overdue; makes the public site treat the car as unavailable. The same migration also updates the two online-request checks (inside the BKG-01a functions) so they honour the expected return date instead of treating every open-ended rental as "forever" (*code*: `202612091300_bkg01a_booking_requests.sql`, two places use "infinity") — this is a point I am adding to the plan.
- **3.11 — later, riskier.** Replace the database guard with one that understands open-ended rentals (block from pickup until expected return, or forever if none). Replacing a constraint is a drop-and-re-add inside one transaction, so we only do it after 3.10 is live and the count in section 5 is 0.

## 3. What customers and staff will see
- **Staff:** creating a flexible rental on a car that is already booked is refused with the existing friendly message; a new optional "Expected return" field; overdue open-ended rentals get a warning on the dashboard/rentals list (they never block staff — you can always override in the office).
- **Customers:** web customers will no longer be offered a car that is out on an open-ended rental until it is returned (or past its expected return). This is customer-visible, hence your go-ahead.
- **A car on an open-ended rental with no expected return cannot be booked by anyone until it comes back.** That is intended; the screen will say why and offer "set expected return".

## 4. Risks and how we limit them
- **Existing bookings sitting behind an open-ended rental** would make 3.11 fail. Limit: 3.11 contains a pre-check that stops with a count and changes nothing; the owner sets an expected return per rental first. No automatic guessing of dates.
- **Between 3.10 and 3.11 the database does not yet stop two people saving at the same second** (the app check can race). That is no worse than today; 3.11 closes it.
- **Order matters:** the migration must be applied *before* the new app is deployed (the app will read the new field). Reverse order = errors on the rentals screens.
- **3.11 rollback:** forward-fix only — a prepared file re-adds today's guard. Never "remove it to unblock a booking".
- **Wrong "expected return" typed by staff** makes a car look free early. Limit: it is shown on the rental, in the activity log, and the overdue warning fires when it passes.

## 5. What we need from you
1. **Go-ahead** for 3.10 (customer-visible change: public site hides cars out on open-ended rentals). Recommendation: yes.
2. **Apply the 3.10 migration yourself**, from our step-by-step note (additive, about 5 minutes). We never run it.
3. **Run this read-only count before 3.11** (counts only, no personal data; run after 3.10 is applied). It mirrors exactly what the new guard will refuse. Expected result: `0` `[not verified]`.
```sql
with w as (
  select id, vehicle_id, pickup_at,
         case when open_ended then coalesce(expected_return_at, 'infinity'::timestamptz)
              else return_at end as end_at
  from public.rentals
  where status in ('ACTIVE','RESERVED')
    and (open_ended or return_at > pickup_at)
)
select
  (select count(*) from public.rentals where status in ('ACTIVE','RESERVED') and open_ended) as open_ended_rentals_now,
  (select count(*) from w a join w b
     on a.vehicle_id = b.vehicle_id and a.id < b.id
    and a.pickup_at < b.end_at and b.pickup_at < a.end_at)                                     as clashing_pairs;
```
   `clashing_pairs` must be 0. If it is not, send us the number; we will give you a list of rental IDs to fix. (Note: the older "Q10" query in the decision pack misses two open-ended rentals on the same car, so use this one.)
4. **Apply the 3.11 migration yourself** only after the count is 0 and QA's report is green; we will tell you the day before.

## 6. Size (estimate, not measured)
Plan estimates: 3.10 about 2 days of agent work (S–M), 3.11 about half a day (XS–S), plus an independent QA check on each. Likely longer if the count in section 5 is not 0.

## 7. What is not verified
- Today's number of open-ended rentals and any clashes behind them (needs your count; last live check was 2026-12-04).
- That `rentals_no_overlap` still has the definition in the repo (needs the live check you already run after each migration).
- Nothing for 3.10 is built: no `expected_return_at` exists anywhere in the repo's SQL or code (*code*, searched 2026-12-09). Everything in sections 2–4 is the plan, not delivered work.
- Whether the old public booking path (rentals written directly) is fully gone in production: the online-request flow now stores requests through database functions, but my working copy is behind `origin/main`, so I did not re-read every public file there.

## Note: backlog status is stale
`docs/backlog.md` (not edited) does not match git (*verified with git, 2026-12-09*):
- Branch `bkg01b-requests-server` **is merged**: PR #26 is commit `e23285c` on `origin/main`. It contains BKG-01b, BKG-02 and PAY-02 with QA reports for each (`docs/quality/qa-reports/2026-12-10-*`). Its tip commit `a2bc49a` says "BKG-02 + PAY-02 applied to production 2026-12-09". That claim is the commit message only `[not verified against the live database]`.
- Migrations `202612101200_bkg02_normalize_phone.sql` and `202612101300_pay02_recorded_by.sql` exist on `origin/main`.
- Even `origin/main`'s backlog still reads: PAY-02 "migration not yet applied; QA pending", BKG-02 with no status, BKG-01 "01a pending QA + founder apply" (it was applied 2026-12-09 per commit `0a97967`).
- My local `main` and this working branch are behind `origin/main`; pull before relying on local files.
