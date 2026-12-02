# MenaxhoRentin — Pricing Model Decision

**Role:** SaaS monetization strategist · **Question:** what is the right *pricing model* (not just the number) · **Your instinct:** €2 per active car per month · **Market:** Kosovo + Albania, rent‑a‑car SMBs.

---

## The verdict (decisive, then the math)

**Keep per‑active‑car as the metric. It is the correct value metric — don't change it.**

**But "€2 per car and nothing else" is the wrong *model*.** Pure linear per‑car underprices your smallest customers below what they cost to serve, caps your revenue, and makes the product *signal* "cheap tool" in a market where you're trying to establish trust. The fix is three structural changes that keep your simple story intact:

1. **Add a floor.** Headline it honestly as *"€25/month — includes up to 12 cars — then €2 per extra car."* The €2 stays the memorable hook; the floor protects the bottom.
2. **Make the €2 buy the *whole* suite** (booking, pricing & promos, coupons, loyalty, reviews, Post Studio, WhatsApp tools). That's what turns a price into a Grand Slam Offer — the value stack dwarfs the price.
3. **Price in EUR, not USD.** Kosovo uses the euro; every serious competitor quotes USD/EUR. Owning the euro number is part of being the local‑native choice.

**Why I'm confident, in one line:** because you don't process payments, your cost‑to‑serve is almost pure infra (~€4–5/customer/month, flagged below), so this isn't a margin question — it's a *capture* and *positioning* question, and on those grounds €2‑flat leaves ~20% of revenue on the table (modeled) for zero adoption benefit over €2‑with‑a‑floor.

---

## A. Value‑metric decision + rubric

A value metric is the unit you charge by. I scored the five candidates against five tests. A good metric (1) tracks the value the customer *receives*, (2) grows as the customer grows, (3) is dead simple to understand, (4) is hard to game, (5) has low friction at entry.

| Metric | Tracks value | Grows w/ customer | Simple | Hard to game | Low entry friction | Verdict |
|---|---|---|---|---|---|---|
| **Active car / month** | ✅ more cars = more bookings = more pain solved | ✅ | ✅ "€2 a car" | ⚠️ needs an "active" definition | ✅ 5 cars = cheap | **WINNER** |
| Per booking / reservation | ✅✅ best value‑alignment | ✅ | ⚠️ unpredictable bill | ❌ **punishes logging bookings** — fatal for a system of record | ✅ | **Reject** |
| Flat tiers (pick‑a‑box) | ⚠️ weak at band edges | ⚠️ steps, not smooth | ✅✅ | ✅ | ✅ | Fallback |
| Per seat / user | ❌ rental shops have few staff | ❌ | ✅ | ✅ | ✅ | Reject |
| % of revenue (Fresha/Levy style) | ✅✅ | ✅ | ❌ | ❌ | ❌ | Reject — needs you in the payment flow; you're not |

**Why per‑car wins here specifically:** it's the one metric that is simultaneously (a) honest about value — a 40‑car operation genuinely gets ~8× the value of a 5‑car one, and pays ~3×; and (b) understandable by a non‑technical owner in two seconds, which in this market is worth more than theoretical precision. Per‑booking would align value even better **but it's disqualified**: your product only works if owners log *every* booking, and a per‑booking price gives them a reason not to. Never put a tax on the behavior your product depends on.

**The one definition you must nail:** *active car* = a vehicle that was listed/available for rent at any point in the billing month. Publish it, so "active" can't drift into a billing argument.

---

## B. Unit economics — the model (editable spreadsheet attached)

Everything below is live and editable in `MenaxhoRentin_Pricing_Model.xlsx`. Change any blue cell and all tabs update. Headline results on the recommended model (€25 base / 12 cars included / €2 per extra):

| Per customer | 5‑car shop | 15‑car shop | 40‑car shop |
|---|---|---|---|
| Monthly revenue | **€25** | **€31** | **€81** |
| Cost to serve | €4.54 | €4.54 | €4.54 |
| Gross margin | **82%** | **85%** | **94%** |
| LTV (at 3%/mo churn) | €682 | €882 | €2,549 |
| LTV : CAC (CAC €40) | 17× | 22× | 64× |
| CAC payback | ~2.0 mo | ~1.5 mo | ~0.5 mo |

**The margins are high because you don't touch payments.** A Fresha‑style tool loses 30–60% of its own pricing to card fees and marketplace commissions; you lose almost none. That is a structural advantage — protect it, and resist the temptation to become a payment processor unless you can keep the spread.

**Why the floor matters (same 50 customers, three models):**

| | Pure €2/car | **Base + €2/car (rec.)** | Flat tiers |
|---|---|---|---|
| Monthly MRR | €1,600 | **€1,930** | €1,850 |
| ARR | €19,200 | **€23,160** | €22,200 |

The floor adds **+20.6% revenue** on an identical customer base — almost entirely recovered from small accounts that pure per‑car was pricing *below* cost‑to‑serve. Same simplicity to sell, ~€4k/year more at 50 customers, and it scales with you.

---

## C. The recommended model, packaged as a Grand Slam Offer

**The offer, in one sentence:** *"Run your whole rent‑a‑car business — bookings, pricing, promotions, loyalty, reviews and social posts — in Albanian, for €25 a month. No setup fee. No contract. If it doesn't save you time in 30 days, you don't pay."*

**Plans:**

- **Provo falas (Free trial)** — 14 days, no card. Every competitor gives 7–30 days; match it, remove all entry friction.
- **MenaxhoRentin Standard** *(the plan, everything included)* — **€25/month, includes up to 12 active cars, then €2 per extra active car.** Annual = pay 10 months, get 12 (−17%).
- **(Optional growth experiment) Falas për 2 vetura** — a permanently‑free tier capped at 2 cars, core booking only, to seed the market and manufacture testimonials. Run it as a test; kill it if free‑user support bleeds margin.

