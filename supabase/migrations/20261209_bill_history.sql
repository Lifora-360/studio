-- Bill history: every supplement bill can be found again and reopened as its PDF.
-- The Supplements page now sends a snapshot of the whole bill (client, doctor, days, rows with the
-- client price and bottles used, payment link) as p.doc. It is stored on the order, and staff list
-- past bills through list_supplement_bills(), which never returns cost prices.
-- Additive only.

alter table public.supplement_orders add column if not exists doc jsonb;

-- Same as before, plus: keep the latest snapshot of the bill in doc.
create or replace function public.save_supplement_order(p jsonb)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_items jsonb := '[]'::jsonb;
  it jsonb;
  c record;
  cost numeric;
  v_cost_total numeric := 0;
  v_client_total numeric := 0;
  v_doc jsonb := case when jsonb_typeof(p->'doc') = 'object' then p->'doc' else null end;
  existing record;
begin
  if not public.is_studio_member() then raise exception 'Not authorised'; end if;
  if coalesce(trim(p->>'bill_no'), '') = '' or coalesce(trim(p->>'client_name'), '') = '' then raise exception 'Bill number and client name are required'; end if;
  for it in select * from jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) loop
    cost := 0;
    if coalesce(it->>'pack', '') <> 'custom' then
      select cost_price into c from public.supplement_catalogue where name = it->>'name' and pack = it->>'pack';
      if found then cost := c.cost_price; end if;
    end if;
    v_items := v_items || jsonb_build_object('name', it->>'name', 'pack', it->>'pack', 'label', it->>'label',
                                         'qty', (it->>'qty')::int, 'cost', cost, 'client', (it->>'client')::numeric);
    v_cost_total := v_cost_total + (it->>'qty')::int * cost;
    v_client_total := v_client_total + (it->>'qty')::int * (it->>'client')::numeric;
  end loop;

  select * into existing from public.supplement_orders where bill_no = p->>'bill_no';
  if not found then
    insert into public.supplement_orders(bill_no, bill_date, client_name, client_phone, client_address, doctor_name, days,
                                         items, local_items, cost_total, client_total, payment_request_id, doc)
    values (p->>'bill_no', nullif(p->>'bill_date','')::date, trim(p->>'client_name'), nullif(trim(p->>'client_phone'),''),
            nullif(trim(p->>'client_address'),''), nullif(trim(p->>'doctor_name'),''), nullif(p->>'days','')::int,
            v_items, coalesce(p->'local_items', '[]'::jsonb), v_cost_total, v_client_total, nullif(p->>'payment_request_id','')::uuid, v_doc);
  elsif existing.admin_edited then
    -- The admin has edited this cost sheet: keep their items and prices, only fill in new contact/payment details.
    -- The bill itself (what the client got) is still kept up to date in doc.
    update public.supplement_orders set
      payment_request_id = coalesce(nullif(p->>'payment_request_id','')::uuid, payment_request_id),
      client_phone = coalesce(client_phone, nullif(trim(p->>'client_phone'),'')),
      client_address = coalesce(client_address, nullif(trim(p->>'client_address'),'')),
      doc = coalesce(v_doc, doc),
      updated_at = now()
    where bill_no = p->>'bill_no';
  else
    update public.supplement_orders set
      bill_date = nullif(p->>'bill_date','')::date, client_name = trim(p->>'client_name'),
      client_phone = nullif(trim(p->>'client_phone'),''), client_address = nullif(trim(p->>'client_address'),''),
      doctor_name = nullif(trim(p->>'doctor_name'),''), days = nullif(p->>'days','')::int,
      items = v_items, local_items = coalesce(p->'local_items', '[]'::jsonb), cost_total = v_cost_total, client_total = v_client_total,
      payment_request_id = coalesce(nullif(p->>'payment_request_id','')::uuid, payment_request_id),
      doc = coalesce(v_doc, doc),
      updated_at = now()
    where bill_no = p->>'bill_no';
  end if;
end $$;
revoke all on function public.save_supplement_order(jsonb) from public;
grant execute on function public.save_supplement_order(jsonb) to authenticated;

-- Past bills for staff and admin: client-side fields only, never cost prices.
-- Older bills (saved before doc existed) come back with their billed items and client prices.
create or replace function public.list_supplement_bills()
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public
as $$
begin
  if not public.is_studio_member() then raise exception 'Not authorised'; end if;
  return coalesce((
    select jsonb_agg(b order by b.updated_at desc)
    from (
      select o.id, o.bill_no, o.bill_date, o.client_name, o.client_phone, o.client_address, o.doctor_name, o.days,
             o.local_items, o.payment_request_id, o.updated_at, o.doc,
             (select coalesce(jsonb_agg(jsonb_build_object('name', i->>'name', 'pack', i->>'pack', 'label', i->>'label',
                                                           'qty', (i->>'qty')::int, 'client', (i->>'client')::numeric)), '[]'::jsonb)
                from jsonb_array_elements(o.items) i) as items
      from public.supplement_orders o
      order by o.updated_at desc
      limit 500
    ) b
  ), '[]'::jsonb);
end $$;
revoke all on function public.list_supplement_bills() from public;
grant execute on function public.list_supplement_bills() to authenticated;
