-- Retrieval is bounded by tenant and completion date, independent of the date an
-- order was placed. The old dashboard RPC intentionally keeps its original rules.
create index orders_delivery_report_idx on public.orders (restaurant_id, completed_at)
  where status = 'completed' and inventory_outcome not in ('corrected', 'returned');

create index orders_delivery_attention_idx
  on public.orders (restaurant_id, estimated_delivery_date, created_at, id)
  where status in ('generated', 'whatsapp_opened', 'accepted')
    and (checkout_mode <> 'online' or payment_status = 'approved');

-- The parsed SQL bodies below bind private.can_manage_orders at creation time.
-- Callers need no USAGE on private, and orders, order_items and restaurants
-- retain their ordinary row-level security throughout both invoker RPCs.
create function private.check_delivery_report_request(
  p_authorized boolean, p_valid boolean, p_validation_message text
) returns void
language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_authorized is not true then
    raise exception using errcode = '42501', message = 'DELIVERY_REPORT_FORBIDDEN';
  end if;
  if p_valid is not true then
    raise exception using errcode = '22023', message = p_validation_message;
  end if;
end;
$$;

create function public.get_delivery_report(p_restaurant_id uuid, p_from date, p_to date)
returns jsonb language sql stable security invoker set search_path = ''
begin atomic
  select private.check_delivery_report_request(
    auth.uid() is not null and private.can_manage_orders(p_restaurant_id),
    case when isfinite(p_from) and isfinite(p_to) then p_to - p_from between 0 and 365 else false end,
    'DELIVERY_REPORT_RANGE_INVALID'
  );

  with settings as (
    select r.timezone, p_from - (p_to - p_from + 1) as previous_from,
           case when p_to - p_from < 31 then 1 else 7 end as bucket_days
    from public.restaurants r where r.id = p_restaurant_id
  ), delivered as (
    -- A replacement requires its predecessor to be corrected or returned.
    -- Keep one valid commercial case and use the winning order's own snapshot.
    select distinct on (coalesce(o.root_order_id, o.id))
           o.id, o.currency_code, o.total_cents, o.completed_at,
           (o.completed_at at time zone s.timezone)::date as local_day
    from settings s join public.orders o on o.restaurant_id = p_restaurant_id
    where o.status = 'completed' and o.inventory_outcome not in ('corrected', 'returned')
      and o.completed_at >= s.previous_from::timestamp at time zone s.timezone
      and o.completed_at < (p_to + 1)::timestamp at time zone s.timezone
    order by coalesce(o.root_order_id, o.id), o.completed_at desc, o.id
  ), totals as (
    select local_day >= p_from as in_period, currency_code, count(*) as deliveries,
           sum(total_cents) as amount_cents
    from delivered group by 1, 2
  ), periods as (
    select p.in_period, jsonb_build_object(
      'deliveries', coalesce(sum(t.deliveries), 0),
      'amounts', coalesce(jsonb_agg(jsonb_build_object(
        'currency', t.currency_code, 'amountCents', t.amount_cents::text, 'deliveries', t.deliveries
      ) order by t.currency_code) filter (where t.currency_code is not null), '[]'::jsonb)
    ) as summary
    from (values (true), (false)) p(in_period) left join totals t using (in_period)
    group by p.in_period
  ), bucket_totals as (
    select d.currency_code, (d.local_day - p_from) / s.bucket_days as bucket_index,
           sum(d.total_cents) as amount_cents
    from delivered d cross join settings s where d.local_day >= p_from group by 1, 2
  ), series as (
    select t.currency_code, p_from + n.bucket_index * s.bucket_days as starts,
           least(p_to, p_from + (n.bucket_index + 1) * s.bucket_days - 1) as ends,
           coalesce(b.amount_cents, 0) as amount_cents
    from settings s cross join totals t
    cross join lateral generate_series(0, (p_to - p_from) / s.bucket_days) n(bucket_index)
    left join bucket_totals b on b.currency_code = t.currency_code and b.bucket_index = n.bucket_index
    where t.in_period
  ), ranked_lines as (
    -- A product can change name or SKU. Rank by identity and use the most
    -- recent delivered snapshot for its label. Legacy rows retain their SKU.
    select i.product_name_snapshot as name, i.product_code_snapshot as sku,
           i.variant_attributes_snapshot as variant, i.id,
           sum(i.quantity) over sku_lines as units,
           row_number() over (sku_lines order by d.completed_at desc, i.id) as label_position
    from delivered d join public.order_items i
      on i.order_id = d.id and i.restaurant_id = p_restaurant_id
    where d.local_day >= p_from
    window sku_lines as (partition by i.product_id, case when i.product_id is null then i.product_code_snapshot end)
  ), top_products as (
    select name, sku, variant, units, id from ranked_lines where label_position = 1
    order by units desc, sku, name, id limit 10
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'previousFrom', s.previous_from, 'previousTo', p_from - 1,
    'timezone', s.timezone, 'bucket', case when s.bucket_days = 1 then 'day' else 'week' end,
    'current', (select summary from periods where in_period),
    'previous', (select summary from periods where not in_period),
    'series', coalesce((select jsonb_agg(jsonb_build_object(
      'from', starts, 'to', ends, 'currency', currency_code, 'amountCents', amount_cents::text
    ) order by starts, currency_code) from series), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object(
      'name', name, 'sku', sku, 'variant', variant, 'units', units
    ) order by units desc, sku, name, id) from top_products), '[]'::jsonb)
  ) from settings s;
end;

create function public.get_delivery_attention(p_restaurant_id uuid, p_group text, p_offset integer)
returns jsonb language sql stable security invoker set search_path = ''
begin atomic
  select private.check_delivery_report_request(
    auth.uid() is not null and private.can_manage_orders(p_restaurant_id),
    p_group in ('today', 'upcoming', 'undated') and p_offset >= 0,
    'DELIVERY_ATTENTION_PAGE_INVALID'
  );

  with business_day as (
    select (now() at time zone r.timezone)::date as today from public.restaurants r where r.id = p_restaurant_id
  ), pending as not materialized (
    select o.id, o.display_number, o.customer_name, o.status, o.estimated_delivery_date, o.created_at
    from public.orders o cross join business_day d
    where o.restaurant_id = p_restaurant_id and o.status in ('generated', 'whatsapp_opened', 'accepted')
      and (o.checkout_mode <> 'online' or o.payment_status = 'approved')
      and (o.status = 'accepted' or o.expires_at is null or o.expires_at > now())
      and ((p_group = 'today' and o.estimated_delivery_date <= d.today)
        or (p_group = 'upcoming' and o.estimated_delivery_date > d.today)
        or (p_group = 'undated' and o.estimated_delivery_date is null))
  ), page as (
    select * from pending order by estimated_delivery_date, created_at, id limit 10 offset p_offset
  )
  select jsonb_build_object(
    'today', d.today, 'count', (select count(*) from pending),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'id', id, 'number', display_number, 'customer', customer_name,
      'status', status, 'estimatedDate', estimated_delivery_date
    ) order by estimated_delivery_date, created_at, id) from page), '[]'::jsonb)
  ) from business_day d;
end;

revoke all on function private.check_delivery_report_request(boolean, boolean, text),
  public.get_delivery_report(uuid, date, date), public.get_delivery_attention(uuid, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function private.check_delivery_report_request(boolean, boolean, text),
  public.get_delivery_report(uuid, date, date), public.get_delivery_attention(uuid, text, integer)
  to authenticated;
