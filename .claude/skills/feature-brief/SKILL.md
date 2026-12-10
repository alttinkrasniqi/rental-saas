---
name: feature-brief
description: Turn a founder idea ("add airport delivery") into a business assessment, recommended behaviour, acceptance criteria and a plain-language brief. Use at the start of any new feature or when the founder asks "should we...?".
---

Do this yourself in the main session; no agent needed.

1. Read only what applies: `docs/product/customer-profiles.md`, `docs/product/feature-inventory.md` (does it already exist?),
   `docs/backlog.md` (is it planned?), `docs/research/car-rental-industry.md` if domain-specific.
2. Assess honestly, label evidence ("my judgment" vs "verified in code/docs"), never invent customer research:
   - Who benefits (Kosovo/Albania owner with 10-40 cars, phone-first, WhatsApp, cash, often no deposit)? How often?
   - Does it make or save money, cut risk, or just add screens? Cheaper alternative?
   - Does it touch money, availability, security, deletion, export or the database? (Then it is at least size M.)
3. Recommend how it should work in 5-10 plain lines, including what we will NOT build now.
4. Write acceptance criteria as testable statements, then a founder brief: the problem, what changes for staff and
   customers, risks, size (XS/S/M/L, labelled estimate), what we need from the founder.
5. Challenge the idea if it is weak. Founder-level (customer-visible, pricing/money, security, production DB)
   needs the founder's go-ahead before building. Anything else: decide and proceed.
Save a PRD in `docs/product/prd/` only for M+ work.
