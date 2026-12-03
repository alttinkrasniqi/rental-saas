# Glossary (domain language)

One name per concept, everywhere: UI, code, docs. English term = i18n key source; Albanian = UI.
If a term is missing or contested, the Product Manager decides and updates this file.

| Concept | English (code/UI key) | Albanian UI | Notes / code |
|---|---|---|---|
| Vehicle | Car | Veturë / Kerr | table `vehicles`; route `/cars` |
| Fleet | Fleet | Flota | |
| Rental / booking | Rental | Rentë / Qira | table `rentals`; a reservation is a rental in RESERVED |
| Reservation (future rental) | Reserved | E rezervuar | `status = 'RESERVED'` |
| Active rental (car out) | Active | Aktive | `status = 'ACTIVE'`, or RESERVED past pickup (derived, `effectiveStatus`) |
| Completed | Returned / Completed | E kthyer / E përfunduar | `status = 'COMPLETED'` |
| Cancelled | Cancelled | E anuluar | `status = 'CANCELLED'` |
| Online request | Request | Kërkesë | `source='online' and approved=false` |
| Open-ended rental | Flexible rental | Pa datë kthimi | `open_ended = true` |
| Handover (pickup) | Handover | Dorëzimi | `handed_over_at`, handover wizard |
| Return | Return | Kthimi | `returned_at`, `return_mileage` |
| Condition report | Condition report | Raporti i gjendjes | `rental_conditions` (photos, fuel, km) |
| Client / renter | Client | Klient | table `clients` |
| Owner / Manager / Staff | Owner / Manager / Staff | Pronar / Menaxher / Staf | `business_memberships.role` |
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

_Owner: Product Manager · Last reviewed: 2026-12-03_
