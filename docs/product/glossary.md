# Glossary (domain language)

One name per concept, everywhere: UI, code, docs. English term = i18n key source; Albanian = UI.
If a term is missing or contested, the Product Manager decides and updates this file.

| Concept | English (code/UI key) | Albanian UI | Notes / code |
|---|---|---|---|
| Vehicle | Car | Veturë / Kerr | table `vehicles`; route `/cars` |
| Fleet | Fleet | Flota | |
| Car status (badge) | Available / Reserved / Rented / Maintenance / Unavailable | E lirë / E rezervuar / E zënë / Mirëmbajtje / E padisponueshme | **calculated** from open rentals + maintenance blocks (ADR-0005, `calculatedStatuses`); Reserved = next pickup today or tomorrow (Europe/Tirane); only Maintenance / Unavailable are set by hand |
| Rental / booking | Rental | Rentë / Qira | table `rentals`; a reservation is a rental in RESERVED |
| Reservation (future rental) | Reserved | E rezervuar | `status = 'RESERVED'` |
| Active rental (car out) | Active | Aktive | `status = 'ACTIVE'`, or RESERVED past pickup (derived, `effectiveStatus`) |
| Completed | Returned / Completed | E kthyer / E përfunduar | `status = 'COMPLETED'` |
| Cancelled | Cancelled | E anuluar | `status = 'CANCELLED'` |
| Online request | Request | Kërkesë | today `source='online' and approved=false`; becomes its own state Requested → Approved / Declined / Expired (PDR-0007, BKG-01) |
| Open-ended rental | Flexible rental | Pa datë kthimi | `open_ended = true` |
| Handover (pickup) | Handover | Dorëzimi | `handed_over_at`, handover wizard |
| Return | Return | Kthimi | `returned_at`, `return_mileage` |
| Condition report | Condition report | Raporti i gjendjes | `rental_conditions` (photos, fuel, km) |
| Client / renter | Client | Klient | table `clients` |
| Owner / Manager / Rental agent | Owner / Manager / Rental agent | Pronar / Menaxher / Agjent qiraje | `business_memberships.role` = `owner` / `manager` / `staff` (PDR-0008) |
| Rental agent | Rental agent | Agjent qiraje | UI name for role `staff` (code value unchanged). Replaces "Staf" in the UI. Works the counter: bookings, handovers, returns, records payments |
| Sensitive switch (permission) | Special permission | Leje e veçantë | One of six per-person switches for risky actions: `payments.record`, `payments.refund`, `pricing.override`, `rentals.void`, `requests.decide`, `finance.write` (PDR-0008). Code/docs say "sensitive switch"; UI says "Leje të veçanta" — plainer for owners than "e ndjeshme" |
| Hold (on an online request) | Hold | Mbajtje | Time-limited block on the **public site only**; never blocks the office; ends by itself (PDR-0007). Customer copy uses the verb: "Vetura mbahet për ju deri në 18:30" |
| Expired request | Expired | Kërkesë e skaduar | Hold time passed without a decision; badge "Afati skadoi"; can still be approved if the car is free |
| Declined request | Declined | Kërkesë e refuzuar | Request turned down (by a person or automatically by a walk-in booking); kept in history, never deleted |
| Void | Void | Anulim (me pagesë) | Cancelling a booking that already has money on it; ends as Cancelled ("E anuluar") plus a refund/keep decision; switch `rentals.void`. Payments themselves are never voided — they are corrected with an adjustment |
| Daily rate | Daily price | Çmimi ditor | `daily_price_cents`, `daily_rate_cents` |
| Tier prices | Weekly / Monthly price | Çmimi javor / mujor | `weekly_price_cents`, `monthly_price_cents` |
| Seasonal price rule | Price rule | Rregull çmimi | table `price_rules` |
| Discount code | Discount code | Kod zbritjeje | table `promo_codes` |
| Extras & fees | Extras | Shtesa | `rental_extras` (catalog), `rentals.extras` (snapshot) |
| Payment | Payment | Pagesë | table `payments` (`kind`: payment/refund/adjustment) |
| Balance owed | Owed / To collect | Për t'u paguar / Borxh | `total_cents − paid_cents` (derived) |
| Deposit | Deposit | Depozitë | optional, `deposits_enabled`; `deposit_transactions` |
| Maintenance block | Maintenance | Mirëmbajtje / Servis | table `maintenance_blocks` |
| Traffic fine | Fine | Gjobë | table `traffic_fines` |
| Cross-border authorization letter | Authorization | Autorizim | `/authorization/[id]` |
| Public booking site | Website / Booking site | Faqja | `/s/<slug>`, `site_settings` |
| Lead / waitlist entry | Lead | Kërkesë për veturë / Lista e pritjes | table `leads` |
| Business (tenant) | Business | Biznesi | table `businesses` |

Format rules: dates `dd/MM/yyyy`, times `HH:mm` 24h, money EUR via `formatMoney` from integer cents.

_Owner: Product Manager · Last reviewed: 2026-12-04_
