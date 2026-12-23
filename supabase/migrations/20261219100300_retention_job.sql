-- 001 lead capture: 12-month retention enforced in the database (AC-32, SR-28, OQ-5).
-- pg_cron runs daily as the migration owner (postgres, which bypasses RLS).
-- The job command contains no secrets.

create extension if not exists pg_cron with schema pg_catalog;

create function public.purge_expired_enquiries()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  delete from public.enquiries e
   where e.received_at < pg_catalog.now() - interval '12 months';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end
$$;

revoke all on function public.purge_expired_enquiries() from public, anon, authenticated, service_role;

-- cron.schedule upserts by job name, so re-applying is safe. 03:17 UTC daily.
select cron.schedule(
  'enquiries-retention',
  '17 3 * * *',
  'select public.purge_expired_enquiries()'
);
