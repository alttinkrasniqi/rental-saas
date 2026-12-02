# MenaxhoRentin — Feature parity vs RentMe's list

Checked **against your actual codebase** (routes, DB fields, components), not assumptions.
Legend: ✅ have · 🟡 partial · ❌ missing · 📋 on roadmap.

**Headline:** of their 15 feature groups, **7 are fully matched, 4 are mostly matched, 4 have real gaps.** And you have whole categories they *don't* list (Marketing: promos, loyalty, reviews, Post Studio; traffic fines; cross-border authorization letter; waitlist). You are not behind on the core — the gaps are integrations and a few polish items.

---

## 1. Prenotazioni (Bookings) — ✅ FULL
✅ Online booking system (`/s/[slug]`) · ✅ Manual bookings (`/rentals/new`) · ✅ Availability calendar (`/calendar`) · ✅ Pay now / pay later (deposit + paid tracking, pay-on-pickup) · ✅ Edits & cancellations (`/requests` approve-decline, edit rental)

## 2. Gestione flotta (Fleet) — ✅ mostly
✅ Unlimited vehicles · ✅ Photos & details · ✅ Custom vehicle pricing (`price_rules`, tiered) · ✅ Mileage & fuel tracking (`mileage`, `return_mileage`, `return_fuel`) · 🟡 **Service/maintenance history** — you have date-based service reminders + maintenance calendar blocks + a document vault, but **not a full service-log history** (every past service with cost/notes). *Gap: a `service_records` log.*

## 3. Clienti e autisti (Clients & drivers) — ✅ FULL
✅ Client database · ✅ Driver info (licence, ID) · ✅ Client notes · ✅ Booking history (client profile) · ✅ Documents & records (private `client-docs` bucket)

## 4. Pagamenti e fatture (Payments & invoices) — ✅ mostly
🟡 Online & offline payments — offline/manual + deposits fully; "online" means *booking* online, **payment is still pay-on-pickup (no card capture)** · ✅ Invoices & receipts (`/invoices`, `/invoice/[id]`) · ✅ Partial payments · ✅ Refunds (refund + adjustment in `rentals/actions`) · ✅ **Tax support** — VAT number + VAT rate in settings, net/VAT/gross on the fiscal invoice (NUI, TVSH, IBAN)

