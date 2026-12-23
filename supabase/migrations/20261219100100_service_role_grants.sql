-- 001 lead capture: what the backend may do through the Supabase Data API (AC-30, SR-25 to SR-27).
--
-- The backend talks to Supabase over HTTPS with @supabase/supabase-js and the project's
-- service_role key (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY). Requests therefore run as the
-- built-in `service_role` Postgres role. That role has the BYPASSRLS attribute, so the RLS
-- set up in migration 100000 does not apply to it. Its limits on our tables are the exact
-- column-level grants below, plus the status-update guard trigger. Nothing is granted to
-- anon, authenticated or PUBLIC.
--
-- No password and no key appear here or anywhere in the repo.

-- Exact grants. Nothing on received_at (T-20), so the timestamp always comes from the DB.
grant insert (id, name, email, company, workflow, ip_hash) on public.enquiries to service_role;
grant update (notification_status, notification_attempts, notified_at) on public.enquiries to service_role;
-- Needed for PATCH /rest/v1/enquiries?id=eq.<uuid>: Postgres requires SELECT on every column
-- an UPDATE's WHERE clause reads. Only `id`: no PII column can be read back.
grant select (id) on public.enquiries to service_role;

-- Replaces the old RLS update policy (service_role bypasses RLS): the backend may only move
-- a row it stored in the last hour to 'sent' or 'failed'. Other roles (postgres, the
-- retention job) are not affected. SECURITY INVOKER so current_user is the API role.
create function public.guard_enquiry_status_update()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user = 'service_role' then
    if new.notification_status not in ('sent', 'failed') then
      raise exception 'notification status change not allowed' using errcode = '42501';
    end if;
    if old.received_at <= pg_catalog.now() - interval '1 hour' then
      raise exception 'enquiry is too old to update' using errcode = '42501';
    end if;
  end if;
  return new;
end
$$;

create trigger enquiries_guard_status_update
  before update on public.enquiries
  for each row execute function public.guard_enquiry_status_update();

revoke all on function public.guard_enquiry_status_update() from public, anon, authenticated, service_role;
