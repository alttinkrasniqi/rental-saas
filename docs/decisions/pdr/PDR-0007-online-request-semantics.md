# PDR-0007: Do pending online requests hold the car?

- **Status:** Open — founder decision needed before M1 online-booking fixes

## Problem
Today an unapproved online request is stored as RESERVED (or ACTIVE if pickup is in the past) and changes `vehicles.status`, so anonymous visitors can block real inventory `[confirmed by code inspection: src/app/s/[slug]/actions.ts]`.

## Options
1. Pending requests **do not** hold the car; the owner sees conflicts at approval time.
2. Pending requests hold the car for a short window (e.g. 2–24 h) and then expire.
3. Instant confirmation (no approval) for selected cars/businesses.

## PM recommendation
Option 2 with a short, configurable window, plus date bounds (no past pickups, maximum duration). Validate with pilots how fast owners respond to requests.
