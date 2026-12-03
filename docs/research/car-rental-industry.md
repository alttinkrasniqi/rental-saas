# Car rental industry knowledge

Purpose: give every agent the domain model of **car rental** — not appointment booking — and
separate sourced facts from assumptions. Research done 2026-12-03 via web search; sources are
mostly vendor pages, directories, rental-company policy pages and travel guides, so **confidence is
moderate at best**. Re-verify before relying on a specific number. Nothing here is customer research.

Confidence labels: **[sourced]** (with link) · **[industry common sense]** (widely known practice,
not sourced here) · **[assumption — validate with pilots]**.

## 1. Why car rental is not appointment booking

| Appointment businesses (Fresha, Booksy…) | Car rental |
|---|---|
| Inventory = staff time in short slots | Inventory = physical vehicles over multi-day date ranges |
| Service ends when the slot ends | The asset leaves the premises; its condition, fuel and km change |
| Price per service | Price depends on duration tiers, season, extras, discounts, sometimes km |
| No-show = lost slot | No-show/late return blocks the next rental; damage = disputes, deposits, insurance |
| Little documentation | Contracts, IDs/licences, condition reports, signatures, cross-border authorizations, fines after the fact |

## 2. The rental lifecycle (domain model)

1. **Fleet & pricing** — vehicle data, documents (registration, insurance, inspection),
   base rates, tiers (day/week/month), seasonal rules, extras/fees.
2. **Inquiry → reservation** — channel (walk-in, phone, WhatsApp, own website, marketplace),
   availability check, quote, confirmation. Online requests may need approval.
3. **Pre-pickup** — reminders, documents, deposit decision, cross-border plans.
4. **Handover (check-out)** — verify ID and licence, contract and signature, condition report with
   photos, km and fuel at pickup, payment/deposit, keys.
5. **On rent** — extensions, early returns, incidents, traffic fines that arrive later.
6. **Return (check-in)** — km and fuel, condition comparison, damage capture, late-return and
   fuel charges.
7. **Settlement** — final total, payments, refunds, deposit return or deduction, invoice.
8. **After rent** — fines matched to the renter by date and car, reviews, loyalty, win-back.
9. **Between rentals** — cleaning, maintenance and service intervals, document renewals.

