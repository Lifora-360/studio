-- Security hardening (2026-12-14). Defence in depth: nothing here changes what signed-in staff can do,
-- and the public /pay/ page keeps its three functions (get_checkout, get_payment_request, submit_payment_reference).
-- Every function below already refuses visitors who are not on the Studio list; this also stops
-- signed-out visitors from calling them at all.

-- 1. Internal Studio functions: signed-in users only.
do $$
declare f text;
begin
  foreach f in array array[
    'public.is_studio_admin()', 'public.is_studio_member()', 'public.studio_role()',
    'public.get_supplement_catalogue()', 'public.list_supplement_bills()', 'public.save_supplement_order(jsonb)',
    'public.create_payment_request(text, text, text, numeric, timestamptz)', 'public.mark_payment_paid(uuid, text)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- 2. Signed-out visitors get no direct table access (row level security already blocks them; this removes the grant too).
revoke all on table public.payment_admins, public.payment_requests, public.studio_staff,
  public.supplement_catalogue, public.supplement_orders from anon;

-- 3. Functions created later are not callable by signed-out visitors unless granted on purpose.
alter default privileges in schema public revoke execute on functions from public, anon;
