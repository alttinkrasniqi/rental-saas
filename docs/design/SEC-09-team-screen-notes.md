# SEC-09 Team screen: design note

- **Mockup:** [`mockups/M1-SEC-09-team-screen.html`](mockups/M1-SEC-09-team-screen.html). It is interactive: phone (360 px) and desktop show the same live state, with SQ/EN copy, light/dark, and toolbar switches for "protection on/not yet", "save fails" and "empty team".
- **For:** PR 3.17 · founder decision F7 (design look) · PDR-0008 · PRD M1-01 §E (AC25–31)
- **Builds on:** `mockups/M1-01-roles-and-permissions.html` (reviewed 2026-12-05)
- **Author:** Product Designer (Elira), 2026-12-08 · **Status:** ready for founder look (F7)

## What the owner gets

One screen, owner-only, with two tabs: **Anëtarët** (each person) and **Rolet** (the defaults for Menaxher and Agjent qiraje). For each person or role it shows the 7 areas and the 6 special switches, a **"Me pak fjalë"** card that says in plain sentences what that person can and can't do, and the fixed **"Vetëm pronari"** list. The owner can add a member, change a role, remove someone, and save changes with one button.

## Key decisions (full table in the mockup)

1. **Special switches sit inside their area.** Five are nested under "Rentat dhe kalendari" and one under "Financat". If the area is off, the switches go grey and say "Këto vlejnë vetëm kur … është ndezur". The layout makes the rule "a switch only works when its area is on" obvious without a footnote. This replaces the separate card in M1-01.
2. **The plain-words summary is built from what really works.** A switch under an area that is off counts as off. When Finances are off, the summary says the honest handover sentence (the agent still sees the price and balance of the rental they are handing over).
3. **The screen never claims protection that isn't live.** After the permission lock (SEC-01c), it shows a quiet line "Mbrojtja aktive" and the one-time card "Ekipi tani mbrohet vërtet". Before the lock, it shows an amber warning, the summary says "Nuk i shfaqet në aplikacion" instead of "Nuk lejohet", and the "now protected" card does not appear. We recommend releasing only with or after 01c, as the plan says. The "before" wording is a safety net in case the order slips.
4. **Overrides are visible in both directions.** A changed row reads "ndryshuar · roli: Jo/Po". The person gets a "Ndryshuar" badge and a count. One button resets everything to the role.
5. **Money switches given to an agent get an amber nudge** ("Veprim me para. Jepja vetëm dikujt që i beson."). There is no extra confirm step.
6. **Saving is explicit and safe.** While saving, switches are locked and the button shows a spinner. If saving fails, the changes stay on screen with "Provo përsëri". When it works, a message confirms "U ruajt. Ndryshimi u shënua te Aktiviteti."
7. **Invite works as today** (login + temporary password). It adds a plain description of each role and ends with "Shiko lejet", which opens the new person.
8. **No "nobody can delete money history" line yet.** That only becomes true once the "no deleting money history" database change (F6) is applied. We add the line then.

## For the team (not founder decisions)

- **Settings area: keep or retire?** M1-01 D3 recommended retiring the "Cilësimet" switch. The code still has 7 sections, so the mockup shows 7, with an honest description. Tech Lead and PM to decide in the SEC-02/SEC-09 plan. If it is retired, the row simply disappears.
- **New strings:** every new string is in the mockup's copy table (SQ shown, EN = i18n key). The Frontend adds them to `src/lib/i18n/dict.ts`. "Staff" is renamed "Agjent qiraje" everywhere on this screen, including the stat tiles and the filter chips.
- **Today's code drift to fix in this PR:** `settings/team-section.tsx` saves on every tap and uses `zinc-*`, `blue-*`, `rose-*` and `bg-white` utilities. Replace them with the explicit save bar and tokens.
- **Release gate:** the "Mbrojtja aktive" line ships only after F5/01c is applied. QA should check that the pre-lock copy is what shows if SEC-09 ever goes live first.

## Questions for the founder (plain language)

1. **Release timing.** We recommend showing the new Team screen to owners **only after the permission lock is switched on** (your F5 release decision), so it never looks like protection before it is. The cost is that owners wait about one more week for the new screen. *Recommendation: wait.* OK?
2. **How new team members get their login.** Today the owner creates the login and hands over a temporary password (copy, then say it or send it). We recommend keeping this for M1: it is free and it works. A later version could email an invitation link instead. *Recommendation: keep for now.* OK?
3. **Giving an agent money rights** (refunds, changing prices, cancelling paid bookings). The mockup shows a short warning but lets the owner do it in one tap. We could also ask "Are you sure?" each time. *Recommendation: warning only*, because owners who do this have usually thought about it already. OK?
4. **Look check (F7).** Please open the mockup on your phone and try three things: turn "Rentat dhe kalendari" off for Blerim, read the "Me pak fjalë" card, and add a member. Tell us if anything reads wrong in Albanian.

_Owner: Product Designer · Last reviewed: 2026-12-08_
