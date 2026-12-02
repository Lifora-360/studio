-- Admins can change the cost and client prices of catalogue items, and nothing else.
grant update (cost_price, client_price, updated_at) on public.supplement_catalogue to authenticated;
create policy "admins update supplement prices" on public.supplement_catalogue
  for update to authenticated
  using (public.is_studio_admin())
  with check (public.is_studio_admin());
alter table public.supplement_catalogue
  add constraint supplement_catalogue_prices_check check (cost_price >= 0 and client_price >= 0) not valid;
create or replace function public.touch_supplement_catalogue() returns trigger
  language plpgsql set search_path = pg_catalog, public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists supplement_catalogue_touch on public.supplement_catalogue;
create trigger supplement_catalogue_touch before update on public.supplement_catalogue
  for each row execute function public.touch_supplement_catalogue();