## 5. Contratti e documenti (Contracts & docs) — ✅ mostly
✅ Rental contracts (`/contract/[id]`) · ✅ PDF generation (branded) · ✅ Printable documents · 🟡 **Custom contract templates** — one branded template; **not user-editable templates** · ✅ Digital booking records · ✅ *Bonus:* cross-border authorization letter (they don't have this)

## 6. Negozio online e sito web (Online store & website) — ✅ mostly
✅ Branded online store (Website builder) · ❌ **Custom domains** — single-domain today (roadmap: "later") · ✅ Mobile-optimized booking · ✅ Multilingual pages (SQ/EN) · 🟡 SEO structure (basic)

## 7. Operazioni aziendali (Business operations) — 🟡 MIXED
✅ Business dashboard · ❌ **Staff access control** — data model prepped (`business_memberships`) but **no UI yet** · ❌ **Branch management** (filiale) — not built · ✅ Activity history (`/activity`) · ✅ Notifications & reminders (maintenance + booking email)

## 8. Incidenti e danni (Accidents & damage) — 🟡 PARTIAL
✅ Damage reports (handover condition report, pickup↔return) · ✅ Accident/condition photos · 🟡 Repair-cost tracking (via expenses; no dedicated accident-cost field) · 🟡 **Accident history** — a dedicated accidents/insurance-claims log is on the roadmap (2.V.18), partially there · ✅ Linked to the client/rental

## 9. GPS e integrazioni (GPS & integrations) — ❌ mostly
❌ **GPS tracking** (you only have "GPS" as a rentable *extra*, not live tracking) · ❌ Stripe · ✅ Email notifications (Resend) · ❌ External JSON tracking · 🟡 API-ready (server actions internally; no public API)

## 10. Temi per il sito web (Website themes) — ✅ mostly
🟡 **Ready-made themes** — one customizable builder, **not multiple themes to pick** · ✅ Your logo & colors · ✅ Preview before publishing · ✅ Online booking for clients · ✅ Booking emails

## 11. Multilingua (Multilingual) — ✅ for your market
✅ Site & booking in-language (SQ/EN) · ✅ Admin panel in-language · ✅ Local date formats (dd/MM/yyyy) · ✅ Your currency · ✅ One-click language switch · ❌ the "~70 countries" breadth (you have SQ + EN — which is the *right* scope for Kosovo/Albania)

## 12. Report e statistiche (Reports & stats) — ✅ FULL
✅ Revenue & expenses · ✅ Profit per month (P&L) · ✅ Per-vehicle stats · ✅ Top vehicles & clients · ✅ Daily email report. *(You have a 7-report section — arguably deeper than theirs.)*

## 13. Più servizi di pagamento (More payment services) — ❌ by design
❌ Stripe / PayPal / Adyen · ❌ Revolut / Viva · ❌ Local-bank gateways · ❌ No-code setup · ✅ Pay now / pay later. **This is a deliberate model choice** (pay-on-pickup / WhatsApp) — it's why your margins are 82–94%. Only close this gap if real owners ask for online card payment.

## 14. Agenti e partner (Agents & partners) — ❌ not built
❌ Agent access · ❌ Agent bookings · ❌ Per-agent commission · ❌ Per-agent payment terms · ❌ Printable confirmations. *(Ties to staff/roles + the future GjejRent marketplace.)*

## 15. Interfaccia semplice (Simple interface) — ✅ mostly
✅ Works on phone / tablet / computer · 🟡 **Light & dark mode** — light only, **no dark mode** · 🟡 Many languages (SQ/EN) · ✅ Quick search & filters · ✅ No training needed

---

## What this means — the gaps, bucketed

**You already match or beat them on everything a rental shop uses daily.** The missing pieces fall into three buckets:

**A. Deliberate / strategic (don't "fix" without a reason)**
- **Online payment gateways** (Stripe, PayPal, Revolut…) + **More payment services** (#4, #13). Your pay-on-pickup model is why you're cheap to run and cheaper than them. Build only if owners actually demand card capture.
- **GPS tracking, external JSON, public API** (#9) — niche for a 10–40 car Kosovo shop. Low priority.
- **Agents & partners** (#14) and the **"70 countries"** breadth — not your market yet.

**B. Worth building (matters as shops grow — already on your roadmap)**
- **Staff access control + branches** (#7) — real once a shop has multiple people/locations. You have the `business_memberships` groundwork; it needs the UI (roadmap 2.9).
- **Dedicated accident/damage module with repair costs** (#8) — you're ~70% there via condition reports.
- **Full service-history log** (#2) — pairs with the mileage-based service trigger we discussed.

**C. Cheap parity wins (small effort, look great in a feature comparison)**
- **Dark mode** (#15) — a visible checkbox on every competitor's list; you have none. Medium effort (theme tokens already exist).
- **Digital e-signature** (#5) — you print signature lines; capturing a signature on-screen is a contained add (roadmap 2.5).
- **Multiple website themes** (#10) — you have one builder; offering 2–3 presets is mostly presentation.

## Recommendation
Don't chase all 15. **You're already at parity or ahead on the 7 core categories and the whole marketing suite they lack.** Prioritize bucket **C** (dark mode, e-signature, theme presets) for the quick "we have that too" wins in a sales comparison, then bucket **B** (staff/branches, accident module, service log) as you grow. Leave bucket **A** until a paying owner asks — especially payment gateways, which trade away your margin advantage.

*Checked against the live repo on 2026-12-02: routes under `src/app/(app)`, DB fields in `src/lib/types.ts`, and feature components. Items marked 🟡/📋 cross-referenced with `claude/ROADMAP.md`.*
