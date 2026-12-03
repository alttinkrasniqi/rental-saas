# Design system — "soft & slick"

Authoritative for all admin UI (`src/app/(app)`, `src/components`). The public booking site
(`src/app/s/[slug]/`) is a separate, intentionally dark sub-theme (§9). Reconstructed 2026-12-03
from the code (`src/app/globals.css`, `tailwind.config.ts`, `src/components/ui/*`) and the summary
of the former `claude/DESIGN_SYSTEM.md`. **New tokens or patterns are added here before use.**

## 1. Principles

1. **Phone-first for operations, desktop-rich for planning.** 44px tap targets; no horizontal
   page scroll; primary action reachable by thumb.
2. **One obvious primary action per screen.** Destructive actions are confirmed, and prefer
   archive/void over delete.
3. **Status at a glance, same language everywhere** (car, rental, payment badges — §5.4).
4. **Modern, not 2015:** generous radii, soft borders, subtle depth, breathing room.
5. **Albanian-first copy**, every string through i18n.
6. **Tokens only.** If a value is not a token, it needs a reason (user/brand data in Studio or the
   public site).

## 2. Tokens

### Colour (HSL CSS variables, `src/app/globals.css`)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--background` | `210 20% 98%` | `222 24% 9%` | page |
| `--foreground` | `222 47% 11%` | `210 20% 96%` | text |
| `--card` | `0 0% 100%` | `222 22% 12%` | cards, panels (**use `bg-card`, never `bg-white`**) |
| `--primary` | `356 62% 43%` (cherry `#B12A32`) | `356 72% 56%` | primary actions, hero KPI |
| `--muted` / `--muted-foreground` | `210 40% 96%` / `215 16% 47%` | `217 20% 16%` / `215 18% 66%` | secondary surfaces / secondary text |
| `--secondary`, `--accent` | `210 40% 96%` | `217 20% 18%` | quiet buttons, hovers |
| `--destructive` | `0 72% 51%` | `0 70% 56%` | destructive |
| `--border`, `--input` | `214 32% 91%` | `217 18% 22–24%` | borders, inputs |
| `--ring` | = primary | = primary | focus ring |
| `--radius` | `0.65rem` | | `rounded-lg`; cards use `rounded-2xl` |

Brand ink / burgundy `#7A1E24` (gradients, hero) — to be tokenised as `--primary-ink`.

**Status colours (current practice → proposed tokens).** Today status uses Tailwind palettes:
emerald = success/on, sky/blue = info, amber = warning/highlight, rose = error. Proposed
(Designer, 2026-12-03; needs a token sheet in light + dark before adoption): `--success`,
`--info`, `--warning`, `--danger`, each with `-muted` (background) and `-foreground`.
Until adopted, use the Tailwind palette **with `dark:` variants**, never raw hex.

### Typography

Font **Plus Jakarta Sans** via `next/font` (`src/app/layout.tsx`).
H1 32/700–800 · H2 24/600 · H3 20/600 · body 14/400 · caption 12/400 · KPI numbers
`font-extrabold tracking-tight`. **Minimum size 12px**; 11px allowed only inside the Badge
primitive. No other arbitrary `text-[Npx]`.

### Spacing, radius, elevation

Tailwind scale. Card body `p-5`; list row `p-3.5`; page gutters `px-4 md:px-8`.
Radii: inputs/buttons `rounded-lg`, list rows `rounded-xl`, cards and segmented controls
`rounded-2xl`, pills `rounded-full`. Elevation: `shadow-sm` resting, `shadow-md` hover; popovers
`shadow-xl`.

### Icons & motion

lucide-react only, `h-4`/`h-5`, one metaphor per concept. Motion subtle, ≤200ms, respects
`prefers-reduced-motion`.

## 3. Light / dark

`darkMode: ["class"]`, `.dark` tokens defined, toggle in `src/components/theme-toggle.tsx`. Dark
mode only works where tokens are used: `bg-white`, `gray-*`/`slate-*` and raw hex break it
(measured 2026-12-03: 55 `bg-white`, ~100 raw gray utilities, raw hex in 17 admin/auth files —
see known issues).

