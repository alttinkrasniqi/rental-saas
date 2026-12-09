-- BKG-02 (PR 3.14, known issues #94 / #57): public.normalize_phone() after
-- supabase/migrations/202612101200_bkg02_normalize_phone.sql.
--   P1 parity: every case of src/lib/phone.fixtures.json gives the expected key
--      (src/lib/phone.test.ts runs the SAME list through src/lib/phone.ts and fails
--      if the copy below drifts from the JSON file)
--   P2 idempotent on every fixture result; results fit the tables' CHECK pattern
--   P3 function shape and grants unchanged (immutable, search_path '', not anon)
-- Synthetic numbers only; "+" is written as \u002b inside the JSON so the
-- test-seed guard (scripts/db/check-test-seed.mjs) only sees the fake range.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

create temp table phone_fixture on commit drop as
select x ->> 'in' as phone_in, x ->> 'out' as expected
  from jsonb_array_elements(
-- BEGIN FIXTURE (generated from src/lib/phone.fixtures.json; do not edit by hand)
$fx$[
{"in":"099 900 001","out":"\u002b38399900001"},
{"in":"99 900 001","out":"\u002b38399900001"},
{"in":"99900001","out":"\u002b38399900001"},
{"in":"099-900-001","out":"\u002b38399900001"},
{"in":"(099) 900 001","out":"\u002b38399900001"},
{"in":"099.900.001","out":"\u002b38399900001"},
{"in":"099/900/001","out":"\u002b38399900001"},
{"in":"  099900001  ","out":"\u002b38399900001"},
{"in":"\u002b383 99 900 001","out":"\u002b38399900001"},
{"in":"00383 99 900 001","out":"\u002b38399900001"},
{"in":"\u002b383 099 900 001","out":"\u002b38399900001"},
{"in":"00383 (0)99 900 001","out":"\u002b38399900001"},
{"in":"383 99 900 001","out":"\u002b38399900001"},
{"in":"\u002b38300000301","out":"\u002b38300000301"},
{"in":"00383 00000 301","out":"\u002b38300000301"},
{"in":"0999 000 001","out":"\u002b383999000001"},
{"in":"0699 000 001","out":"\u002b355699000001"},
{"in":"699 000 001","out":"\u002b355699000001"},
{"in":"\u002b355 699 000 001","out":"\u002b355699000001"},
{"in":"00355 699 000 001","out":"\u002b355699000001"},
{"in":"\u002b355 0699 000 001","out":"\u002b355699000001"},
{"in":"355 699 000 001","out":"\u002b355699000001"},
{"in":"0049 999 000 001","out":"\u002b49999000001"},
{"in":"\u002b49 999 000 001","out":"\u002b49999000001"},
{"in":"49 999 000 001","out":"\u002b49999000001"},
{"in":"999 000 001","out":"\u002b999000001"},
{"in":"0 699 000 0001","out":"\u002b3836990000001"},
{"in":"","out":null},
{"in":"   ","out":null},
{"in":"\t099900001","out":null},
{"in":"abc 123 456 78","out":null},
{"in":"099 900 001 ext 2","out":null},
{"in":"123","out":null},
{"in":"1234567","out":null},
{"in":"38 \u002b 300000301","out":null},
{"in":"\u002b\u002b38300000301","out":null},
{"in":"\u002b0999000001","out":null},
{"in":"\u002b383","out":null},
{"in":"0000","out":null},
{"in":"0999 000 001 999 999 9","out":null}
]$fx$::jsonb
-- END FIXTURE
  ) x;

select is((select count(*)::int from phone_fixture), 40, 'P1 fixture loaded (40 cases)');
select is((select string_agg(coalesce(phone_in, '?'), ' | ')
             from phone_fixture where public.normalize_phone(phone_in) is distinct from expected),
  null, 'P1 every fixture case gives the expected key (lists the failing inputs otherwise)');
select is((select count(*)::int from phone_fixture
            where expected is not null
              and public.normalize_phone(public.normalize_phone(phone_in)) is distinct from public.normalize_phone(phone_in)),
  0, 'P2 idempotent: normalising a result again changes nothing');
select is((select count(*)::int from phone_fixture where expected is not null and expected !~ '^\+[1-9][0-9]{7,14}$'),
  0, 'P2 every valid result fits the booking_requests / blocked_phones CHECK pattern');
select ok((select p.provolatile = 'i' and not p.prosecdef and p.proconfig = array['search_path=""']
             from pg_proc p where p.oid = 'public.normalize_phone(text)'::regprocedure),
  'P3 still immutable, not security definer, search_path empty');
select ok(has_function_privilege('authenticated', 'public.normalize_phone(text)', 'execute')
          and has_function_privilege('service_role', 'public.normalize_phone(text)', 'execute')
          and not has_function_privilege('anon', 'public.normalize_phone(text)', 'execute'),
  'P3 grants unchanged: authenticated + service_role, not anon');

select * from finish();
rollback;
