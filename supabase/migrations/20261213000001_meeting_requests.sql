-- /meet: a doctor who got the invitation picks a date and time to meet the founders.
-- Server-only (service role). Doctors never read this table.
create table if not exists public.meeting_requests (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  name text not null check (length(name) between 2 and 80),
  clinic text check (clinic is null or length(clinic) <= 100),
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  meet_date date not null,
  slot text not null check (slot in ('morning', 'afternoon', 'evening')),
  meet_time text check (meet_time is null or meet_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  place text not null default 'clinic' check (place in ('clinic', 'call', 'video')),
  note text check (note is null or length(note) <= 300),
  ref text check (ref is null or length(ref) <= 40),
  visitor text check (visitor is null or length(visitor) <= 64),
  notified boolean not null default false,
  status text not null default 'new' check (status in ('new', 'confirmed', 'done', 'cancelled'))
);
create index if not exists meeting_requests_date_idx on public.meeting_requests (meet_date, created_at desc);
create index if not exists meeting_requests_visitor_idx on public.meeting_requests (visitor, created_at desc);
alter table public.meeting_requests enable row level security;
revoke all on public.meeting_requests from anon, authenticated;