## 4. Primitives (`src/components/ui/`)

`button`, `card`, `input`, `label`, `select`, `textarea`, `badge` (CVA + `cn()`).
Shared components: `page-header`, `submit-button`, `confirm-button`, `date-field`,
`date-filter`, `empty-state`, `status-badges`, `global-search`, `car-photos`, `nav/*`.
**Missing primitives (proposed):** Popover/Menu with focus trap + Escape, Dialog, Sheet (mobile
bottom sheet), Tabs/segmented as a component.

## 5. Patterns

1. **Card:** `rounded-2xl border border-border bg-card shadow-sm`, hover `shadow-md`; header =
   coloured icon chip + title + subtitle; divider `border-t border-border/60`; body `p-5`.
2. **List row:** `rounded-xl border border-border/70 p-3.5`, hover `bg-muted/40`. Tables become
   stacked cards below `sm`.
3. **Segmented control:** container `rounded-2xl bg-muted/60 p-1`; active `bg-card shadow-sm ring-1 ring-black/5`.
4. **Status badges:** `rounded-full px-2 py-0.5 text-[11px] font-semibold`, toned; always text or
   icon + colour, never colour alone. Same mapping everywhere (`status-badges.tsx`).
5. **Empty state:** centred icon in `h-12 w-12 rounded-2xl bg-muted` + muted text + next step.
6. **Buttons:** primary `bg-primary text-primary-foreground hover:bg-primary/90`; secondary
   `border border-border hover:bg-muted`.
7. **Avatars:** initials circle, rotating tone.
8. **Dashboard KPI row (brand signature):** 4 cards — one cherry hero + three white — icon chip,
   trend badge, label, big number, inline SVG sparkline (`dashboard/page.tsx`).
9. **Money owed** is always visible where a rental/client appears; never hidden behind a click.
10. **Calendar:** desktop = car × day matrix (sticky car column); **phone = agenda / car list view
    (proposed, needs prototype).**
11. **Wizard/stepper:** handover wizard; step labels must remain visible on phones (known issue).

## 6. Responsive rules

Works at 360px; no horizontal page scroll (inner scroll areas allowed for matrices); 44px targets;
bottom nav holds 5 items (`MOBILE_NAV_ITEMS`); forms single column on phones.

## 7. Accessibility checklist (WCAG 2.2 AA target)

`<html lang>` and `dir` follow the active locale · every input has a label · icon buttons have
translated `aria-label` · visible focus (`focus-visible:ring-2 ring-ring`) on all primitives ·
menus/popovers keyboard operable with Escape · contrast ≥ 4.5:1 text, 3:1 UI · status never
colour-only · reduced motion respected.

## 8. Microcopy & i18n

Natural Kosovo Albanian; short; benefit-led; consistent terms (`docs/product/glossary.md`).
Every visible string via `getT()`/`useT()`; key = English source; Albanian in
`src/lib/i18n/dict.ts`. Customer-facing WhatsApp texts in Albanian. Dates `dd/MM/yyyy`.
Only fully translated locales are offered in the language switcher (decision pending — backlog).

## 9. Public booking site sub-theme

`src/app/s/[slug]/`: dark, brand yellow `#FED600`, SQ/EN with its own `i18n.ts`. Keep internally
consistent; do not mix admin tokens into it. Business-branded colours from `site_settings` are
user data and may be inline.

## 10. Do / Don't (lint-able later)

Don't: raw hex, `bg-white`, `text-gray-*`/`slate-*`/`zinc-*` in admin; arbitrary font sizes other
than the badge; hardcoded strings; new colours or fonts; colour-only status.
Do: tokens, primitives, i18n keys, `formatMoney`/`formatDate`, `cn()`.

## Mockups & prototypes

Significant UI changes need a mockup in `docs/design/mockups/` (self-contained HTML using these
tokens) approved by the founder. Earlier mockups in `Claude outputs/` (e.g. `dark-preview.html`,
`dashboard-mockup.html`, `team-preview.html`) are references, not specs.

_Owner: Product Designer · Last reviewed: 2026-12-03_
