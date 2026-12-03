# ADR-0005: Derived vehicle status

- **Status:** Proposed (2026-12-03, Technical Lead) — awaiting founder approval
- **Evidence class:** Confirmed by code inspection

## Context
`vehicles.status` is stored and mutated as a side effect (booking sets RESERVED for future dates, cancel sets AVAILABLE without checking other rentals), while `liveVehicleStatus` / `effectiveStatus` derive state from dates.

## Decision
Store only manual states (`MAINTENANCE`, `UNAVAILABLE`, archived). "Rented"/"reserved"/"available" are always derived from open rentals and maintenance blocks via the single availability engine. Maintenance blocks are enforced in every booking path (and considered for a DB-level guard).
