-- Marketing modules on/off per business. Default OFF → the owner sees a clean
-- intro/preview for each tool and turns on the ones they want. Turning off
-- only hides the tool; the data (price rules, promo codes) is never deleted.
alter table public.businesses add column if not exists mk_pricing_on   boolean not null default false;
alter table public.businesses add column if not exists mk_discounts_on boolean not null default false;
alter table public.businesses add column if not exists mk_loyalty_on   boolean not null default false;
