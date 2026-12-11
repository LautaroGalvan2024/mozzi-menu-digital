create table private.commerce_workflow_flags (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  store_repeat boolean not null default false
);
alter table private.commerce_workflow_flags enable row level security;
revoke all on private.commerce_workflow_flags from public, anon, authenticated, service_role;

create function public.get_store_repeat_enabled(p_restaurant_slug text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.restaurants r
    join private.commerce_workflow_flags f on f.restaurant_id = r.id
    where r.slug = p_restaurant_slug and r.status = 'active' and r.store_enabled and f.store_repeat
  );
$$;
revoke all on function public.get_store_repeat_enabled(text) from public, anon, authenticated, service_role;
grant execute on function public.get_store_repeat_enabled(text) to anon, authenticated;

-- The recovery endpoint validates and rate-limits the existing temporary capability.
-- Only transferable merchandise fields are returned; never copy notes or contact details.
create function public.get_store_repeat_order(p_action_id uuid, p_recovery_token_hash text, p_restaurant_slug text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'actionId', o.action_id,
    'serverNow', statement_timestamp(),
    'minimumOrderCents', r.minimum_order_cents,
    'currencyCode', r.currency_code,
    'locale', r.locale,
    'stockCaps', coalesce((
      select jsonb_agg(jsonb_build_object(
        'productId', i.product_id,
        'quantity', least(i.quantity, greatest(b.on_hand - b.reserved, 0))
      ))
      from (
        select i.product_id, sum(i.quantity) as quantity
        from public.order_items i
        where i.order_id = o.id and i.restaurant_id = o.restaurant_id
        group by i.product_id
      ) i
      join public.inventory_balances b on b.restaurant_id = o.restaurant_id and b.product_id = i.product_id
      where r.inventory_mode = 'enforced' and r.inventory_cutover_id is null
    ), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'productId', i.product_id,
        'name', i.product_name_snapshot,
        'quantity', i.quantity,
        'lineTotalCents', i.line_total_cents,
        'optionIds', coalesce((
          select jsonb_agg(x.product_option_id order by x.created_at, x.id)
          from public.order_item_options x
          where x.order_item_id = i.id and x.restaurant_id = i.restaurant_id
        ), '[]'::jsonb)
      ) order by i.created_at, i.id)
      from public.order_items i where i.order_id = o.id and i.restaurant_id = o.restaurant_id
    ), '[]'::jsonb)
  )
  from public.orders o
  join private.order_confirmation_recovery_tokens t on t.order_id = o.id
  join public.restaurants r on r.id = o.restaurant_id
  join private.commerce_workflow_flags f on f.restaurant_id = r.id
  where o.action_id = p_action_id
    and t.token_hash = p_recovery_token_hash
    and t.expires_at > clock_timestamp()
    and r.slug = p_restaurant_slug
    and r.status = 'active' and r.store_enabled and f.store_repeat
    and o.channel = 'store' and o.checkout_mode = 'whatsapp';
$$;
revoke all on function public.get_store_repeat_order(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.get_store_repeat_order(uuid, text, text) to service_role;
