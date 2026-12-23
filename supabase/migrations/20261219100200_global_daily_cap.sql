-- 001 lead capture: global daily cap enforced in the database (AC-15c, SR-18, D-3).
--
-- The cap is a one-row config table. Its value MUST equal the backend's GLOBAL_DAILY_CAP;
-- in production the backend refuses to start otherwise. Changing the cap = a new migration
--   update public.settings set global_daily_cap = <n>;
-- plus the matching GLOBAL_DAILY_CAP deploy. 90 is the SR-18 default (Resend free tier is
-- 100/day). Choosing the final value is go-live blocker 1 (OQ-20).

create table public.settings (
  id               boolean primary key default true,
  global_daily_cap integer not null,
  constraint settings_single_row check (id),
  constraint settings_cap_positive check (global_daily_cap > 0)
);

comment on table public.settings is 'Single-row DB-enforced settings for task 001 (global daily cap).';

insert into public.settings (id, global_daily_cap) values (true, 90);

alter table public.settings enable row level security;
alter table public.settings force row level security;
revoke all on public.settings from public, anon, authenticated, service_role;

-- Read-only accessor so the backend can compare its config with the enforced value.
create function public.global_daily_cap()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select s.global_daily_cap from public.settings s where s.id
$$;

-- BEFORE INSERT trigger: raise SQLSTATE P0429 once the rows received in the last 24 h
-- reach the cap. SECURITY DEFINER so it can count rows the caller may not read (the backend
-- has SELECT on `id` only). An advisory transaction lock serialises concurrent inserts so
-- the cap cannot be overshot across instances; lock_timeout bounds the wait (55P03 -> 503)
-- because service_role has no role-level lock_timeout of its own.
create function public.enforce_global_daily_cap()
returns trigger
language plpgsql
security definer
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_cap   integer;
  v_count bigint;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('public.enquiries.global_daily_cap'));

  select s.global_daily_cap into v_cap from public.settings s where s.id;
  if v_cap is null then
    raise exception 'global daily cap is not configured' using errcode = 'P0429';
  end if;

  select count(*) into v_count
    from public.enquiries e
   where e.received_at > pg_catalog.now() - interval '24 hours';

  if v_count >= v_cap then
    raise exception 'global daily cap reached' using errcode = 'P0429';
  end if;
  return new;
end
$$;

create trigger enquiries_global_daily_cap
  before insert on public.enquiries
  for each row execute function public.enforce_global_daily_cap();

revoke all on function public.global_daily_cap()          from public, anon, authenticated, service_role;
revoke all on function public.enforce_global_daily_cap()  from public, anon, authenticated, service_role;
-- The backend reads the enforced cap at startup with .rpc('global_daily_cap').
grant execute on function public.global_daily_cap() to service_role;
