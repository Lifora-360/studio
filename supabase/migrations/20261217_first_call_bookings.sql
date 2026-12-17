-- First-call bookings from the public website (lifora360health.com/contact).
-- Visitors fill a short form and pick a free slot; calls go to the doctors in turn.
-- Visitors can only read free start times (booking_free_times), never doctor names. Booking goes through the Edge Function "book-call",
-- which checks the spam token, calls book_first_call() as service_role and sends the emails.
-- Staff see and manage everything in Studio (/bookings/).

-- 1. Doctors who take first calls.
create table if not exists public.booking_doctors (
  id text primary key check (id ~ '^[a-z]{2,20}$'),
  name text not null check (length(name) between 2 and 60),
  alert_email text check (alert_email is null or alert_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  active boolean not null default true,
  sort smallint not null default 0
);
insert into public.booking_doctors (id, name, sort) values ('prakash', 'Dr Prakash', 1), ('sajith', 'Dr Sajith', 2)
on conflict (id) do nothing;

-- 2. One row of settings. Times are entered in India time.
create table if not exists public.booking_settings (
  id boolean primary key default true check (id),
  slot_minutes smallint not null default 20 check (slot_minutes between 10 and 120),
  gap_minutes smallint not null default 10 check (gap_minutes between 0 and 60),
  days_ahead smallint not null default 14 check (days_ahead between 1 and 60),
  min_notice_hours smallint not null default 12 check (min_notice_hours between 0 and 168),
  call_mode text not null default 'whatsapp' check (call_mode in ('whatsapp', 'phone', 'meet')),
  tz text not null default 'Asia/Kolkata'
);
insert into public.booking_settings (id) values (true) on conflict (id) do nothing;

-- 3. Weekly free hours per doctor (weekday: 0 = Sunday ... 6 = Saturday).
create table if not exists public.booking_hours (
  id bigint generated always as identity primary key,
  doctor_id text not null references public.booking_doctors(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  start_time time not null,
  end_time time not null,
  check (end_time > start_time)
);
-- Placeholder hours until the doctors give theirs: every day including Sunday (Prakash, 2026-12-17),
-- 10:00-13:00 and 18:00-20:00 IST.
insert into public.booking_hours (doctor_id, weekday, start_time, end_time)
select d, w, s::time, e::time
from unnest(array['prakash', 'sajith']) d, generate_series(0, 6) w,
     (values ('10:00', '13:00'), ('18:00', '20:00')) v(s, e)
where not exists (select 1 from public.booking_hours);

-- 4. Leave and blocked time.
create table if not exists public.booking_time_off (
  id bigint generated always as identity primary key,
  doctor_id text not null references public.booking_doctors(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  note text check (length(note) <= 120),
  check (ends_at > starts_at)
);
-- No calls on 18 and 19 December 2026 (Prakash, 2026-12-17: YESCON stall days).
insert into public.booking_time_off (doctor_id, starts_at, ends_at, note)
select d, '2026-12-18 00:00+05:30', '2026-12-20 00:00+05:30', 'YESCON'
from unnest(array['prakash', 'sajith']) d
where not exists (select 1 from public.booking_time_off where note = 'YESCON');

-- 5. Bookings. Only what is needed to make the call: no medical details.
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.booking_doctors(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'booked' check (status in ('booked', 'cancelled', 'done', 'no_show')),
  first_name text not null check (length(first_name) between 1 and 60),
  last_name text not null check (length(last_name) between 1 and 60),
  email text not null check (length(email) <= 120),
  whatsapp text not null check (whatsapp ~ '^\+[0-9]{7,15}$'),
  country text not null check (length(country) between 2 and 60),
  help_with text not null check (length(help_with) between 2 and 80),
  visitor_tz text check (length(visitor_tz) <= 64),
  staff_note text check (length(staff_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Never two live bookings at the same start for one doctor (book_first_call also checks overlaps under a lock).
create unique index if not exists bookings_one_per_slot on public.bookings (doctor_id, starts_at) where status = 'booked';
create index if not exists bookings_starts_at on public.bookings (starts_at);

-- 6. Row level security: staff only. Visitors never read these tables directly.
alter table public.booking_doctors enable row level security;
alter table public.booking_settings enable row level security;
alter table public.booking_hours enable row level security;
alter table public.booking_time_off enable row level security;
alter table public.bookings enable row level security;

do $$
declare t text;
begin
  foreach t in array array['booking_doctors', 'booking_settings', 'booking_hours', 'booking_time_off', 'bookings'] loop
    execute format('drop policy if exists staff_all on public.%I', t);
    execute format('create policy staff_all on public.%I for all to authenticated using (public.is_studio_member()) with check (public.is_studio_member())', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
  end loop;
end $$;
-- Staff cannot insert bookings by hand through the table (they come from the website); they can update status and notes.
revoke insert, delete on table public.bookings from authenticated;

-- 7. Free start times for the next days_ahead days, with which doctors are free. Internal.
create or replace function public.booking_slots(p_doctor text default 'any')
returns table (starts_at timestamptz, doctors text[])
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare s public.booking_settings;
begin
  select * into s from public.booking_settings where id;
  return query
  with today as (select (now() at time zone s.tz)::date as d),
  days as (select (t.d + g)::date as day from today t, generate_series(0, s.days_ahead) g),
  cand as (
    select h.doctor_id, (ts at time zone s.tz) as st
    from days dy
    join public.booking_hours h on h.weekday = extract(dow from dy.day)
    join public.booking_doctors doc on doc.id = h.doctor_id and doc.active
    cross join lateral generate_series(
      dy.day + h.start_time,
      dy.day + h.end_time - make_interval(mins => s.slot_minutes),
      make_interval(mins => s.slot_minutes + s.gap_minutes)) ts
    where p_doctor = 'any' or h.doctor_id = p_doctor
  )
  select c.st, array_agg(c.doctor_id order by c.doctor_id)
  from cand c
  where c.st >= now() + make_interval(hours => s.min_notice_hours)
    and not exists (
      select 1 from public.bookings b
      where b.doctor_id = c.doctor_id and b.status = 'booked'
        and tstzrange(b.starts_at, b.ends_at) && tstzrange(c.st, c.st + make_interval(mins => s.slot_minutes + s.gap_minutes)))
    and not exists (
      select 1 from public.booking_time_off o
      where o.doctor_id = c.doctor_id
        and tstzrange(o.starts_at, o.ends_at) && tstzrange(c.st, c.st + make_interval(mins => s.slot_minutes)))
  group by c.st
  order by c.st;
end $$;

-- What the public website sees: free start times only. No doctor names (Prakash, 2026-12-17).
create or replace function public.booking_free_times()
returns table (starts_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public
as $$ select f.starts_at from public.booking_slots('any') f $$;

-- Public facts the booking widget needs: call length and how the call happens.
create or replace function public.booking_info()
returns jsonb
language sql stable security definer set search_path = pg_catalog, public
as $$
  select jsonb_build_object('slot_minutes', s.slot_minutes, 'call_mode', s.call_mode, 'days_ahead', s.days_ahead)
  from public.booking_settings s where s.id
$$;

-- 8. Make a booking. Called only by the Edge Function (service_role) after the spam check.
create or replace function public.book_first_call(
  p_doctor text, p_starts_at timestamptz, p_first text, p_last text, p_email text,
  p_whatsapp text, p_country text, p_help text, p_tz text)
returns table (booking_id uuid, doctor_id text, doctor_name text, doctor_email text,
               starts_at timestamptz, ends_at timestamptz, call_mode text)
language plpgsql volatile security definer set search_path = pg_catalog, public
as $$
declare
  s public.booking_settings;
  free text[];
  pick text;
  wa text := '+' || regexp_replace(coalesce(p_whatsapp, ''), '[^0-9]', '', 'g');
  em text := lower(trim(coalesce(p_email, '')));
  new_id uuid;
begin
  if length(trim(coalesce(p_first, ''))) not between 1 and 60 or length(trim(coalesce(p_last, ''))) not between 1 and 60 then raise exception 'bad_name'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 120 then raise exception 'bad_email'; end if;
  if wa !~ '^\+[0-9]{7,15}$' then raise exception 'bad_whatsapp'; end if;
  if length(trim(coalesce(p_country, ''))) not between 2 and 60 then raise exception 'bad_country'; end if;
  if length(trim(coalesce(p_help, ''))) not between 2 and 80 then raise exception 'bad_help'; end if;

  -- One booking at a time across the site, so two visitors can never take the same slot.
  perform pg_advisory_xact_lock(hashtext('lifora_first_call'));
  select * into s from public.booking_settings where id;

  -- Flood guards: at most 2 upcoming calls per person, and 40 new bookings an hour site-wide.
  if (select count(*) from public.bookings b where b.status = 'booked' and b.starts_at > now()
        and (b.email = em or b.whatsapp = wa)) >= 2 then raise exception 'already_booked'; end if;
  if (select count(*) from public.bookings b where b.created_at > now() - interval '1 hour') >= 40 then raise exception 'busy'; end if;

  select f.doctors into free from public.booking_slots(coalesce(p_doctor, 'any')) f where f.starts_at = p_starts_at;
  if free is null then raise exception 'slot_taken'; end if;

  -- Alternate between doctors (Prakash, 2026-12-17): of the doctors free at this time,
  -- the one who was given a booking least recently takes it.
  select d into pick from unnest(free) d
  order by (select max(b.created_at) from public.bookings b where b.doctor_id = d and b.status <> 'cancelled') asc nulls first, d
  limit 1;

  insert into public.bookings (doctor_id, starts_at, ends_at, first_name, last_name, email, whatsapp, country, help_with, visitor_tz, created_at)
  values (pick, p_starts_at, p_starts_at + make_interval(mins => s.slot_minutes), trim(p_first), trim(p_last), em, wa,
          trim(p_country), trim(p_help), left(p_tz, 64), clock_timestamp())
  returning id into new_id;

  return query
  select b.id, b.doctor_id, d.name, d.alert_email, b.starts_at, b.ends_at, s.call_mode
  from public.bookings b join public.booking_doctors d on d.id = b.doctor_id where b.id = new_id;
end $$;

create or replace function public.bookings_touch() returns trigger language plpgsql set search_path = pg_catalog, public
as $$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists bookings_touch on public.bookings;
create trigger bookings_touch before update on public.bookings for each row execute function public.bookings_touch();

revoke execute on function public.booking_slots(text) from public, anon;
revoke execute on function public.booking_free_times() from public;
revoke execute on function public.booking_info() from public;
revoke execute on function public.book_first_call(text, timestamptz, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.booking_slots(text) to authenticated, service_role;
grant execute on function public.booking_free_times() to anon, authenticated;
grant execute on function public.booking_info() to anon, authenticated;
grant execute on function public.book_first_call(text, timestamptz, text, text, text, text, text, text, text) to service_role;