**Why this is a Grand Slam Offer and not just a cheap price** (the Hormozi value equation — maximize Dream Outcome × Perceived Likelihood ÷ Time Delay × Effort):

- **Dream outcome:** "run your *whole* business in one place, in your own language." No competitor sells the Albanian‑native, all‑in‑one angle.
- **Perceived likelihood of success ↑:** 30‑day "saves you time or you don't pay" guarantee, no setup fee (HQ charges €550+), no contract. You remove the risk they're used to eating.
- **Time delay ↓:** no setup fee *and* no onboarding wait — they're live the day they sign up.
- **Effort ↓:** the product already does the hard part (Post Studio, loyalty, pricing all built). Lead with that.

**The anchor move:** always show the €25 price *next to the stack it unlocks* and next to a competitor. "HQ Rental: €120/month + €550 setup. MenaxhoRentin: €25/month, €0 setup, and it's in Albanian." You don't win on price — you win on *value per euro being absurd*, and the low price is just the proof.

**On your €2 instinct — validated, with one correction:** €2 is the right *marginal* price. It is the wrong *only* price. Ship €2/car **wrapped in a €25 floor and the full suite**, and you've kept the thing that made €2 attractive (simple, cheap, land‑grab) while fixing the two things it got wrong (unprofitable small accounts, capped upside).

---

## D. One‑page validation plan

The numbers above are decisive on *structure*. The exact €25/€2 still needs **10–15 real owner conversations** before you hard‑code it. You have the audience; use it.

**1. Willingness‑to‑pay — Van Westendorp (4 questions, ask every owner):**
- At what monthly price would MenaxhoRentin be **so cheap** you'd doubt its quality?
- At what price is it **a bargain — great value**?
- At what price is it **starting to feel expensive** but you'd still consider it?
- At what price is it **too expensive** to consider?

The band where "bargain" and "getting expensive" cross is your acceptable range. Prediction to test: for a 15‑car shop that band sits around €25–45/month.

**2. Price‑point reaction — Gabor‑Granger:** show €19, €25, €35, €49 for a 15‑car shop; ask "would you subscribe at this price — yes/no" for each. Find where "yes" falls off a cliff.

**3. The metric test (most important):** ask *"would you rather pay €2 per car, or €25 flat, or €39 for your size?"* Watch which one they understand instantly and which one they argue with. The winner is whichever they *repeat back correctly without you re‑explaining*.

**4. Real‑money pilot:** put 5–10 owners on the paid plan at the proposed price (not free). Free users tell you nothing about willingness to pay. Track for 60 days: do they log bookings daily, do they use Post Studio, do they renew. **Renewal at full price is the only proof that counts** — more than any survey answer.

**What would show the model is *right* (independent of me and you):** (a) the Van Westendorp bargain/expensive band contains €25–35; (b) paying pilot customers renew at ≥80% after 60 days; (c) when you raise a cohort from €2 to €2.50/car, churn doesn't move — that proves you're under‑priced and can climb.

---

## Appendix — competitor benchmarks (2026, published pricing)

| Product | Price | Metric | Setup | Note |
|---|---|---|---|---|
| **RentSyst** (closest analog) | €55 flat to 15 cars, then ~€3 / €2.70 / €2.50 per car | Flat base + per car | Free | International car‑rental SaaS — validates base‑plus‑per‑car |
| **HQ Rental** | ~€120–250/mo | Fleet‑size tiers | **€550–1,500** | Multi‑location, USD, enterprise feel |
| **RENTALL** (ex‑Navotar) | Quote (~€4–5/car est.) | Per car + seats | ~€650 | North America |
| **Fleetio** | $4–10 **per vehicle** | Per vehicle | None | Proves per‑vehicle is a normal, accepted metric |
| **Fleetwire** | ~€24–89 by fleet size, +€3/extra car | Fleet band + per car | None | Small operators |
| **CarCEO** | Free (2) · €29 (≤10) · €129 (unlimited) | Flat tiers | None | Global |
| **Fleetiqo** | €49 flat, unlimited | Flat | None | — |
| **FleetBold** | ~€9.99 **per vehicle** | Per vehicle | None | Turo hosts |
| **Fresha** | Free core + **2.29–3.3% per payment** + 20% on new marketplace clients | % of GMV | None | *Not your model — they're in the payment flow, you're not* |

**Takeaways:** (1) the two most common shapes are flat‑tier‑by‑fleet and per‑vehicle — your base+per‑car is the proven hybrid (RentSyst, Fleetwire). (2) Per‑vehicle in this category runs **€2–10/car**; **your €2 sits at the very bottom — room to be premium later.** (3) Everyone charging real money also charges **setup fees (€550–1,500)**; "€0 setup" is a sharp wedge. (4) The regional, Western‑priced incumbents (HQ at €120+) are beatable on both price *and* language in Kosovo/Albania.

### Assumptions flagged (replace with real data)

- Cost‑to‑serve €4.54/customer/mo is **estimated**: Supabase €23 + Vercel €19 + other €20 shared across 50 customers, + €0.80 infra + €2.50 support per customer. **Support cost is the softest number** — measure it.
- Churn 3%/mo and CAC €40 are **placeholders** for LTV math — track and replace.
- Competitor figures are from 2026 vendor/aggregator pages and are approximate; confirm on each vendor's own page before quoting in sales.
- No payment processing assumed (bookings offline/WhatsApp). If you ever add in‑app payments, re‑model — it changes cost‑to‑serve and the margin story.