[industry common sense] Vendors converge on the same scope: reservations, fleet, contracts,
customers, rates, maintenance, reports, damages, fines and insurance —
[sourced: [Capterra car rental software](https://www.capterra.com/car-rental-software/),
[Rental Car Manager features](https://www.rentalcarmanager.com/features/),
[SourceForge car rental category](https://sourceforge.net/software/car-rental)].
Leading tools offer mobile check-in/check-out with photo capture, ID scanning, damage recording and
digital agreements with e-signature [sourced: HQ Rental Software listings —
[GetApp](https://www.getapp.com/car-rental-software/a/hq-rental-software),
[Software Advice](https://www.softwareadvice.com/car-rental/hq-rental-profile/)].
MenaxhoRentin already has handover, condition photos and e-signature (`[verified in code]`).

## 3. Availability

- A vehicle is unavailable when an open rental (reserved or active) overlaps the requested range,
  or a maintenance/service block overlaps it. Back-to-back is allowed when return ≤ next pickup.
- Turnaround buffers (cleaning) are common practice `[industry common sense]`; not modelled today.
- Pending online requests: whether they hold the car is a product decision (open — PDR needed).

## 4. Pricing

- Duration tiers (weekly/monthly cheaper per day), seasonal rules, extras (flat or per day:
  child seat, GPS, extra driver, cross-border), discount codes, one-way and out-of-hours fees.
- **Key metrics** [sourced, mostly vendor blogs — treat benchmarks as rough]:
  - **Fleet utilization** = rented days ÷ available days. Targets quoted 70–85%; Euromonitor reports
    US industry utilization around 62% [[Euromonitor](https://www.euromonitor.com/article/lean-fleets-improve-us-car-rental-economics-but-amplify-disruption-risk)].
  - **RevPAC** (revenue per available car per day) = rental revenue ÷ (fleet size × days), the
    rental analogue of hotel RevPAR [[Auto Rental News](https://www.autorentalnews.com/articles/are-you-tracking-the-right-metrics-in-revenue-management)].
  - **ADR** (average daily rate). Pricing only for utilization can mean renting too cheaply
    [[Auto Rental News, rate management](https://www.autorentalnews.com/articles/5-key-factors-driving-effective-rate-management)].
- Product implication: reports should eventually show utilization, ADR and RevPAC per car and per
  period `[proposal]`.

## 5. Deposits, damage, fuel, late returns

- Large operators treat the deposit as a card **hold** that secures damage excess, fuel, late
  return and extras, released after return [[Sixt deposits](https://www.sixt.com/help-center/app/articles/deposits/),
  [Europcar deposit policy](https://www.europcar.com/en-pl/p/legal-information/deposit-policy)].
  Deposit size often tracks the damage excess and drops when the renter buys excess reduction (Europcar).
- Full-to-full fuel is the common policy; missing fuel is charged at a premium
  [[Booking.com guide](https://www.booking.com/guides/article/cars/understanding-rental-car-fees-and-charges.html)].
- Photos at pickup and return are the standard defence in damage disputes (same source).
- **Local reality** `[assumption — validate with pilots]`: many small Kosovo/Albania operators work
  in cash and without deposits; this is why `deposits_enabled` defaults to off. How they manage
  risk instead (ID copies, trusted clients, word of mouth, informal blacklists) is unknown —
  top validation question.

## 6. Cross-border (Kosovo ↔ Albania / North Macedonia / Montenegro)

- Kosovo is **not part of the Green Card insurance system**; travellers commonly buy temporary
  border insurance [[RAC Kosovo](https://rac.co.uk/drive/travel/country/kosovo),
  [Chasing the Donkey](https://chasingthedonkey.com/rent-a-car-kosovo-driving-in-kosovo)] — single-blog prices are unreliable.
- International brands in Kosovo generally allow Albania and North Macedonia; some charge a fee,
  some require notifying the office; unauthorized crossing voids protections or incurs penalties
  [[Sixt Kosovo](https://www.sixt.com/rental-information/ks/car/),
  [Budget Prishtina](https://www.budget.com/amp/en/locations/ks/prishtina/j8n),
  [Enterprise Pristina](https://enterprise.com/en/car-rental-locations/rs/pristina-jjka.html)].
- MenaxhoRentin already generates a cross-border **authorization letter** (`[verified in code]`).
  A cross-border fee as an extra is supported via the extras catalog.

## 7. Demand pattern

- Strong summer peak driven by the diaspora; in 2021 rental cars were reported nearly unavailable
  during the July influx [[Prishtina Insight](https://prishtinainsight.com/diaspora-kosovars-flood-home-after-year-of-absence/)]
  (pandemic-rebound year — not a typical baseline). Pristina International Airport is the country's
  only international airport.
- Implication: seasonal price rules, availability accuracy and fast online request handling matter
  most in June–August `[assumption]`.

## 8. Regulation touching the product (not legal advice)

- **Fiscalization (Kosovo):** rules changed in 2025–2026 (Administrative Instruction 01/2025,
  e-fiscalization of tax blocks from July 2025, AI 01/2026 for devices/systems/software)
  [[Boga & Associates](https://bogalaw.com/library/08-2025.html),
  [VATupdate 2026](https://www.vatupdate.com/2026/07/01/kosovo-2026-fiscalization-efs-transition-and-hardware-device-continuity/)].
  Our position: we do not issue fiscal receipts; invoices are proforma; disclaimer shown (PDR-0004).
  Revisit if pilots require fiscal integration.
- **Personal data (Kosovo):** Law No. 06/L-082 on Protection of Personal Data, supervised by the
  Information and Privacy Agency [[DLA Piper](https://www.dlapiperdataprotection.com/index.html?c=XK&t=law)].
  We store renter IDs, licences and document scans → access control, retention and export/deletion
  rules must be documented. Rules on copying ID documents were **not found** — open question for a
  local adviser.
- Albania equivalents: not researched yet (backlog).

## 9. Competitive landscape (only what is sourced)

- Directories list many car rental tools for small operators (e.g. HQ Rental Software, RentSyst,
  Toprent.app, Rently, CarCEO) with prices from a few dollars to €100+/month; listings disagree on
  prices — verify on vendor pages [[Capterra small business](https://www.capterra.com/car-rental-software/s/small-businesses/),
  [GetApp](https://www.getapp.com/retail-consumer-services-software/car-rental/org/small-business/)].
- Local competitor noted by earlier research: rentme.al (feature list compared in
  `Claude outputs/Feature_Parity_vs_RentMe.md`; their claims were not independently verified).
- **Rule:** never state a competitor capability without a link and date.

_Owner: Product Manager · Last reviewed: 2026-12-03_
