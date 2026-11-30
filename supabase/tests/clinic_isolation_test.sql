-- Clinic A staff can never read or change Clinic B data, and attenders can join only by invite.
-- Run with:  npx supabase test db     (everything is rolled back; no data is left behind)
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

insert into auth.users (id, email, aud, role) values
  ('10000000-0000-0000-0000-0000000000a1', 'iso-att-a@test.local', 'authenticated', 'authenticated'),
  ('10000000-0000-0000-0000-0000000000a2', 'iso-doc-a@test.local', 'authenticated', 'authenticated'),
  ('10000000-0000-0000-0000-0000000000a3', 'iso-adm-a@test.local', 'authenticated', 'authenticated'),
  ('10000000-0000-0000-0000-0000000000b1', 'iso-att-b@test.local', 'authenticated', 'authenticated'),
  ('10000000-0000-0000-0000-0000000000b2', 'iso-doc-b@test.local', 'authenticated', 'authenticated'),
  ('10000000-0000-0000-0000-0000000000e1', 'iso-new@test.local', 'authenticated', 'authenticated');

insert into public.clinics (id, name, slug) values
  ('10000000-0000-0000-0000-00000000c11a', 'Iso Clinic A', 'iso-test-a'),
  ('10000000-0000-0000-0000-00000000c11b', 'Iso Clinic B', 'iso-test-b');

insert into public.users (id, clinic_id, name, phone, role) values
  ('10000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-00000000c11a', 'Att A', '9000000001', 'attender'),
  ('10000000-0000-0000-0000-0000000000a2', '10000000-0000-0000-0000-00000000c11a', 'Doc A', '9000000002', 'doctor'),
  ('10000000-0000-0000-0000-0000000000a3', '10000000-0000-0000-0000-00000000c11a', 'Adm A', null, 'admin'),
  ('10000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-00000000c11b', 'Att B', '9000000011', 'attender'),
  ('10000000-0000-0000-0000-0000000000b2', '10000000-0000-0000-0000-00000000c11b', 'Doc B', '9000000012', 'doctor');

insert into public.patients (id, clinic_id, name, phone, consent_given) values
  ('10000000-0000-0000-0000-0000000000fa', '10000000-0000-0000-0000-00000000c11a', 'Patient of A', '9811111111', true),
  ('10000000-0000-0000-0000-0000000000fb', '10000000-0000-0000-0000-00000000c11b', 'Patient of B', '9822222222', true);

insert into public.appointments (id, clinic_id, patient_id, date, slot_time, token_number, status, source) values
  ('10000000-0000-0000-0000-0000000000db', '10000000-0000-0000-0000-00000000c11b', '10000000-0000-0000-0000-0000000000fb',
   public.clinic_today(), '09:00', 1, 'booked', 'attender');

-- ===== Attender of clinic A =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

select is((select count(*)::int from public.patients where clinic_id = '10000000-0000-0000-0000-00000000c11b'), 0,
  'A attender: sees 0 patients of clinic B');
select is((select count(*)::int from public.appointments where clinic_id = '10000000-0000-0000-0000-00000000c11b'), 0,
  'A attender: sees 0 appointments of clinic B');
select is((select count(*)::int from public.users where clinic_id = '10000000-0000-0000-0000-00000000c11b'), 0,
  'A attender: sees 0 staff of clinic B');
select is((select count(*)::int from public.clinics where id = '10000000-0000-0000-0000-00000000c11b'), 0,
  'A attender: cannot even see clinic B exists');
select throws_ok(
  $$insert into public.patients (clinic_id, name, phone) values ('10000000-0000-0000-0000-00000000c11b', 'Sneaky', '9833333333')$$,
  '42501', null, 'A attender: cannot add a patient into clinic B');
select throws_ok(
  $$insert into public.appointments (clinic_id, patient_id, date, slot_time, token_number, source)
    values ('10000000-0000-0000-0000-00000000c11a', '10000000-0000-0000-0000-0000000000fb', public.clinic_today() + 1, '09:00', 5, 'attender')$$,
  '42501', null, 'A attender: cannot book clinic B''s patient inside clinic A (cross-clinic link blocked)');
