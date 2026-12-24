-- A replenishment list is a reusable assortment, not a cart or a reservation.
-- It exists independently of named habits and the temporary receipt pilot.
alter table private.commerce_workflow_flags
  add column store_replenishment boolean not null default false,
  add constraint replenishment_requires_account check (not store_replenishment or store_account);

create table private.store_replenishment_lists (
  restaurant_id uuid not null,
  customer_id uuid not null,
  version integer not null check (version > 0),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 100),
  request_id uuid not null,
  request_hash bytea not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (restaurant_id, customer_id),
  foreign key (restaurant_id, customer_id)
    references private.store_customers(restaurant_id, id) on delete cascade
);
alter table private.store_replenishment_lists enable row level security;
revoke all on private.store_replenishment_lists from public, anon, authenticated, service_role;

-- Turning off accounts also turns off this opt-in. Re-enabling accounts alone
-- must never silently republish a list. Neither switch deletes saved merchandise.
create function private.disable_store_replenishment()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.store_replenishment := false;
  insert into public.audit_logs (restaurant_id, actor_user_id, action, entity_type, entity_id, metadata)
    values (new.restaurant_id, auth.uid(), 'update', 'store_replenishment_settings', new.restaurant_id,
      jsonb_build_object('enabled', false, 'reason', 'account_disabled'));
  return new;
end $$;
create trigger disable_store_replenishment before update of store_account on private.commerce_workflow_flags
  for each row when (old.store_replenishment and not new.store_account)
  execute function private.disable_store_replenishment();

create function public.get_store_replenishment_enabled(p_restaurant_slug text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.restaurants r
    join private.commerce_workflow_flags f on f.restaurant_id = r.id
    where r.slug = p_restaurant_slug and r.status = 'active' and r.store_enabled
      and f.store_account and f.store_replenishment
  )
$$;

create function public.set_store_replenishment_enabled(p_restaurant_slug text, p_enabled boolean)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  tenant uuid := private.store_feature_admin(p_restaurant_slug);
  settings private.commerce_workflow_flags;
begin
  select * into settings from private.commerce_workflow_flags where restaurant_id = tenant for update;
  if p_enabled is null or (p_enabled and (
    settings.store_account is not true or not exists (
      select 1 from public.restaurants r where r.id = tenant and r.store_enabled
    ))) then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_DISABLED';
  end if;
  if coalesce(settings.store_replenishment, false) is distinct from p_enabled then
    update private.commerce_workflow_flags set store_replenishment = p_enabled where restaurant_id = tenant;
    insert into public.audit_logs (restaurant_id, actor_user_id, action, entity_type, entity_id, metadata)
      values (tenant, auth.uid(), 'update', 'store_replenishment_settings', tenant,
        jsonb_build_object('enabled', p_enabled));
  end if;
  return p_enabled;
end $$;

-- Normalize configuration identity before comparing rows. An unchanged item
-- keeps its original price reference, even if its SKU/options have disappeared.
-- New/changed rows use the same publication, options and pricing rules as a
-- single habit item. The order-wide limits must not apply to this assortment.
create function private.store_list_snapshot(p_tenant uuid, p_items jsonb, p_previous jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  prior_by_key jsonb;
  item jsonb;
  previous jsonb;
  sku uuid;
  options uuid[];
  configuration text;
  seen text[] := '{}';
  snapshot jsonb := '[]';
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 100 then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
  end if;
  select jsonb_object_agg(jsonb_build_array(value->'productId', value->'optionIds')::text, value)
    into prior_by_key from jsonb_array_elements(p_previous);
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) is distinct from 'object'
      or item - array['productId','quantity','optionIds'] <> '{}'::jsonb
      or jsonb_typeof(item->'quantity') is distinct from 'number'
      or item->>'quantity' !~ '^([1-9][0-9]?|100)$'
      or jsonb_typeof(item->'optionIds') is distinct from 'array'
      or jsonb_array_length(item->'optionIds') > 30 then
      raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
    end if;
    sku := (item->>'productId')::uuid;
    options := array(select distinct value::uuid from jsonb_array_elements_text(item->'optionIds')
      where value is not null order by 1);
    configuration := jsonb_build_array(sku, options)::text;
    if sku is null or cardinality(options) <> jsonb_array_length(item->'optionIds') or configuration = any(seen) then
      raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
    end if;
    seen := array_append(seen, configuration);
    previous := prior_by_key->configuration;
    if previous->'quantity' = item->'quantity' then
      snapshot := snapshot || jsonb_build_array(previous);
    else
      snapshot := snapshot || private.store_habit_items(p_tenant, jsonb_build_array(item), '[]'::jsonb);
    end if;
  end loop;
  return snapshot;
