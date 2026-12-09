-- =============================================================================
-- FND-02 phase 2 (PR 3.1) — test seed, step 3: two synthetic businesses
-- Plan: docs/engineering/plans/M1-step3-plan.md §2.2
--
-- Business A (slug test-a) and B (slug test-b), each with owner / manager / staff
-- ("agent") memberships and at least one row in EVERY business table, so each
-- isolation test has a positive control. Synthetic data only: emails end in
-- @example.test, phones are in the fake range 38300000xxx, no real IBAN (scripts/db/check-test-seed.mjs).
-- Fixed/deterministic ids + `on conflict do nothing` -> safe to re-run.
-- Runs as postgres (table owner): RLS does not apply to the seed itself.
-- =============================================================================

do $seed$
declare
  l       text;
  up      text;
  b       uuid;
  owner   uuid;
  v1      uuid;
  v2      uuid;
  c1      uuid;
  c2      uuid;
  r_done  uuid;
  r_next  uuid;
  d0      timestamptz := date_trunc('day', now());
begin
  foreach l in array array['a', 'b'] loop
    up     := upper(l);
    b      := tests.biz(l);
    owner  := tests.uid('owner-' || l);
    v1     := tests.id(l || ':vehicle:1');
    v2     := tests.id(l || ':vehicle:2');
    c1     := tests.id(l || ':client:1');
    c2     := tests.id(l || ':client:2');
    r_done := tests.id(l || ':rental:closed');
    r_next := tests.id(l || ':rental:future');

    insert into public.businesses (id, owner_id, slug, name, phone, email, bank_name, bank_iban, deposits_enabled)
    values (b, owner, 'test-' || l, 'Test Business ' || up, (case l when 'a' then '+38300000001' else '+38300000002' end),
            'test-' || l || '@example.test', 'Test Bank', 'TEST-NOT-AN-IBAN', true)
    on conflict (id) do nothing;

    insert into public.business_memberships (id, business_id, user_id, role, email, name)
    values (tests.id(l || ':m:owner'),   b, owner,                         'owner',   tests.email('owner-' || l),   'Test Owner ' || up),
           (tests.id(l || ':m:manager'), b, tests.uid('manager-' || l),    'manager', tests.email('manager-' || l), 'Test Manager ' || up),
           (tests.id(l || ':m:agent'),   b, tests.uid('agent-' || l),      'staff',   tests.email('agent-' || l),   'Test Agent ' || up)
    on conflict (id) do nothing;

    -- role_permissions: one row per role, in the shape the Team screen saves
    -- (src/app/(app)/settings/staff-actions.ts -> parseAccessForm/buildAccessMap):
    -- all 8 section keys (incl. legacy `calendar`) + the six switches, with the
    -- PDR-0008 built-in values, so seeded managers/agents behave like a normal
    -- business under has_perm() (QA SEC-01a D-1). 040_has_perm S1 deletes these
    -- rows to test the built-in defaults; S2/S2b test other shapes explicitly.
    insert into public.role_permissions (id, business_id, role, permissions)
    values (tests.id(l || ':rp:manager'), b, 'manager',
            '{"rentals": true, "calendar": true, "clients": true, "cars": true, "marketing": true,
              "finance": true, "website": true, "settings": true,
              "payments.record": true, "payments.refund": true, "pricing.override": true,
              "rentals.void": true, "requests.decide": true, "finance.write": true}'::jsonb),
           (tests.id(l || ':rp:staff'),   b, 'staff',
            '{"rentals": true, "calendar": true, "clients": true, "cars": false, "marketing": false,
              "finance": false, "website": false, "settings": false,
              "payments.record": true, "payments.refund": false, "pricing.override": false,
              "rentals.void": false, "requests.decide": true, "finance.write": false}'::jsonb)
    on conflict (id) do nothing;

    insert into public.vehicles (id, business_id, make, model, year, plate, daily_price_cents, status, mileage)
    values (v1, b, 'Test', 'Car One', 2020, 'TEST-' || up || '1', 3000, 'AVAILABLE', 50000),
           (v2, b, 'Test', 'Car Two', 2021, 'TEST-' || up || '2', 4000, 'AVAILABLE', 30000)
    on conflict (id) do nothing;

    insert into public.clients (id, business_id, full_name, phone, email)
    values (c1, b, 'Klient Test 1', '+38300000101', 'klient-1-' || l || '@example.test'),
           (c2, b, 'Klient Test 2', '+38300000102', 'klient-2-' || l || '@example.test')
    on conflict (id) do nothing;

    -- closed rental (past) with 1 payment + 1 refund (refunds are negative rows)
    insert into public.rentals (id, business_id, vehicle_id, client_id, status, pickup_at, return_at, returned_at,
                                daily_rate_cents, total_cents, paid_cents)
    values (r_done, b, v1, c1, 'COMPLETED', d0 - interval '20 days', d0 - interval '17 days', d0 - interval '17 days',
            3000, 9000, 8000)
    on conflict (id) do nothing;
    insert into public.payments (id, business_id, rental_id, amount_cents, method, kind, paid_at)
    values (tests.id(l || ':pay:1'),    b, r_done,  9000, 'cash', 'payment', d0 - interval '20 days'),
           (tests.id(l || ':refund:1'), b, r_done, -1000, 'cash', 'refund',  d0 - interval '17 days')
    on conflict (id) do nothing;

    -- future rental with a deposit transaction, a pickup condition and an extra
    insert into public.rentals (id, business_id, vehicle_id, client_id, status, pickup_at, return_at,
                                daily_rate_cents, total_cents, deposit_cents, paid_cents, extras)
    values (r_next, b, v1, c2, 'RESERVED', d0 + interval '10 days 10 hours', d0 + interval '13 days 10 hours',
            3000, 9500, 20000, 0, '[{"name": "Test GPS", "kind": "flat", "unit_cents": 500}]'::jsonb)
    on conflict (id) do nothing;
    insert into public.deposit_transactions (id, business_id, rental_id, kind, amount_cents, reason)
    values (tests.id(l || ':deposit:1'), b, r_next, 'return', 20000, 'test deposit row')
    on conflict (id) do nothing;
    insert into public.rental_conditions (id, rental_id, business_id, phase, fuel, odometer, notes)
    values (tests.id(l || ':cond:pickup'), r_next, b, 'pickup', 4, 50000, 'test condition')
    on conflict (id) do nothing;
    insert into public.rental_extras (id, business_id, name, kind, unit_cents)
    values (tests.id(l || ':extra:1'), b, 'Test GPS', 'flat', 500)
    on conflict (id) do nothing;

    insert into public.expenses (id, business_id, vehicle_id, category, amount_cents, expense_date, vendor)
    values (tests.id(l || ':expense:1'), b, v2, 'other', 2500, (d0 - interval '5 days')::date, 'Test Vendor')
    on conflict (id) do nothing;
    insert into public.traffic_fines (id, business_id, vehicle_id, rental_id, client_id, fine_date, amount_cents, reference)
    values (tests.id(l || ':fine:1'), b, v1, r_done, c1, (d0 - interval '18 days')::date, 4000, 'TEST-FINE-1')
    on conflict (id) do nothing;
    insert into public.price_rules (id, business_id, vehicle_id, label, start_date, end_date, adjust_type, adjust_value)
    values (tests.id(l || ':price:1'), b, null, 'Test season', (d0 + interval '60 days')::date, (d0 + interval '90 days')::date, 'percent', 10)
    on conflict (id) do nothing;
    insert into public.promo_codes (id, business_id, code, discount_type, discount_value, max_uses)
    values (tests.id(l || ':promo:1'), b, 'TEST' || up, 'percent', 10, 100)
    on conflict (id) do nothing;
    insert into public.maintenance_blocks (id, vehicle_id, business_id, start_date, end_date, reason)
    values (tests.id(l || ':maint:1'), v2, b, (d0 + interval '40 days')::date, (d0 + interval '42 days')::date, 'test service')
    on conflict (id) do nothing;
    insert into public.site_settings (business_id, data)
    values (b, '{"headline": "Test site"}'::jsonb)
    on conflict (business_id) do nothing;
    insert into public.leads (id, business_id, name, phone, email, note)
    values (tests.id(l || ':lead:1'), b, 'Lead Test', '+38300000201', 'lead-' || l || '@example.test', 'test lead')
    on conflict (id) do nothing;
    insert into public.reviews (id, business_id, rating, comment, name)
    values (tests.id(l || ':review:1'), b, 5, 'Test review', 'Klient Test')
    on conflict (id) do nothing;
    insert into public.audit_log (id, business_id, user_id, action, entity, entity_id)
    values (tests.id(l || ':audit:1'), b, owner, 'test.seed', 'rental', r_done::text)
    on conflict (id) do nothing;
    insert into public.email_log (id, business_id, user_id, kind, recipient, subject, status)
    values (tests.id(l || ':email:1'), b, owner, 'test', 'klient-1-' || l || '@example.test', 'Test email', 'sent')
    on conflict (id) do nothing;
  end loop;

  -- per-user rows: every signed-in test user has one trusted device and one login location
  foreach l in array array['owner-a', 'manager-a', 'agent-a', 'owner-b', 'manager-b', 'agent-b', 'outsider'] loop
    insert into public.trusted_devices (id, user_id, token_hash, label, expires_at)
    values (tests.id(l || ':device'), tests.uid(l), md5('test-device-' || l), 'Test device', now() + interval '30 days')
    on conflict (id) do nothing;
    insert into public.login_locations (user_id, country)
    values (tests.uid(l), 'XK')
    on conflict (user_id, country) do nothing;
  end loop;

  raise notice 'test seed: businesses test-a and test-b ready';
end
$seed$;
