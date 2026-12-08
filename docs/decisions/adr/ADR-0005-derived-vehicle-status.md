# ADR-0005: Derived vehicle status

- **Status:** Accepted by the team (2026-12-04, Technical Lead under delegated authority) — takes effect when the founder gives the M1 go-ahead
- **History:** Proposed 2026-12-03 · revised 2026-12-04 per [decision pack §3, §2.5](../founder-decisions-m1.md) (D15, D21 — D21 decided by the team under delegated authority)
- **Milestone:** split — **M1 slice** (VEH-00, before/with ADR-0003), open-ended fix (BKG-03), and **M2 remainder** (VEH-01)
- **Evidence class:** Confirmed by code inspection; live state of `rentals_no_overlap` needs verification (Q9/Q10)

## In plain words
A car's "available / reserved / rented" badge is today a stored label that the app changes as a side
effect — so cancelling one future booking can mark a car "Available" while it is out with another
customer, and a declined web request leaves it "Reserved". We will **calculate** that badge from the
bookings and maintenance blocks every time, and store only what a person decides (in maintenance,
unavailable, archived). You will notice that badges always match the calendar and that you can no
longer set "Rented" by hand. We also close a gap where a car out on a rental "with no return date yet"
could be booked again by someone else.

## Context
`vehicles.status` is stored and mutated as a side effect (booking sets RESERVED for future dates,
cancel sets AVAILABLE without checking other rentals — `rentals/actions.ts:514-524`; web requests set
RESERVED/RENTED — `s/[slug]/actions.ts:116-119`; decline doesn't reset it — known-issues #29), while
`liveVehicleStatus` / `effectiveStatus` derive state from dates. Staff handovers write car and promo
records directly, which blocks role-aware RLS (ADR-0003; known-issues #39). Open-ended rentals are stored
with return = pickup and are invisible to double-booking protection (known-issues #28).

## Decision
Store only manual states (`MAINTENANCE`, `UNAVAILABLE`, archived). "Rented"/"reserved"/"available" are
always derived from open rentals and maintenance blocks via the single availability engine.

### M1 slice
1. Stop writing `vehicles.status` from create, handover, return, extend, cancel, web request, approve
   and decline.
2. Every screen shows the **calculated** status (existing `effectiveStatus` logic, one implementation).
3. Maintenance blocks are checked on **every** booking path (back office, public site, approval),
   using local days in `Europe/Tirane` until ADR-0007 ships (fixes known-issues #41).
4. Mileage at handover/return and the promo usage counter are written through **small database
   functions** that check the caller's permission (`rentals` section) and the rental's business, so
   staff need no write access to `vehicles` or `promo_codes`.
5. Open-ended rentals as below.

### M1 slice — implementation notes (PR 3.4, VEH-00a, 2026-12-08; QA passed with known issues 2026-12-08 — [report](../../quality/qa-reports/2026-12-08-VEH-00a-calculated-status.md))
Points 1–3 are built on branch `veh00a-calculated-status`; point 4 is VEH-00b (step 3.8), point 5 is BKG-03.
- **"Soon" window (known issue #59) — decided by the orchestrator under delegated authority:** a car
  shows **Reserved** only when its next booking's pickup is **today or tomorrow** (Europe/Tirane local
  days). A booking further ahead does not change today's badge; it still blocks its own dates.
- **Calculated status, one implementation:** `calculatedStatuses()` in `src/lib/availability.ts`, used
  by the cars list, the car page and the dashboard. Order: manual MAINTENANCE / UNAVAILABLE → **Rented**
  (open rental whose pickup has arrived, or ACTIVE and handed over early; overdue and open-ended stay
  Rented until returned) → **Maintenance** (a maintenance block covers today) → **Reserved** (soon
  window) → **Available**. Stored RENTED / RESERVED values are ignored.
- **Manual states:** the car page and car form offer only *Automatic (from bookings)* (= no hold,
  stored as AVAILABLE), *Maintenance* and *Unavailable*; the server refuses RENTED / RESERVED from
  the status buttons. A stale RENTED / RESERVED from an old car form is saved as "no hold". Archive
  still stores UNAVAILABLE.
- **Maintenance on every path:** create, edit, extend, public request and approval; days are the date
  typed (or picked on the public site), else the Europe/Tirane day of the stored time. The public page
  shows blocked days as taken (only car + days are sent, never the reason). Decline is not blocked.
- **Return** still copies the odometer to the rental's own car (moves into a function with VEH-00b);
  no other `vehicles` write remains on a booking path (static guard in `veh00a-actions.test.ts`).
- The calendar keeps using only the manual states for its grey "blocked" rows (it already draws
  maintenance blocks and rentals itself).

### M2 remainder (VEH-01)
Migrate stored RESERVED/RENTED/AVAILABLE values away and restrict the column to manual states;
decide on a database-level guard for maintenance blocks; remove remaining reads of the stored value.

## Open-ended rentals (team decision on D21, 2026-12-04)
**Rule:** an open-ended rental blocks its car **until it is returned**. Staff **may** enter an
optional *expected return* date; then the block runs until that date and bookings after it are allowed.

**Why:** availability must never be wrong — that is the product's core promise — while owners can
still take future bookings when the renter gives an estimate. An unknown or forgotten date fails
safe (car stays blocked) instead of being forced into a guess. This rule supersedes the
"expected return date required" wording in PDR-0007 (§Open-ended rentals, acceptance criterion 14)
and BKG-03, which are to be aligned.

Technical shape (exact SQL in the technical plan):
1. New nullable `rentals.expected_return_at timestamptz`, must be after `pickup_at`.
2. **Blocking window** of an open, open-ended rental = `[pickup_at, expected_return_at)`, or
   **unbounded** when no expected return is set. Closed (fixed-date) rentals keep `[pickup_at, return_at)`.
3. **The double-booking protection covers it:** `rentals_no_overlap` is replaced (one migration) by an
   exclusion constraint on that blocking window, for `ACTIVE`/`RESERVED` rentals. Creating an
   open-ended rental runs the same app overlap and maintenance checks as any other rental
   (today it skips them — `rentals/actions.ts:112-134`). Setting or moving the expected return is
   re-checked; a clash returns the existing friendly 23P01 message.
4. **Returning** the car sets the actual return and closes the rental, which ends the block.
5. **Overdue:** if the expected return passes and the car is not back, the dashboard flags the rental
   as overdue, and every later booking on that car whose pickup falls before the car is actually
   returned shows a **conflict warning** (calendar, rental page, dashboard). Because the database
   constraint cannot use "now", this is an app-level check in the availability engine.
   *Refinement:* the **public site** treats an overdue, unreturned car as unavailable from now until
   it is returned (no human there to read a warning); in the office it is a warning, not a block.
6. **Existing data:** today's open-ended rentals have no expected return, so they become unbounded.
   Any booking already behind one (Q10 `bookings_behind_open_ended`) would make the new constraint
   fail. Order: ship the column, the "expected return" field and the app checks first; the owner sets
   an expected return (or resolves the conflict) for each listed rental; only when the read-only count
   is 0 does the founder apply the constraint migration. No automatic guessing of dates.

## Consequences
One truth that cannot drift; removes staff's need to write car records (prerequisite for ADR-0003).
Medium size across dashboard, fleet, public site and calendar. A car on an open-ended rental without an
expected return cannot be booked by anyone until it is returned — intended; the UI must say why and
offer "set expected return".