exception when sqlstate '22023' then
  if sqlerrm = 'STORE_HABIT_UNAVAILABLE' then
    raise exception using errcode = '22023', message = 'STORE_LIST_UNAVAILABLE';
  end if;
  raise;
end $$;

-- Serialize first creation and later writes for this buyer only. Last-request
-- replay returns the same committed version with fresh market data. A retry
-- after an intervening write conflicts instead of restoring an older draft.
create function private.save_store_list(p_tenant uuid, p_customer uuid, p_input jsonb)
returns void language plpgsql volatile set search_path = '' as $$
declare
  current_list private.store_replenishment_lists;
  request_key uuid := (p_input->>'requestId')::uuid;
  expected integer := (p_input->>'version')::integer;
  payload_hash bytea;
  snapshot jsonb;
begin
  if request_key is null or expected is null or expected < 0
    or jsonb_typeof(p_input->'version') is distinct from 'number' then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
  end if;
  payload_hash := extensions.digest(jsonb_build_array(expected, p_input->'items')::text, 'sha256');
  perform pg_advisory_xact_lock(hashtextextended('store-list:' || p_tenant::text || ':' || p_customer::text, 0));
  select * into current_list from private.store_replenishment_lists
    where restaurant_id = p_tenant and customer_id = p_customer for update;
  if current_list.request_id = request_key and current_list.request_hash = payload_hash then
    return;
  end if;
  if current_list.request_id = request_key or coalesce(current_list.version, 0) <> expected then
    raise exception using errcode = '22023', message = 'STORE_LIST_CONFLICT';
  end if;
  snapshot := private.store_list_snapshot(p_tenant, p_input->'items', current_list.items);
  -- Keep the version even after removing the last row. An old tab with
  -- version zero must not be able to recreate a cleared list.
  insert into private.store_replenishment_lists (restaurant_id, customer_id, version, items, request_id, request_hash)
    values (p_tenant, p_customer, expected + 1, snapshot, request_key, payload_hash)
    on conflict (restaurant_id, customer_id) do update
      set version = excluded.version, items = excluded.items, request_id = excluded.request_id,
          request_hash = excluded.request_hash, updated_at = clock_timestamp();
end $$;

-- Re-price the entire proposed cart, including lines which the shopper had
-- added manually. A different note can split two existing rows of the same
-- configuration. Notes themselves are never part of this read-only request.
create function private.store_list_review_valid(
  p_tenant uuid, p_version integer, p_items jsonb, p_cart_ids jsonb, p_review jsonb
) returns boolean language plpgsql stable set search_path = '' as $$
declare
  lines jsonb := p_review->'lines';
  priced jsonb;
