# Product vision

## One sentence

**MenaxhoRentin is the operating system an independent car rental business runs on** — fleet,
bookings, customers, handovers, money and growth in one Albanian-first tool that works from a phone.

Brand line: *"Menaxhim më i lehtë. Biznes më i madh."*

## Who it is for

Owners and staff of independent rent-a-car businesses, initially in **Kosovo and Albania**,
typically 10–40 vehicles `[assumption from founder; validate with pilots]`. Business-savvy, not
technical, phone-heavy, WhatsApp-first, often cash-based and often without deposits. See
[customer-profiles.md](customer-profiles.md).

## The promise (what must always be true)

1. **A car is never double-booked.** Availability is correct at every moment, from every channel.
2. **Every euro is accounted for.** What was charged, paid, refunded and still owed is always
   right and never silently disappears.
3. **The owner sees the business at a glance** — today's handovers and returns, what is owed,
   which cars earn.
4. **It speaks the owner's language** — natural Kosovo Albanian, local practice (cross-border
   authorization letters, cash, WhatsApp), local formats (`dd/MM/yyyy`, EUR).
5. **Staff can work without seeing what they shouldn't.**

## Strategic intent: lock-in through value

The owner should run so much of the business here — operations, website, customer relationships,
finances, marketing — that leaving would mean dismantling the business. Lock-in comes from value
and data the owner relies on, **never** from contracts or holding data hostage: export is always
available, data is never deleted for non-payment.

## The ecosystem (three stages on shared foundations)

| Stage | Product | What it is | Status |
|---|---|---|---|
| 1 | **MenaxhoRentin** | The operational management platform for rental businesses | Built, hardening |
| 2 | **GjejRent** | A customer-facing marketplace connecting renters with businesses (car-first search across fleets) | Planned, not built |
| 3 | Mobile apps & ecosystem | iOS/Android apps for customers and owners, further expansion | Planned, not built |

The shared infrastructure must eventually serve all three: **availability, pricing, reservations,
authentication, customer data, notifications.** We design those as server-side, reusable
services now — but **we do not build Stage 2 or 3 features before Stage 1 is reliable.**

## What we are not

- Not a generic appointment-booking app: rentals are multi-day date ranges on physical assets with
  condition, mileage, fuel, documents and deposits.
- Not a payment processor or fiscal device (see PDRs).
- Not a GPS/telematics product.

_Owner: Product Manager · Founder-approved direction · Last reviewed: 2026-12-03_
