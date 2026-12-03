# Customer profiles

> **Status of evidence:** these profiles come from the founder's knowledge of the market and from
> how the product was built. **No structured customer research has been recorded yet.** Every trait
> below is `[assumption — validate with pilots]` unless marked otherwise. Do not quote these as
> research findings. Replace assumptions with evidence as pilot interviews happen (log them in
> `docs/research/pilot-notes/`, one file per conversation, no personal data).

## 1. The owner-operator (primary buyer and user)

- Runs a 10–40 car fleet, often family business; Prishtina, Prizren, Peja, Ferizaj, airport area;
  later Tirana/Durrës.
- Does everything: takes bookings by phone/WhatsApp, hands over cars, chases payments, deals with
  fines and the mechanic.
- Uses a phone most of the day, a laptop in the evening for planning and money.
- Pain today: double bookings from paper/Excel/WhatsApp, not knowing who owes what, damage
  disputes without photos, seasonal chaos (summer diaspora peak), no time for marketing.
- Success: "I know which car is free, who has which car, and who owes me — without calling anyone."
- Trust triggers: Albanian, local, simple, cheap, doesn't lose data, works on the phone.

## 2. Staff / front desk (daily user)

- Handles handovers and returns, records payments, checks availability; sometimes a relative.
- Should not see revenue reports or delete history unless the owner allows it
  (staff permissions — `[verified: src/lib/permissions.ts]`, DB enforcement pending).
- Needs: fast handover on a phone, clear checklists (km, fuel, photos, signature).

## 3. Manager (larger fleets)

- Runs operations for an owner who is less present; needs reports and most settings.

## 4. The renter (end customer — uses the public booking site, later GjejRent)

- Segments `[assumption]`: diaspora visiting in summer and holidays, tourists, locals needing a
  replacement or weekend car, business travellers.
- Books via the business's site or WhatsApp; often pays cash at pickup; may want to cross into
  Albania/North Macedonia/Montenegro (needs authorization letter and border insurance — see
  industry research).
- Needs: see real price and availability, reserve quickly, get confirmation in Albanian (or English).

## Open validation questions (for pilot conversations)

1. How do owners record bookings today, and where do double bookings come from?
2. Do they take deposits? Cash or card? How are damages settled?
3. Who besides the owner uses the system, and what should they not see?
4. How much of their business comes from the diaspora/summer peak vs. year-round locals?
5. What would they pay monthly, and by what metric (per car vs flat)?
6. Which modules do they actually use after 30 days (instrumentation needed)?

_Owner: Product Manager · Last reviewed: 2026-12-03_