begin
  if jsonb_typeof(p_review) is distinct from 'object'
    or p_review - array['version','lines','subtotalCents'] <> '{}'::jsonb
    or p_review->'version' is distinct from to_jsonb(p_version)
    or jsonb_typeof(p_review->'subtotalCents') is distinct from 'number'
    or jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines) not between 1 and 25
    or private.commerce_accepts_orders(p_tenant, 'store') is not true then
    return false;
  end if;
  if not lines @> '[{"fromList":true}]'::jsonb or exists (
    select 1 from jsonb_array_elements(lines)
    where jsonb_typeof(value->'fromList') is distinct from 'boolean'
      or value - array['productId','quantity','optionIds','fromList'] <> '{}'::jsonb
  ) then
    return false;
  end if;
  -- A fresh calculation cannot preserve an unavailable snapshot. The shared
  -- validator checks product publication, options and the 100-unit cart cap.
  priced := private.store_habit_items(p_tenant, lines, '[]'::jsonb);
  return (
    with requested as (
      select (item->>'productId')::uuid as sku, item->'optionIds' as options,
        (item->>'quantity')::integer as units, (item->>'lineTotalCents')::bigint as total,
        (lines->(position::integer - 1)->>'fromList')::boolean as from_list
      from jsonb_array_elements(priced) with ordinality as x(item,position)
    ), demand as (
      select sku, sum(units) as units from requested group by sku
    )
    select (select sum(total) from requested) = (p_review->>'subtotalCents')::bigint
      and not exists (
        select 1 from requested x where
          (not x.from_list and not (p_cart_ids ? x.sku::text)) or
          (x.from_list and not exists (
            select 1 from jsonb_array_elements(p_items) saved
            where saved->>'productId' = x.sku::text and saved->'optionIds' = x.options
          ))
      )
      and not exists (
        select 1 from requested where from_list group by sku, options having count(*) > 1
      )
      and not exists (
        select 1 from demand d join public.restaurants r on r.id = p_tenant
        join public.products p on p.id = d.sku and p.restaurant_id = r.id
        left join public.inventory_balances b on b.restaurant_id = r.id and b.product_id = d.sku
        where not p.available or r.inventory_cutover_id is not null
           or r.inventory_mode not in ('never_enabled', 'enforced')
           or (r.inventory_mode = 'enforced' and b.on_hand - b.reserved < d.units)
      )
  );
exception when sqlstate '22023' or invalid_text_representation or numeric_value_out_of_range then
  return false;
end $$;

-- Service-only boundary called from the existing store-account Edge Function.
-- The merchant and buyer are always derived on the server, never from row IDs
-- in the request. Context and current list are read in one statement snapshot.
create function public.store_replenishment(p_action text, p_restaurant_slug text, p_input jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  tenant uuid;
  customer private.store_customers;
  cart_ids jsonb := coalesce(p_input->'cartProductIds', '[]'::jsonb);
begin
  if p_action is null or p_action not in ('getList','saveList')
    or jsonb_typeof(p_input) is distinct from 'object' or pg_column_size(p_input) > 196608
    or jsonb_typeof(cart_ids) <> 'array' or jsonb_array_length(cart_ids) > 25
    or (p_action = 'getList' and p_input - array['sessionHash','cartProductIds','review'] <> '{}'::jsonb)
    or (p_action = 'saveList' and p_input - array['sessionHash','cartProductIds','requestId','version','items'] <> '{}'::jsonb) then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
  end if;
  tenant := private.store_account_tenant(p_restaurant_slug);
  if not (select store_replenishment from private.commerce_workflow_flags where restaurant_id = tenant) then
    raise exception using errcode = '22023', message = 'STORE_LIST_DISABLED';
  end if;
  customer := private.store_session_customer(tenant, p_input->>'sessionHash');
  if p_action = 'saveList' then
    perform private.save_store_list(tenant, customer.id, p_input);
  end if;
  return (
    select jsonb_build_object('version', coalesce(l.version, 0))
      || private.store_merchandise_context(tenant, coalesce(l.items, '[]'::jsonb), cart_ids)
      || case when p_input ? 'review' then jsonb_build_object('reviewValid',
        private.store_list_review_valid(tenant, coalesce(l.version, 0), coalesce(l.items, '[]'::jsonb),
          cart_ids, p_input->'review')) else '{}'::jsonb end
    from (values (tenant, customer.id)) as owner(restaurant_id, customer_id)
    left join private.store_replenishment_lists l using (restaurant_id, customer_id)
  );
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
end $$;

revoke all on function private.disable_store_replenishment(), private.store_list_snapshot(uuid,jsonb,jsonb),
  private.store_list_review_valid(uuid,integer,jsonb,jsonb,jsonb),
  private.save_store_list(uuid,uuid,jsonb), public.get_store_replenishment_enabled(text),
  public.set_store_replenishment_enabled(text,boolean), public.store_replenishment(text,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.get_store_replenishment_enabled(text) to anon, authenticated, service_role;
grant execute on function public.set_store_replenishment_enabled(text,boolean) to authenticated;
grant execute on function public.store_replenishment(text,text,jsonb) to service_role;
