-- =============================================================================
-- FND-02 phase 2 (PR 3.1) — test seed, step 2: minimal auth users
-- Plan: docs/engineering/plans/M1-step3-plan.md §2.3
--
-- Seven synthetic users (<label>@example.test). Inserted ONLY if no user with that
-- email exists, so PR 3.2 can create the same emails through the local Auth admin
-- API first (with real logins) and this file then just finds them.
-- encrypted_password stays NULL and there is no auth.identities row: these rows
-- CANNOT sign in. They exist so foreign keys to auth.users hold and auth.uid()
-- impersonation (tests.act_as) has a real id.
-- Column set kept minimal on purpose; if a CLI/Auth version adds a NOT NULL column
-- without default, this is the file to adjust (plan §2.9).
-- =============================================================================

insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select tests.fixed_uid(l), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       tests.email(l), '{}'::jsonb, '{}'::jsonb, now(), now()
from unnest(array['owner-a', 'manager-a', 'agent-a', 'owner-b', 'manager-b', 'agent-b', 'outsider']) as l
where not exists (select 1 from auth.users u where u.email = tests.email(l));
