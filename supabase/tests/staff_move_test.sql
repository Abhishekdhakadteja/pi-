-- A removed attender is logged out at once and can join ANOTHER clinic with the same number.
-- Run with:  npx supabase test db     (everything is rolled back; no data is left behind)
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id, email, aud, role) values
  ('20000000-0000-0000-0000-0000000000a1', 'mv-att-a@test.local', 'authenticated', 'authenticated'),
  ('20000000-0000-0000-0000-0000000000a2', 'mv-doc-a@test.local', 'authenticated', 'authenticated'),
  ('20000000-0000-0000-0000-0000000000b1', 'mv-att-b@test.local', 'authenticated', 'authenticated'),
  ('20000000-0000-0000-0000-0000000000b2', 'mv-doc-b@test.local', 'authenticated', 'authenticated'),
  ('20000000-0000-0000-0000-0000000000e1', 'mv-new@test.local', 'authenticated', 'authenticated');
insert into auth.sessions (id, user_id) values ('20000000-0000-0000-0000-00000000005a', '20000000-0000-0000-0000-0000000000a1');

insert into public.clinics (id, name, slug) values
  ('20000000-0000-0000-0000-00000000c11a', 'Move Clinic A', 'mv-test-a'),
  ('20000000-0000-0000-0000-00000000c11b', 'Move Clinic B', 'mv-test-b');
insert into public.users (id, clinic_id, name, phone, role) values
  ('20000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-00000000c11a', 'Att A', '9100000001', 'attender'),
  ('20000000-0000-0000-0000-0000000000a2', '20000000-0000-0000-0000-00000000c11a', 'Doc A', '9100000002', 'doctor'),
  ('20000000-0000-0000-0000-0000000000b1', '20000000-0000-0000-0000-00000000c11b', 'Att B', '9100000011', 'attender'),
  ('20000000-0000-0000-0000-0000000000b2', '20000000-0000-0000-0000-00000000c11b', 'Doc B', '9100000012', 'doctor');
insert into public.patients (clinic_id, name, phone, consent_given) values
  ('20000000-0000-0000-0000-00000000c11a', 'Patient of A', '9811111111', true),
  ('20000000-0000-0000-0000-00000000c11b', 'Patient of B', '9822222222', true);

create temp table codes (k text primary key, id uuid, code text);
grant all on codes to authenticated;

-- ===== 1. Doctor A removes attender A =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-0000000000a2","role":"authenticated"}';
select lives_ok($$select public.set_staff_active('20000000-0000-0000-0000-0000000000a1', false)$$, 'Doc A removes Att A');
reset role;
select is((select count(*)::int from auth.sessions where user_id = '20000000-0000-0000-0000-0000000000a1'), 0,
  'removed attender: every open session ended (logged out on every phone)');

set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((select count(*)::int from public.patients), 0, 'removed attender: sees 0 patients of the old clinic');
select is(public.my_clinic_id(), null::uuid, 'removed attender: belongs to no clinic');

-- ===== 2. Both clinics invite the same number =====
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
insert into codes select 'b', (j->>'id')::uuid, j->>'code' from public.create_staff_invite('attender', 'Att A', '9100000001') j;
select is((select count(*)::int from codes where k = 'b'), 1, 'Doc B: can invite the freed number');
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-0000000000a2","role":"authenticated"}';
insert into codes select 'a', (j->>'id')::uuid, j->>'code' from public.create_staff_invite('attender', 'Att A', '9100000001') j;
select is((select count(*)::int from codes where k = 'a'), 1, 'Doc A: can also invite the same number back');

-- ===== 3. The attender accepts clinic B's invite (server side) =====
reset role;
select is((public.claim_staff_invite((select code from codes where k = 'b'), '9100000001'))->>'status', 'ok', 'B invite: claimed with the right mobile');
select is((public.complete_staff_invite((select id from codes where k = 'b'), '20000000-0000-0000-0000-0000000000e1', 'mv-new@test.local'))->>'returning',
  'false', 'B invite: new login made in clinic B');
select is((select clinic_id from public.users where phone = '9100000001' and active), '20000000-0000-0000-0000-00000000c11b'::uuid,
  'the number now opens clinic B only');
select ok((select phone is null and moved_out_at is not null and not active from public.users where id = '20000000-0000-0000-0000-0000000000a1'),
  'old clinic A row gave up the number for good (history kept)');
select is((public.claim_staff_invite((select code from codes where k = 'a'), '9100000001'))->>'status', 'revoked',
  'clinic A''s open invite for that number was closed');

set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
select is((select string_agg(name, ',') from public.patients), 'Patient of B', 'moved attender: sees only clinic B patients');

-- ===== 4. Old clinic cannot pull them back =====
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-0000000000a2","role":"authenticated"}';
select throws_ok($$select public.set_staff_active('20000000-0000-0000-0000-0000000000a1', true)$$, 'P0003', null,
  'Doc A: cannot switch the moved attender back on');
select throws_ok($$select public.create_staff_invite('attender', 'Att A', '9100000001')$$, '23505', null,
  'Doc A: cannot invite a number active in clinic B');
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select throws_ok($$select public.create_staff_invite('attender', 'Att A', '9100000001')$$, 'P0004', null,
  'Doc B: told the number is already in their clinic');

-- ===== 5. Re-invite to the SAME clinic brings the old login back =====
select lives_ok($$select public.set_staff_active('20000000-0000-0000-0000-0000000000b1', false)$$, 'Doc B removes Att B');
insert into codes select 'b1', (j->>'id')::uuid, j->>'code' from public.create_staff_invite('attender', 'Att B', '9100000011') j;
reset role;
select is((public.claim_staff_invite((select code from codes where k = 'b1'), '9100000011'))->>'status', 'ok', 'Att B claims the re-invite');
select is((public.complete_staff_invite((select id from codes where k = 'b1'), '20000000-0000-0000-0000-0000000000b1', 'mv-att-b@test.local'))->>'returning',
  'true', 'Att B: same login (same id, same history) switched back on');

-- ===== 6. An invite can never take over someone else's login =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-0000000000a2","role":"authenticated"}';
insert into codes select 'x', (j->>'id')::uuid, j->>'code' from public.create_staff_invite('attender', 'X', '9100000099') j;
reset role;
select public.claim_staff_invite((select code from codes where k = 'x'), '9100000099');
select throws_ok($$select public.complete_staff_invite((select id from codes where k = 'x'), '20000000-0000-0000-0000-0000000000b2', 'x@test.local')$$,
  '42501', null, 'clinic A invite cannot hijack Doc B''s login');
select is((select clinic_id from public.users where id = '20000000-0000-0000-0000-0000000000b2'), '20000000-0000-0000-0000-00000000c11b'::uuid,
  'Doc B is still in clinic B');

select * from finish();
rollback;