update public.appointments set status = 'missed' where id = '10000000-0000-0000-0000-0000000000db';
select is((select count(*)::int from public.appointments where status = 'missed'), 0,
  'A attender: update of a clinic B appointment changes nothing');
select throws_ok(
  $$select public.book_appointment('10000000-0000-0000-0000-00000000c11b', '10000000-0000-0000-0000-0000000000fb', public.clinic_today() + 1, 'attender')$$,
  null, null, 'A attender: booking function refuses clinic B');
select throws_ok(
  $$insert into public.users (id, clinic_id, name, role) values ('10000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-00000000c11a', 'Self', 'admin')$$,
  '42501', null, 'A attender: cannot create a staff login from the browser');
select throws_ok(
  $$select public.create_staff_invite('attender', 'Friend', '9000000099')$$,
  '42501', null, 'A attender: cannot make invites');
select throws_ok(
  $$select public.set_staff_active('10000000-0000-0000-0000-0000000000b1', false)$$,
  '42501', null, 'A attender: cannot switch off staff');
select is((select count(*)::int from public.audit_log), 0, 'A attender: cannot read the activity log');

-- ===== Doctor of clinic A =====
set local request.jwt.claims = '{"sub":"10000000-0000-0000-0000-0000000000a2","role":"authenticated"}';
select throws_ok(
  $$select public.set_staff_active('10000000-0000-0000-0000-0000000000b1', false)$$,
  '42501', null, 'A doctor: cannot switch off clinic B''s attender');
select throws_ok(
  $$select public.create_staff_invite('doctor', 'Other Doc', '9000000098')$$,
  '42501', null, 'A doctor: may invite attenders only');
select throws_ok(
  $$select public.create_staff_invite('attender', 'Taken', '9000000011')$$,
  '23505', null, 'A doctor: cannot invite a mobile that is active in clinic B');
select lives_ok(
  $$select public.create_staff_invite('attender', 'New Attender', '9000000077')$$,
  'A doctor: invites a new attender');
select is((select count(*)::int from public.staff_invites where clinic_id = '10000000-0000-0000-0000-00000000c11a'), 1,
  'A doctor: sees own clinic''s invite');
select throws_ok($$select code_hash from public.staff_invites$$, '42501', null, 'invite code hash is never readable');
select lives_ok($$select public.set_staff_active('10000000-0000-0000-0000-0000000000a1', false)$$,
  'A doctor: switches off own attender');

-- The switched-off attender is cut off at once, even with an open session.
set local request.jwt.claims = '{"sub":"10000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((select count(*)::int from public.patients), 0, 'switched-off attender: sees nothing at all');

-- ===== Joining by invite (server side) =====
reset role;
select is(public.claim_staff_invite('WRONGCOD', '9000000077') ->> 'status', 'invalid', 'a made-up code opens nothing');
-- Make a known code for the rest of the test.
insert into public.staff_invites (clinic_id, role, name, phone, code_hash, expires_at)
  values ('10000000-0000-0000-0000-00000000c11a', 'attender', 'Known', '9000000066', public.invite_code_hash('KNWNCDE2'), now() + interval '1 hour');
select is(public.claim_staff_invite('KNWNCDE2', '9000000055') ->> 'status', 'wrong_phone', 'invite works only with its own mobile number');
select is(
  (select (public.claim_staff_invite('KNWN-CDE2', '9000000066') ->> 'status')
     || '/' || (public.complete_staff_invite(
          (select id from public.staff_invites where code_hash = public.invite_code_hash('KNWNCDE2')),
          '10000000-0000-0000-0000-0000000000e1', 'iso-new@test.local') ->> 'clinic_id')),
  'ok/10000000-0000-0000-0000-00000000c11a', 'invite joins exactly the inviting clinic');
select is(public.claim_staff_invite('KNWNCDE2', '9000000066') ->> 'status', 'used', 'an invite works only once');

select * from finish();
rollback;
