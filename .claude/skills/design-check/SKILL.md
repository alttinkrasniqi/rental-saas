---
name: design-check
description: UX, design-system and Albanian-copy checklist for any UI change; decides whether a mockup is needed. Use before building or reviewing screens.
---

Read `docs/design/design-system.md` only if the change is new UI (not a copy tweak).

Checklist: phone-first (44px targets, no horizontal scroll) · design tokens only (no raw hex, `bg-white`, `gray-*`)
· cards `rounded-2xl border border-border bg-card shadow-sm` · every string through i18n (`dict.ts`, English key ->
natural Kosovo Albanian, warm and direct; customer WhatsApp text always Albanian) · empty, loading and error states
· one obvious primary action · dark mode works · the public site stays its own dark/yellow world.
Does a first-time owner understand it without help? Fewest steps for the common case?
Mockup/prototype (put in `docs/design/mockups/`) only for a significant new screen or flow; otherwise describe it in
three lines and build.
