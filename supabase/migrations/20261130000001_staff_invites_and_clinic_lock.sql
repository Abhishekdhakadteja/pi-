-- Staff ↔ clinic lock (30 Nov 2026)
--
-- Goal: an attender (or a second doctor) can belong to exactly ONE clinic, can join only by an
-- invite the clinic itself made, and can never see or change another clinic's data.
--
-- What this adds:
--   1. staff_invites: single-use, 48-hour invite codes made by the doctor/admin. The code is
--      stored only as a SHA-256 hash, is tied to the invited person's mobile number, and the
--      clinic is taken from the invite (never from what the new staff member types).
--   2. users table lock: staff rows can no longer be inserted or deleted from the browser, and
--      a staff row can never move to another clinic or change its login id.
--   3. Cross-clinic guard: every row that points to another row (appointment → patient,
--      payment → appointment, …) must point to a row of the SAME clinic. Checked by the database.
--   4. clinic_id can never be changed on any clinic-owned row.
--   5. set_staff_active(): doctor (attenders only) or admin can switch a staff login off/on;
--      the last active doctor/admin cannot be switched off.
--   6. Audit: staff and invite changes are written to audit_log; the doctor can now read it too.
--
-- Safe to run twice.

-- ---------------------------------------------------------------------------------------------
-- 1. Invites
-- ---------------------------------------------------------------------------------------------
create table if not exists public.staff_invites (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid references public.users (id) on delete set null,
  role public.user_role not null check (role in ('attender', 'doctor')),
  name text not null check (length(trim(name)) between 1 and 120),
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  code_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references public.users (id) on delete set null,
  revoked_at timestamptz,
  wrong_tries int not null default 0
);
create index if not exists staff_invites_clinic_idx on public.staff_invites (clinic_id, created_at desc);

alter table public.staff_invites enable row level security;
revoke all on public.staff_invites from anon, authenticated;
-- The code hash is never readable from the browser: only these columns are.
grant select (id, clinic_id, created_at, created_by, role, name, phone, expires_at, used_at, used_by, revoked_at)
  on public.staff_invites to authenticated;
drop policy if exists staff_invites_select on public.staff_invites;
create policy staff_invites_select on public.staff_invites for select to authenticated
  using (clinic_id = (select public.my_clinic_id()) and (select public.my_role()) in ('doctor', 'admin'));

