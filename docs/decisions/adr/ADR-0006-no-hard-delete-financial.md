# ADR-0006: No hard deletes of financial history

- **Status:** Proposed (2026-12-03, Technical Lead) — awaiting founder approval
- **Evidence class:** Confirmed by code inspection (app); FK cascade behaviour needs live DB verification

## Context
Deleting a car deletes its rentals and payments; deleting a rental cascades its payments; declining an online request hard-deletes the rental without checking `approved = false`.

## Decision
Rentals are cancelled or voided (with reason, actor, time), never deleted once confirmed or paid; cars are archived; payments are reversed with a refund/adjustment entry. Financial FKs become `on delete restrict`. Declined online requests get a `rejected` state (or are deletable only while pending and unpaid). Any purge for data-protection reasons is a separate, audited owner process.
