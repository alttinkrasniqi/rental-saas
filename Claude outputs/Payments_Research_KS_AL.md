# Online payments for MenaxhoRentin — what actually works in Kosovo & Albania

Researched 2026-12-02. Short version: **your suspicion is right.** A single app can't really sign up a
Kosovo rent-a-car for Revolut + PayPal + Apple Pay + Adyen + Raiffeisen all at once. Most of those
either don't onboard Kosovo-registered businesses or can't pay out to a Kosovo bank. The logos are
mostly **aspirational marketing**. What's real is **local bank virtual-POS gateways + Paysera.**

## The hard truth about the global names

| Processor | Kosovo | Albania | Reality |
|---|---|---|---|
| **Stripe** | ❌ not available | ❌ not available (petitions open; not in Stripe's country list) | Can't onboard KS/AL businesses. Works only via a foreign (US/EU) company. Stripe's Feb-2026 cross-border payout update added N. Macedonia, Moldova, etc. — **not** Kosovo or Albania. |
| **PayPal** | ⚠️ send only | ⚠️ limited | Historically can't *receive* to a KS bank. Not a real merchant-acquiring option. |
| **Revolut Business (acquiring)** | ❌ | ❌ | Revolut merchant acceptance is EEA; KS/AL aren't in it for a locally-registered business. |
| **Adyen** | ❌ for SMBs | ❌ for SMBs | Enterprise acquirer; does not onboard a 15-car Prishtina shop. |
| **Apple Pay / Google Pay** | ✅ *via a gateway* | ✅ *via a gateway* | Not a processor — a card wallet. You get it **free** riding on top of Raiffeisen/Paysera. This is why a competitor can "claim" Apple Pay honestly while really using Raiffeisen underneath. |

So when rentme.al lists "Revolut, PayPal, Apple Wallet, Raiffeisen, Adyen…", the believable part is
**Raiffeisen** (+ Apple/Google Pay through it). The rest is almost certainly a logo wall, or a "bring
your own account if you somehow have one" technicality.

## How rentme.al (and you) actually do it — the BYO-gateway model

Because no mainstream "platform payments" rail (Stripe Connect, Checkout.com, Xendit) onboards Kosovo
sub-merchants, **you cannot be the aggregator that collects everyone's money and splits it.** That path
is both unavailable *and* a regulated-payment-institution headache. The real architecture — almost
certainly what rentme.al uses — is:

> **Each rent-a-car connects their *own* bank/PSP merchant account. MenaxhoRentin just orchestrates the
> checkout (hosted redirect or API) and reconciles the result. The money goes straight to the rent-a-car's
> account. You hold no funds and take no payment risk; the processor's fee is paid by the rent-a-car (their
> bank contract) — exactly the pass-through you described.**

This also means the per-transaction fee is **not your cost** — it's the owner's, just like Fresha charges
the salon, not itself.

## What's actually available (and integratable)

**1. Local bank virtual-POS / e-commerce gateways — the backbone.**
- **Raiffeisen Kosovo E-Commerce** — accepts Visa/Mastercard, **Apple Pay & Google Pay**, Pay-by-Link, a
  Merchant Portal, a WooCommerce plugin, and a developer portal (**RaiAccept**, docs.raiaccept.com) → has
  an API you can integrate once and reuse for every tenant with a Raiffeisen account. Onboarding = apply +
  website audit + contract; funds land next business day. Fees negotiated per merchant (~1.5–3% typical).
- **ProCredit Bank Kosovo** and **TEB** — same idea (e-commerce / virtual POS). ProCredit has a documented
  e-commerce product.
- **Albania:** **BKT**, **Raiffeisen Albania**, **Credins**, **Intesa** offer the same virtual-POS gateways.
- Eligibility everywhere: business registration (ARBK in KS), fiscal certificate (TAK/ATK), merchant agreement.

**2. Paysera — the one cross-border PSP that serves BOTH countries, with an API.**
- Operates in **Kosovo *and* Albania** (business accounts available in both; no enhanced-monitoring flag).
- **Paysera Checkout** + a developer API (developers.paysera.com) and e-commerce plugins.
- Fees (KS page): bank-link 1% (max €0.50), direct bank transfers 0% (BPB/ProCredit/Raiffeisen/NLB/TEB/BKT…),
  SafetyPay 3%. Card fees are on a separate schedule.
- **Why it matters:** *one* integration covers both markets, instead of a different bank API per tenant.

**3. Merchant-of-Record (Paddle, Polar, Lemon Squeezy) — only for YOUR OWN billing, not bookings.**
- MoR = the platform is the legal seller; built for **digital products/subscriptions**, not a third party
  collecting for a physical car rental, and not for splitting to many sub-merchants. Polar supports Albania
  (not Kosovo) as a payout country. **Don't use it for booking payments.** It *could* help solve a separate
  problem (below).

**4. Whop / Shopify — not a fit.**
- **Shopify Payments** isn't available in KS/AL, and Shopify is a storefront platform, not an embeddable
  payments widget for your app. **Whop** is a US/Stripe-based marketplace for digital memberships — wrong
  tool, wrong region. Skip both.

## The separate problem most people miss: how *you* get paid

Collecting the rent-a-car's booking money is the BYO-gateway model above. But **how does MenaxhoRentin
collect its own €25/month subscription from a Kosovo business?** Stripe can't bill you (KS). Options:
**Paysera** (works for KS+AL, can do recurring/invoicing), a **local bank standing order / direct debit**,
or a **Merchant-of-Record (Paddle)** if you incorporate suitably. Flag this early — it's a real dependency
for monetizing, separate from booking payments.

## Recommendation for MenaxhoRentin

1. **Build a provider-agnostic payment seam** — exactly like your AI abstraction (roadmap *parim I*): one
   `src/lib/payments/*` interface (`createCheckout()`, `verifyPayment()`, webhook handler) with swappable
   providers. UI and booking flow built once; the processor is a config per tenant.
2. **Model = BYO merchant account.** The owner connects their own gateway (API keys / merchant ID); money
   goes to them; you never hold funds; fee is theirs. No aggregator licensing, no payout risk.
3. **First integration: Paysera** — one API, covers **both** Kosovo and Albania, lowest friction for you.
   **Second: Raiffeisen (RaiAccept)** — strongest local brand pull in Kosovo + Apple/Google Pay.
4. **For international expansion (the 70-language dream):** the same seam plugs in **Stripe Connect** the
   moment you enter EU markets (where it's available). Balkans = Paysera/bank; EU = Stripe. One interface.
5. **Pass-through fees** to the rent-a-car, surfaced transparently at checkout — your margin stays clean.
6. **Next concrete step:** email Raiffeisen (RaiAccept) and Paysera for API docs + ask specifically whether
   they support a **platform/partner model** (one integration, many sub-merchants) — that single answer
   decides whether you integrate once centrally or per-tenant.

**Do NOT:** try to be the money aggregator/splitter (unavailable in KS + regulated), or lean on
Stripe/Adyen/Revolut/PayPal for the KS/AL market (they won't onboard the shops).

---
*Sources: Raiffeisen Kosovo e-commerce page & RaiAccept portal; Paysera Kosovo checkout + "where Paysera works";
Stripe cross-border-payouts changelog (Feb 2026); Polar merchant-of-record supported countries; ProCredit Kosovo
e-commerce; LES & Partners "Accepting Payments in Kosovo" (2026). Fee figures are provider-stated or advisory
estimates — confirm in a merchant contract before quoting.*
