-- These read-only aggregates require private receipt and preparation data.
-- Their public wrappers use the same order-management scope as delivery reports.
create function private.store_operations_report(p_restaurant_id uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.check_delivery_report_request(
    auth.uid() is not null and private.can_manage_orders(p_restaurant_id),
    case when isfinite(p_from) and isfinite(p_to) then p_to - p_from between 0 and 365 else false end,
    'DELIVERY_REPORT_RANGE_INVALID'
  );

  return (
    with bounds as (
      select p_from::timestamp at time zone r.timezone as starts_at,
             (p_to + 1)::timestamp at time zone r.timezone as ends_at
      from public.restaurants r where r.id = p_restaurant_id
    ), accepted as (
      select distinct on (coalesce(o.root_order_id, o.id))
        case when isfinite(o.created_at) and o.created_at <= o.accepted_at
                  and (o.completed_at is null or o.accepted_at <= o.completed_at)
          then extract(epoch from o.accepted_at - o.created_at) end as seconds
      from bounds b join public.orders o on o.restaurant_id = p_restaurant_id
      where o.channel = 'store' and o.status in ('accepted', 'completed')
        and o.inventory_outcome not in ('corrected', 'returned')
        and o.accepted_at >= b.starts_at and o.accepted_at < b.ends_at
        and o.accepted_at <= statement_timestamp()
      order by coalesce(o.root_order_id, o.id), o.accepted_at desc, o.id
    ), delivered as materialized (
      select distinct on (coalesce(o.root_order_id, o.id))
        o.id, o.total_cents, o.currency_code, o.checkout_mode, o.payment_status,
        case when isfinite(o.created_at) and isfinite(o.accepted_at)
                  and o.created_at <= o.accepted_at and o.accepted_at <= o.completed_at
          then extract(epoch from o.completed_at - o.accepted_at) end as seconds
      from bounds b join public.orders o on o.restaurant_id = p_restaurant_id
      where o.channel = 'store' and o.status = 'completed'
        and o.inventory_outcome not in ('corrected', 'returned')
        and o.completed_at >= b.starts_at and o.completed_at < b.ends_at
        and o.completed_at <= statement_timestamp()
      order by coalesce(o.root_order_id, o.id), o.completed_at desc, o.id
    ), verified_payments as (
      select d.currency_code, d.total_cents, receipt.amount_cents as collected
      from delivered d
      left join private.online_payment_attempts a
        on d.checkout_mode = 'online' and d.payment_status = 'approved'
        and a.order_id = d.id and a.restaurant_id = p_restaurant_id
      left join private.payment_accounts account
        on account.id = a.account_id and account.restaurant_id = p_restaurant_id and account.live_mode is true
      left join private.online_payment_receipts receipt
        on account.id is not null and receipt.attempt_id = a.id and receipt.provider_payment_id = a.provider_payment_id
        and receipt.status = 'approved' and receipt.currency = d.currency_code
        and receipt.amount_cents = d.total_cents
    ), collected as (
      select currency_code, sum(collected)::text as amount_cents,
        count(collected) as recorded,
        count(*) filter (where collected is null and total_cents > 0) as unrecorded,
        count(*) filter (where collected is null and total_cents = 0) as not_applicable
      from verified_payments
      group by currency_code
    )
    select jsonb_build_object(
      'acceptance', (select jsonb_build_object(
        'eligible', count(*), 'samples', count(seconds), 'averageSeconds', round(avg(seconds))::bigint
      ) from accepted),
      'delivery', (select jsonb_build_object(
        'eligible', count(*), 'samples', count(seconds), 'averageSeconds', round(avg(seconds))::bigint
      ) from delivered),
      'collection', coalesce((select jsonb_agg(jsonb_build_object(
        'currency', currency_code, 'amountCents', amount_cents, 'recorded', recorded,
        'unrecorded', unrecorded, 'notApplicable', not_applicable
      ) order by currency_code) from collected), '[]'::jsonb)
    )
  );
end;
$$;

create function private.store_operations_attention(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.check_delivery_report_request(
    auth.uid() is not null and private.can_manage_orders(p_restaurant_id),
    true, 'DELIVERY_ATTENTION_PAGE_INVALID'
  );

  return (
    with active_deliveries as (
      select o.delivery_zone_id, o.estimated_delivery_date
      from public.orders o
      where o.restaurant_id = p_restaurant_id and o.channel = 'store'
        and o.fulfillment_type = 'delivery' and o.inventory_outcome = 'none'
        and o.status in ('generated', 'whatsapp_opened', 'accepted')
        and (o.checkout_mode <> 'online' or o.payment_status = 'approved')
        and (o.status = 'accepted' or o.expires_at is null or o.expires_at > statement_timestamp())
    ), zones as (
      select z.id, coalesce(z.name, 'Sin zona registrada') as name, count(*) as total,
        count(d.estimated_delivery_date) as with_estimate,
        count(*) filter (where d.estimated_delivery_date is null) as without_estimate
      from active_deliveries d
      left join public.delivery_zones z on z.id = d.delivery_zone_id and z.restaurant_id = p_restaurant_id
      group by z.id, z.name
    ), preparation as (
      select coalesce((select f.enabled from private.shared_order_preparation_flags f
        where f.restaurant_id = p_restaurant_id), false) as enabled
    ), shortage_lines as (
      select i.product_id, i.product_name_snapshot as name, i.product_code_snapshot as sku,
        i.variant_attributes_snapshot as variant, i.id, m.updated_at, o.id as order_id
      from preparation f
      join private.shared_order_preparation_items m
        on f.enabled and m.restaurant_id = p_restaurant_id and m.state = 'shortage'
      join public.order_items i on i.id = m.order_item_id and i.restaurant_id = m.restaurant_id
      join public.orders o on o.id = i.order_id and o.restaurant_id = i.restaurant_id
      where o.channel = 'store' and o.status = 'accepted' and o.inventory_outcome = 'none'
        and (o.checkout_mode <> 'online' or o.payment_status = 'approved')
    ), shortage_products as (
      select name, sku, variant, id, lines from (
        select s.*, count(*) over sku_lines as lines,
          row_number() over (sku_lines order by updated_at desc, id) as label_position
        from shortage_lines s
        window sku_lines as (
          partition by product_id, case when product_id is null then sku end
        )
      ) ranked where label_position = 1
      order by lines desc, sku, name, id limit 20
    )
    select jsonb_build_object(
      'zones', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'total', total,
        'withEstimate', with_estimate, 'withoutEstimate', without_estimate
      ) order by total desc, name, id) from zones), '[]'::jsonb),
      'shortages', jsonb_build_object(
        'enabled', (select enabled from preparation),
        'orders', (select count(distinct order_id) from shortage_lines),
        'lines', (select count(*) from shortage_lines),
        'products', coalesce((select jsonb_agg(jsonb_build_object(
          'name', name, 'sku', sku, 'variant', variant, 'lines', lines
        ) order by lines desc, sku, name, id) from shortage_products), '[]'::jsonb)
      )
    )
  );
end;
$$;

create function public.get_store_operations_report(p_restaurant_id uuid, p_from date, p_to date)
returns jsonb language sql stable security invoker set search_path = ''
begin atomic
  select private.store_operations_report(p_restaurant_id, p_from, p_to);
end;

create function public.get_store_operations_attention(p_restaurant_id uuid)
returns jsonb language sql stable security invoker set search_path = ''
begin atomic
  select private.store_operations_attention(p_restaurant_id);
end;

revoke all on function private.store_operations_report(uuid,date,date), private.store_operations_attention(uuid),
  public.get_store_operations_report(uuid,date,date), public.get_store_operations_attention(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.store_operations_report(uuid,date,date), private.store_operations_attention(uuid),
  public.get_store_operations_report(uuid,date,date), public.get_store_operations_attention(uuid)
  to authenticated;
