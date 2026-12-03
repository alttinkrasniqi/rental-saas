# PDR-0008: Staff permission matrix

- **Status:** Open — founder decision needed before M1 authorization work

## Problem
Roles owner/manager/staff and per-section permissions exist in the UI (`src/lib/permissions.ts`) but the database lets any member read and change everything `[confirmed by code inspection]`.

## Proposed matrix (to confirm)
| Capability | Owner | Manager | Staff |
|---|---|---|---|
| Rentals: create, edit, handover, return | ✓ | ✓ | ✓ |
| Record payment | ✓ | ✓ | ✓ (?) |
| Refund / adjustment / cancel paid rental | ✓ | ✓ | ✗ |
| Void (instead of delete) rentals | ✓ | ✓ (?) | ✗ |
| Cars: edit / archive | ✓ | ✓ | ✗ |
| Clients: create/edit | ✓ | ✓ | ✓ |
| Prices, promos, marketing | ✓ | ✓ | ✗ |
| Finance reports, expenses, invoices | ✓ | ✓ | ✗ |
| Website builder | ✓ | ✓ | ✗ |
| Settings, team, export | ✓ | ✗ (settings ?) | ✗ |
(?) = founder to decide. Per-member overrides remain possible within these ceilings.
