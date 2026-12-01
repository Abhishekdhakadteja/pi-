-- Removed staff can move to another clinic (1 Dec 2026)
--
-- When a doctor removes an attender:
--   * the login stops at once: every open session of that person is ended (auth.sessions), the
--     login is blocked (ban, done by the app) and my_clinic_id() is already null for a switched-off
--     row, so RLS shows them nothing of the old clinic;
--   * the mobile number is free: any other clinic may invite it.
-- When that person accepts a NEW clinic's invite:
--   * the old clinic's row gives up the number for good (phone = null, moved_out_at = now());
--     the old clinic keeps its history but can never switch that row back on;
--   * if the invite is from the SAME clinic that removed them, the old login comes back
--     (same id, same history) instead of a second row.
-- Same number invited by two clinics: the first one accepted wins; the other says "number taken".
--
-- Only CREATE OR REPLACE / ADD COLUMN: existing grants stay as they are. Safe to run twice.

alter table public.users add column if not exists moved_out_at timestamptz;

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
  if exists (select 1 from public.users where phone = p_phone and active and clinic_id = v_clinic) then
    raise exception 'already in this clinic' using errcode = 'P0004';
  end if;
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
  update public.staff_invites set revoked_at = now()
    where clinic_id = v_clinic and phone = p_phone and used_at is null and revoked_at is null;
  insert into public.staff_invites (clinic_id, created_by, role, name, phone, code_hash, expires_at)
    values (v_clinic, auth.uid(), p_role, trim(p_name), p_phone, public.invite_code_hash(v_code), now() + interval '48 hours')
    returning * into v_inv;
  return jsonb_build_object('id', v_inv.id, 'code', v_code, 'expires_at', v_inv.expires_at);
end $$;

-- Server only: make (or bring back) the staff row. The clinic comes from the invite, never from the app.
-- p_user is either a brand-new login, or the person's own switched-off login in this SAME clinic.
create or replace function public.complete_staff_invite(p_invite uuid, p_user uuid, p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v public.staff_invites;
  r public.users;
  v_back boolean := false;
begin
  select * into v from public.staff_invites where id = p_invite for update;
  if v.id is null or v.used_at is null or v.used_by is not null or v.revoked_at is not null then
    raise exception 'invite not claimable' using errcode = '42501';
  end if;
  if exists (select 1 from public.users where phone = v.phone and active) then
    raise exception 'phone taken' using errcode = '23505';
  end if;
  select * into r from public.users where id = p_user for update;
  if r.id is not null then
    -- Coming back to the clinic that removed them: only their own switched-off row of THIS clinic.
    if r.clinic_id <> v.clinic_id or r.active or r.phone is distinct from v.phone or r.moved_out_at is not null then
      raise exception 'invite not claimable' using errcode = '42501';
    end if;
    update public.users set active = true, role = v.role, name = v.name where id = r.id;
    v_back := true;
  else
    -- Moving to a new clinic: every old, switched-off row with this number gives it up for good.
    update public.users set phone = null, moved_out_at = now() where phone = v.phone and not active;
    insert into public.users (id, clinic_id, name, phone, email, role, active)
      values (p_user, v.clinic_id, v.name, v.phone, p_email, v.role, true);
  end if;
  update public.staff_invites set used_by = p_user where id = v.id;
  -- Other clinics' open invites for this number can never work now: close them.
  update public.staff_invites set revoked_at = now()
    where phone = v.phone and id <> v.id and used_at is null and revoked_at is null;
  insert into public.audit_log (clinic_id, user_id, action, record_table, record_id, details)
    values (v.clinic_id, p_user, case when v_back then 'staff_rejoined' else 'invite_accepted' end,
            'staff_invites', v.id::text, jsonb_build_object('role', v.role, 'invited_by', v.created_by));
  return jsonb_build_object('clinic_id', v.clinic_id, 'role', v.role, 'returning', v_back);
end $$;

-- Switch a staff login off / on. Off = every open session ends now.
create or replace function public.set_staff_active(p_user uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_clinic uuid := public.my_clinic_id();
  v_me public.user_role := public.my_role();
  t public.users;
begin
  select * into t from public.users where id = p_user for update;
  if v_clinic is null or t.id is null or t.clinic_id <> v_clinic or v_me not in ('doctor', 'admin') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if t.id = auth.uid() then raise exception 'cannot change yourself' using errcode = 'P0001'; end if;
  if v_me = 'doctor' and t.role <> 'attender' then raise exception 'not allowed' using errcode = '42501'; end if;
  if not p_active and t.role in ('doctor', 'admin') and not exists (
      select 1 from public.users where clinic_id = v_clinic and role = t.role and active and id <> t.id) then
    raise exception 'last %', t.role using errcode = 'P0002';
  end if;
  if p_active and t.moved_out_at is not null then
    raise exception 'moved to another clinic' using errcode = 'P0003';
  end if;
  if p_active and t.phone is not null and exists (
      select 1 from public.users where phone = t.phone and active and id <> t.id) then
    raise exception 'phone taken' using errcode = '23505';
  end if;
  update public.users set active = p_active where id = t.id;
  if not p_active then
    delete from auth.sessions where user_id = t.id; -- refresh tokens go with it: logged out everywhere
  end if;
  insert into public.audit_log (clinic_id, user_id, action, record_table, record_id, details)
    values (v_clinic, auth.uid(), case when p_active then 'staff_restored' else 'staff_removed' end,
            'users', t.id::text, jsonb_build_object('role', t.role, 'name', t.name));
end $$;