create or replace function public.invite_code_hash(p_code text) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(extensions.digest(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex')
$$;

-- Doctor/admin makes an invite. Returns the plain code ONCE; only its hash is stored.
create or replace function public.create_staff_invite(p_role public.user_role, p_name text, p_phone text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_clinic uuid := public.my_clinic_id();
  v_me public.user_role := public.my_role();
  v_code text := '';
  v_alpha constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; -- no 0/O/1/I/L: easy to read out on the phone
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_inv public.staff_invites;
  i int;
begin
  if v_clinic is null or v_me is null or v_me = 'attender' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_role not in ('attender', 'doctor') or (v_me = 'doctor' and p_role <> 'attender') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_phone !~ '^[6-9][0-9]{9}$' then raise exception 'bad phone' using errcode = '22023'; end if;
  if length(trim(coalesce(p_name, ''))) not between 1 and 120 then raise exception 'bad name' using errcode = '22023'; end if;
  if exists (select 1 from public.users where phone = p_phone and active) then
    raise exception 'phone taken' using errcode = '23505';
  end if;
  if (select count(*) from public.staff_invites where clinic_id = v_clinic and used_at is null
        and revoked_at is null and expires_at > now()) >= 20 then
    raise exception 'too many open invites' using errcode = '54000';
  end if;
  for i in 0..7 loop
    v_code := v_code || substr(v_alpha, (get_byte(v_bytes, i) % length(v_alpha)) + 1, 1);
  end loop;
  -- An older open invite for the same mobile stops working: only the newest one counts.
  update public.staff_invites set revoked_at = now()
    where clinic_id = v_clinic and phone = p_phone and used_at is null and revoked_at is null;
  insert into public.staff_invites (clinic_id, created_by, role, name, phone, code_hash, expires_at)
    values (v_clinic, auth.uid(), p_role, trim(p_name), p_phone, public.invite_code_hash(v_code), now() + interval '48 hours')
    returning * into v_inv;
  return jsonb_build_object('id', v_inv.id, 'code', v_code, 'expires_at', v_inv.expires_at);
end $$;

create or replace function public.revoke_staff_invite(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() not in ('doctor', 'admin') then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.staff_invites set revoked_at = now()
    where id = p_id and clinic_id = public.my_clinic_id() and used_at is null and revoked_at is null;
end $$;

-- Server only (join page): what does this code open? Never reveals the full mobile number.
create or replace function public.peek_staff_invite(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v public.staff_invites;
  c public.clinics;
begin
  select * into v from public.staff_invites where code_hash = public.invite_code_hash(p_code);
  if v.id is null then return jsonb_build_object('status', 'invalid'); end if;
  select * into c from public.clinics where id = v.clinic_id;
  return jsonb_build_object(
    'status', case when v.used_at is not null then 'used' when v.revoked_at is not null then 'revoked'
                   when v.expires_at <= now() then 'expired' else 'ok' end,
    'clinic_name', c.name, 'role', v.role, 'name', v.name,
    'phone_hint', '******' || right(v.phone, 4), 'expires_at', v.expires_at);
end $$;

-- Server only: lock the invite for this mobile number (single use, atomic). 5 wrong numbers = dead code.
create or replace function public.claim_staff_invite(p_code text, p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v public.staff_invites;
begin
  select * into v from public.staff_invites where code_hash = public.invite_code_hash(p_code) for update;
  if v.id is null then return jsonb_build_object('status', 'invalid'); end if;
  if v.used_at is not null then return jsonb_build_object('status', 'used'); end if;
  if v.revoked_at is not null then return jsonb_build_object('status', 'revoked'); end if;
  if v.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  if v.phone is distinct from p_phone then
    update public.staff_invites set wrong_tries = wrong_tries + 1,
      revoked_at = case when wrong_tries + 1 >= 5 then now() else null end
      where id = v.id;
    return jsonb_build_object('status', 'wrong_phone');
  end if;
  if exists (select 1 from public.users where phone = p_phone and active) then
    return jsonb_build_object('status', 'phone_taken');
  end if;
  update public.staff_invites set used_at = now() where id = v.id;
  return jsonb_build_object('status', 'ok', 'invite_id', v.id, 'role', v.role, 'name', v.name, 'phone', v.phone);
end $$;

-- Server only: make the staff row. The clinic comes from the invite, never from the app.
create or replace function public.complete_staff_invite(p_invite uuid, p_user uuid, p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v public.staff_invites;
begin
  select * into v from public.staff_invites where id = p_invite for update;
  if v.id is null or v.used_at is null or v.used_by is not null or v.revoked_at is not null then
    raise exception 'invite not claimable' using errcode = '42501';
  end if;
  -- A mobile number can be ACTIVE in only one clinic. An old, switched-off login with the same
  -- number (from a clinic the person left) gives up the number; its history stays.
  update public.users set phone = null where phone = v.phone and not active;
  insert into public.users (id, clinic_id, name, phone, email, role, active)
    values (p_user, v.clinic_id, v.name, v.phone, p_email, v.role, true);
  update public.staff_invites set used_by = p_user where id = v.id;
  insert into public.audit_log (clinic_id, user_id, action, record_table, record_id, details)
    values (v.clinic_id, p_user, 'invite_accepted', 'staff_invites', v.id::text,
            jsonb_build_object('role', v.role, 'invited_by', v.created_by));
  return jsonb_build_object('clinic_id', v.clinic_id, 'role', v.role);
end $$;

-- Server only: undo a claim when creating the login failed, so the code can be tried again.
create or replace function public.release_staff_invite(p_invite uuid) returns void
language sql security definer set search_path = public as $$
  update public.staff_invites set used_at = null where id = p_invite and used_by is null;
$$;

revoke all on function public.invite_code_hash(text) from public, anon, authenticated;
revoke all on function public.create_staff_invite(public.user_role, text, text) from public, anon;
revoke all on function public.revoke_staff_invite(uuid) from public, anon;
revoke all on function public.peek_staff_invite(text) from public, anon, authenticated;
revoke all on function public.claim_staff_invite(text, text) from public, anon, authenticated;
revoke all on function public.complete_staff_invite(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.release_staff_invite(uuid) from public, anon, authenticated;
grant execute on function public.invite_code_hash(text) to service_role;
grant execute on function public.create_staff_invite(public.user_role, text, text) to authenticated, service_role;
grant execute on function public.revoke_staff_invite(uuid) to authenticated, service_role;
grant execute on function public.peek_staff_invite(text) to service_role;
grant execute on function public.claim_staff_invite(text, text) to service_role;
grant execute on function public.complete_staff_invite(uuid, uuid, text) to service_role;
grant execute on function public.release_staff_invite(uuid) to service_role;

-- ---------------------------------------------------------------------------------------------
-- 2. users table lock
-- ---------------------------------------------------------------------------------------------
-- Before: the clinic admin could INSERT/DELETE staff rows straight from the browser.
-- Now: rows are created only by the server (invite / admin "add staff"), never deleted
-- (switch off instead), and only admins may edit name/role within their own clinic.
drop policy if exists users_admin_write on public.users;
drop policy if exists users_admin_update on public.users;
create policy users_admin_update on public.users for update to authenticated
  using (clinic_id = (select public.my_clinic_id()) and (select public.my_role()) = 'admin')
  with check (clinic_id = (select public.my_clinic_id()) and (select public.my_role()) = 'admin');
revoke insert, delete, truncate on public.users from authenticated, anon;

create or replace function public.users_guard() returns trigger
language plpgsql as $$
begin
  if new.id is distinct from old.id then
    raise exception 'a staff login id can never change' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists users_guard on public.users;
create trigger users_guard before update on public.users for each row execute function public.users_guard();

-- ---------------------------------------------------------------------------------------------
-- 3. Cross-clinic guard: a row may only point at rows of its own clinic
-- ---------------------------------------------------------------------------------------------
-- Arguments come in pairs: <column>, <parent table>.
create or replace function public.enforce_same_clinic() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  i int := 0;
  v_col text;
  v_tbl text;
  v_new uuid;
  v_old uuid;
  v_ok boolean;
begin
  while i < tg_nargs loop
    v_col := tg_argv[i];
    v_tbl := tg_argv[i + 1];
    execute format('select ($1).%I::uuid', v_col) using new into v_new;
    if v_new is not null then
      v_ok := true; -- "needs checking"
      if tg_op = 'UPDATE' then
        execute format('select ($1).%I::uuid', v_col) using old into v_old;
        v_ok := v_new is distinct from v_old or new.clinic_id is distinct from old.clinic_id;
      end if;
      if v_ok then
        execute format('select exists (select 1 from public.%I where id = $1 and clinic_id = $2)', v_tbl)
          using v_new, new.clinic_id into v_ok;
        if not v_ok then
          raise exception 'cross-clinic link blocked: %.% must belong to the same clinic', tg_table_name, v_col
            using errcode = '42501';
        end if;
      end if;
    end if;
    i := i + 2;
  end loop;
  return new;
end $$;
revoke all on function public.enforce_same_clinic() from public, anon, authenticated;

drop trigger if exists same_clinic on public.appointments;
create trigger same_clinic before insert or update on public.appointments for each row
  execute function public.enforce_same_clinic('patient_id', 'patients', 'doctor_id', 'users', 'reminder_id', 'reminders');
drop trigger if exists same_clinic on public.visits;
create trigger same_clinic before insert or update on public.visits for each row
  execute function public.enforce_same_clinic('appointment_id', 'appointments', 'patient_id', 'patients', 'doctor_id', 'users');
drop trigger if exists same_clinic on public.treatment_courses;
create trigger same_clinic before insert or update on public.treatment_courses for each row
  execute function public.enforce_same_clinic('patient_id', 'patients', 'appointment_id', 'appointments');
drop trigger if exists same_clinic on public.reminders;
create trigger same_clinic before insert or update on public.reminders for each row
  execute function public.enforce_same_clinic('patient_id', 'patients', 'course_id', 'treatment_courses', 'sent_by', 'users');
drop trigger if exists same_clinic on public.payments;
create trigger same_clinic before insert or update on public.payments for each row
  execute function public.enforce_same_clinic('patient_id', 'patients', 'appointment_id', 'appointments');
drop trigger if exists same_clinic on public.prescription_items;
create trigger same_clinic before insert or update on public.prescription_items for each row
  execute function public.enforce_same_clinic('patient_id', 'patients', 'appointment_id', 'appointments');
drop trigger if exists same_clinic on public.staff_devices;
create trigger same_clinic before insert or update on public.staff_devices for each row
  execute function public.enforce_same_clinic('user_id', 'users');
drop trigger if exists same_clinic on public.staff_presence_events;
create trigger same_clinic before insert or update on public.staff_presence_events for each row
  execute function public.enforce_same_clinic('user_id', 'users', 'node_id', 'presence_nodes');
drop trigger if exists same_clinic on public.staff_invites;
create trigger same_clinic before insert or update on public.staff_invites for each row
  execute function public.enforce_same_clinic('created_by', 'users', 'used_by', 'users');

-- ---------------------------------------------------------------------------------------------
-- 4. clinic_id is permanent on every clinic-owned row
-- ---------------------------------------------------------------------------------------------
create or replace function public.forbid_clinic_change() returns trigger
language plpgsql as $$
begin
  if new.clinic_id is distinct from old.clinic_id then
    raise exception '%: a row can never move to another clinic', tg_table_name using errcode = '42501';
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['users', 'patients', 'appointments', 'visits', 'treatment_courses', 'reminders',
    'payments', 'prescription_items', 'expenses', 'staff_devices', 'staff_presence_events', 'presence_nodes',
    'staff_invites', 'subscription_payments']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists clinic_fixed on public.%I', t);
      execute format('create trigger clinic_fixed before update of clinic_id on public.%I for each row execute function public.forbid_clinic_change()', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. Switch a staff login off / on
-- ---------------------------------------------------------------------------------------------
create or replace function public.set_staff_active(p_user uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_clinic uuid := public.my_clinic_id();
  v_me public.user_role := public.my_role();
  t public.users;
begin
  select * into t from public.users where id = p_user for update;
  -- Same answer for "not in your clinic" and "does not exist": nothing leaks about other clinics.
  if v_clinic is null or t.id is null or t.clinic_id <> v_clinic or v_me not in ('doctor', 'admin') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if t.id = auth.uid() then raise exception 'cannot change yourself' using errcode = 'P0001'; end if;
  if v_me = 'doctor' and t.role <> 'attender' then raise exception 'not allowed' using errcode = '42501'; end if;
  if not p_active and t.role in ('doctor', 'admin') and not exists (
      select 1 from public.users where clinic_id = v_clinic and role = t.role and active and id <> t.id) then
    raise exception 'last %', t.role using errcode = 'P0002';
  end if;
  if p_active and t.phone is not null and exists (
      select 1 from public.users where phone = t.phone and active and id <> t.id) then
    raise exception 'phone taken' using errcode = '23505';
  end if;
  update public.users set active = p_active where id = t.id;
  insert into public.audit_log (clinic_id, user_id, action, record_table, record_id, details)
    values (v_clinic, auth.uid(), case when p_active then 'staff_restored' else 'staff_removed' end,
            'users', t.id::text, jsonb_build_object('role', t.role, 'name', t.name));
end $$;
revoke all on function public.set_staff_active(uuid, boolean) from public, anon;
grant execute on function public.set_staff_active(uuid, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- 6. Audit
-- ---------------------------------------------------------------------------------------------
drop trigger if exists audit_users on public.users;
create trigger audit_users after insert or update or delete on public.users
  for each row execute function public.audit_changes();
drop trigger if exists audit_staff_invites on public.staff_invites;
create trigger audit_staff_invites after insert or update on public.staff_invites
  for each row execute function public.audit_changes();

-- The doctor owns the clinic: they may read the activity log too (attenders still may not).
drop policy if exists audit_admin_select on public.audit_log;
drop policy if exists audit_owner_select on public.audit_log;
create policy audit_owner_select on public.audit_log for select to authenticated
  using (clinic_id = (select public.my_clinic_id()) and (select public.my_role()) in ('admin', 'doctor'));
