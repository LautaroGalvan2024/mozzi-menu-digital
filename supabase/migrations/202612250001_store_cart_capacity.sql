-- Apply in its own transaction. Never wait behind a busy store's checkout.
set local lock_timeout = '500ms';

-- Independent from accounts and the receipt pilot. No backfill: NULL retains
-- 100 units. Only the menu keeps the additional limit of 25 lines.
alter table private.commerce_workflow_flags
  add column store_max_units integer,
  add constraint commerce_workflow_flags_store_max_units_check
    check (store_max_units between 1 and 900) not valid;

create function public.get_store_cart_limit(p_restaurant_slug text)
returns integer language sql stable security definer set search_path = '' as $$
  select f.store_max_units
  from public.restaurants r join private.commerce_workflow_flags f on f.restaurant_id = r.id
  where r.slug = p_restaurant_slug and r.status = 'active'
    and (r.store_enabled or private.has_restaurant_role(r.id, array['restaurant_admin']::public.restaurant_role[]))
$$;

create function public.set_store_cart_limit(p_restaurant_slug text, p_max_units integer)
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  tenant uuid := private.store_feature_admin(p_restaurant_slug);
  previous integer;
begin
  if p_max_units is not null and p_max_units not between 1 and 900 then
    raise exception using errcode = '22023', message = 'STORE_CART_LIMIT_INVALID';
  end if;
  -- On the very first change a store may have no settings row to lock.
  perform pg_advisory_xact_lock(hashtextextended('store-capacity:' || tenant::text, 0));
  insert into private.commerce_workflow_flags (restaurant_id) values (tenant)
    on conflict (restaurant_id) do nothing;
  select store_max_units into strict previous from private.commerce_workflow_flags
    where restaurant_id = tenant for update;
  if previous is distinct from p_max_units then
    update private.commerce_workflow_flags set store_max_units = p_max_units
      where restaurant_id = tenant;
    update private.catalog_revisions set revision = revision + 1, updated_at = clock_timestamp()
      where restaurant_id = tenant;
    insert into public.audit_logs (restaurant_id, actor_user_id, action, entity_type, entity_id, metadata)
      values (tenant, auth.uid(), 'update', 'store_cart_settings', tenant,
        jsonb_build_object('previousMaxOrderUnits', previous, 'maxOrderUnits', p_max_units));
  end if;
  return p_max_units;
end $$;

-- Positive quantities imply at most N lines for an N-unit store. Saved order
-- drafts and live list reviews share the same total as new checkouts.
create function private.require_cart_capacity(p_limit integer, p_units bigint, p_subtotal numeric default 0)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_units > coalesce(p_limit, 100) then
    raise exception using errcode = '22023', message = 'ORDER_CAPACITY_EXCEEDED';
  end if;
  if p_subtotal > 9007199254740991 then
    raise exception using errcode = '22023', message = 'ORDER_AMOUNT_EXCEEDED';
  end if;
end $$;

-- Use only the server's priced snapshots. Two individually safe lines can
-- still exceed the largest exact number of cents supported by the clients.
create function private.require_store_draft_capacity(p_tenant uuid, p_items jsonb)
returns void language sql stable set search_path = '' as $$
  select private.require_cart_capacity(
    (select store_max_units from private.commerce_workflow_flags where restaurant_id = p_tenant),
    sum((item->>'quantity')::integer), sum((item->>'lineTotalCents')::bigint)
  ) from jsonb_array_elements(p_items) item
$$;

-- Both payment paths use this check after idempotent replay, before pricing.
-- A saved order can always be recovered after the limit changes. Account and
-- list operations already share-lock settings in private.store_account_tenant.
create function private.require_checkout_capacity(p_tenant uuid, p_channel text, p_lines integer, p_units integer)
returns void language plpgsql volatile set search_path = '' as $$
declare
  configured integer;
begin
  if p_channel = 'store' then
    select store_max_units into configured from private.commerce_workflow_flags
      where restaurant_id = p_tenant for share;
    if not found then
      -- Serialize a guest checkout against the first write, then re-read
      -- after any pending administrator transaction commits.
      perform pg_advisory_xact_lock_shared(hashtextextended('store-capacity:' || p_tenant::text, 0));
      select store_max_units into configured from private.commerce_workflow_flags
        where restaurant_id = p_tenant for share;
    end if;
  elsif p_lines > 25 then
    raise exception using errcode = '22023', message = 'ORDER_CAPACITY_EXCEEDED';
  end if;
  perform private.require_cart_capacity(configured, p_units);
end $$;

revoke all on function public.get_store_cart_limit(text), public.set_store_cart_limit(text,integer),
  private.require_cart_capacity(integer,bigint,numeric), private.require_checkout_capacity(uuid,text,integer,integer),
  private.require_store_draft_capacity(uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.get_store_cart_limit(text) to anon, authenticated, service_role;
grant execute on function public.set_store_cart_limit(text,integer) to authenticated;

-- As in the channel and precision migrations, amend only the reviewed portions
-- of the installed routines. Each replacement must match exactly once. Keep
-- the original owners, grants, pricing algorithms and receipt replay behavior.
do $migration$
declare
  routine record;
  definition text;
  edit text[];
  pricing regprocedure := 'private.create_order_transaction_without_request_hash(jsonb,text,text,text)'::regprocedure;
  context_fn regprocedure := 'private.store_merchandise_context(uuid,jsonb,jsonb)'::regprocedure;
  habit_items regprocedure := 'private.store_habit_items(uuid,jsonb,jsonb)'::regprocedure;
  review regprocedure := 'private.store_list_review_valid(uuid,integer,jsonb,jsonb,jsonb)'::regprocedure;
  replenishment regprocedure := 'public.store_replenishment(text,text,jsonb)'::regprocedure;
begin
  for routine in
    select signature, array_agg(array[original,replacement]) as patches
    from (values
    -- Public storefront metadata, repeat receipts and account snapshots share
    -- one representation. Keep the menu projection unchanged.
    ('public.get_public_catalog_meta(text,text)'::regprocedure,
      $old$'storeOrderingPolicy', r.store_ordering_policy
    )$old$,
      $new$'storeOrderingPolicy', r.store_ordering_policy
    ) || case when p_channel = 'store' then jsonb_build_object('maxOrderUnits',
      (select store_max_units from private.commerce_workflow_flags where restaurant_id = r.id))
      else '{}'::jsonb end$new$),
    ('public.get_store_repeat_order(uuid,text,text)'::regprocedure,
      $old$'actionId', o.action_id,$old$,
      $new$'actionId', o.action_id, 'maxOrderUnits', f.store_max_units,$new$),
    (context_fn, 'where r.id = p_tenant',
      $new$join private.commerce_workflow_flags settings on settings.restaurant_id = r.id
  where r.id = p_tenant$new$),
    (context_fn, $old$'items', p_lines,$old$,
      $new$'items', p_lines, 'maxOrderUnits', settings.store_max_units,$new$),
    (context_fn, 'least(100, greatest(0, b.on_hand - b.reserved))',
      'least(coalesce(settings.store_max_units, 100), greatest(0, b.on_hand - b.reserved))'),

    -- A large store request may include options and per-line notes. Menu
    -- retains its original byte ceiling. Reject malformed quantities before
    -- normalizing lines, including missing values that could nullify totals.
    ('private.create_order_transaction_with_request_hash(jsonb,text,text,text)'::regprocedure,
      'pg_column_size(p_request)>131072',
      $new$pg_column_size(p_request) > (case when p_request->>'channel' = 'store' then 4194304 else 131072 end)$new$),
    (pricing, 'pg_column_size(p_request) > 131072',
      $new$pg_column_size(p_request) > (case when p_request->>'channel' = 'store' then 4194304 else 131072 end)$new$),
    (pricing, $old$jsonb_typeof(p_request -> 'items') <> 'array'
     or jsonb_array_length(p_request -> 'items') not between 1 and 50$old$,
      $new$jsonb_typeof(p_request -> 'items') is distinct from 'array'
     or jsonb_array_length(p_request -> 'items') not between 1 and 900$new$),
    (pricing, 'if v_quantity not between 1 and 100', 'if v_quantity is null or v_quantity not between 1 and 900'),
    (pricing, $old$if v_total_quantity > 100 then
      raise exception using errcode = '22023', message = 'TOTAL_QUANTITY_EXCEEDED';$old$,
      $new$if v_total_quantity > 900 then
      raise exception using errcode = '22023', message = 'ORDER_CAPACITY_EXCEEDED';$new$),
    -- JSONB concatenation recopies the entire accumulated document on each
    -- line. Append to native arrays and stream them in original order instead.
    (pricing, $old$v_requested_items jsonb := '[]'::jsonb;$old$, $new$v_requested_items jsonb[] := '{}';$new$),
    (pricing, $old$v_canonical_items jsonb := '[]'::jsonb;$old$, $new$v_canonical_items jsonb[] := '{}';$new$),
    (pricing, 'v_requested_items := v_requested_items || jsonb_build_array(',
      'v_requested_items := array_append(v_requested_items, '),
    (pricing, 'v_canonical_items := v_canonical_items || jsonb_build_array(',
      'v_canonical_items := array_append(v_canonical_items, '),
    (pricing, 'from jsonb_array_elements(v_requested_items) requested', 'from unnest(v_requested_items) requested'),
    (pricing, 'select value from jsonb_array_elements(v_canonical_items)', 'select unnest(v_canonical_items)'),
    (pricing, $old$  for v_item in
    select jsonb_build_object($old$,
      $new$  perform private.require_checkout_capacity(v_restaurant.id, p_request->>'channel', v_line_index, v_total_quantity);

  for v_item in
    select jsonb_build_object($new$),
    -- JS renders integer cents. Oversize totals must fail before an order
    -- number, payment attempt, reservation or recovery receipt can be issued.
    (pricing, 'v_total := v_subtotal - v_discount + v_surcharge + v_delivery_fee;',
      $new$v_total := v_subtotal - v_discount + v_surcharge + v_delivery_fee;
  if greatest(v_subtotal, v_discount, v_surcharge, v_delivery_fee, v_total) > 9007199254740991 then
    raise exception using errcode = '22023', message = 'ORDER_AMOUNT_EXCEEDED';
  end if;
  -- Payment uses a binary64 price in major units. Beyond 2^46 major units
  -- adjacent prices can be more than one cent apart. Also reject totals
  -- that would fail the existing paymentAmountCents round-trip tolerance.
  if p_request->>'checkoutMode' = 'online' and (
      v_total > 7036874417766400
      or abs(v_total::double precision / 100 * 100 - v_total::double precision) > 0.00001::double precision
    ) then
    raise exception using errcode = '22023', message = 'ORDER_AMOUNT_EXCEEDED';
  end if;$new$),
    ('private.calculate_product_bundle_pricing(uuid,uuid,integer,bigint)'::regprocedure,
      'p_quantity not between 1 and 100', 'p_quantity not between 1 and 900'),
    ('private.calculate_product_base_pricing(uuid,uuid,integer,bigint)'::regprocedure,
      'p_quantity not between 1 and 100', 'p_quantity not between 1 and 900'),

    -- A prior cart may contain 900 rows even after reverting to defaults.
    -- Retrieval stays possible; the current cap applies to saves and reviews.
    ('public.store_account(text,text,jsonb)'::regprocedure, 'pg_column_size(p_input) > 131072',
      $new$pg_column_size(p_input) > (case when p_action = 'saveHabit' then 1572864 else 131072 end)$new$),
    ('private.store_account_source(uuid,uuid,jsonb)'::regprocedure,
      'jsonb_array_length(cart_ids) > 25', 'jsonb_array_length(cart_ids) > 900'),
    (habit_items, 'jsonb_array_length(p_items) not between 1 and 25',
      'jsonb_array_length(p_items) not between 1 and 900'),
    (habit_items, 'sku is null or units > 100', 'sku is null or units > 900'),
    (habit_items, $old$snapshot jsonb := '[]'::jsonb;$old$, $new$snapshot jsonb[] := '{}';$new$),
    (habit_items, 'snapshot := snapshot || jsonb_build_array(prior);', 'snapshot := array_append(snapshot, prior);'),
    (habit_items, 'snapshot := snapshot || jsonb_build_array(jsonb_build_object(',
      $new$if line_total > 9007199254740991 then
      raise exception using errcode = '22023', message = 'ORDER_AMOUNT_EXCEEDED';
    end if;
    snapshot := array_append(snapshot, jsonb_build_object($new$),
    (habit_items, 'return snapshot;', 'return to_jsonb(snapshot);'),
    ('private.write_store_habit(uuid,uuid,jsonb,boolean)'::regprocedure,
      $old$    if current_habit.id is null then$old$,
      $new$    perform private.require_store_draft_capacity(p_tenant, lines);
    if current_habit.id is null then$new$),

    -- A saved replenishment template is still limited to 100 configurations.
    -- It can contain more units than the active order cap across those rows.
    ('private.store_list_snapshot(uuid,jsonb,jsonb)'::regprocedure,
      $old$item->>'quantity' !~ '^([1-9][0-9]?|100)$'$old$,
      $new$item->>'quantity' !~ '^([1-9][0-9]?|[1-8][0-9]{2}|900)$'$new$),
    (review, 'jsonb_array_length(lines) not between 1 and 25',
      'jsonb_array_length(lines) not between 1 and 900'),
    (review, $old$  -- validator checks product publication, options and the 100-unit cart cap.$old$,
      $new$  -- validator checks product publication and options before the live cart cap.$new$),
    (review, $old$  priced := private.store_habit_items(p_tenant, lines, '[]'::jsonb);$old$,
      $new$  priced := private.store_habit_items(p_tenant, lines, '[]'::jsonb);
  perform private.require_store_draft_capacity(p_tenant, priced);$new$),
    (replenishment, 'pg_column_size(p_input) > 196608', 'pg_column_size(p_input) > 1572864'),
    (replenishment, 'jsonb_array_length(cart_ids) > 25', 'jsonb_array_length(cart_ids) > 900')
    ) as edits(signature, original, replacement)
    group by signature
  loop
    definition := replace(pg_get_functiondef(routine.signature), E'\r\n', E'\n');
    foreach edit slice 1 in array routine.patches loop
      if cardinality(string_to_array(definition, edit[1])) <> 2 then
        raise exception 'Unexpected definition for % while applying store capacity: %', routine.signature, edit[1];
      end if;
      definition := replace(definition, edit[1], edit[2]);
    end loop;
    execute definition;
  end loop;
end $migration$;

-- Acquire the short, exclusive locks last. New rows are checked immediately;
-- the separate validation migration scans old rows without blocking writes.
-- These absolute bounds must continue to admit old receipts and saved habits
-- after an administrator lowers the live limit. No historical rows are changed.
alter table public.order_items
  drop constraint order_items_quantity_check,
  add constraint order_items_quantity_check check (quantity between 1 and 900) not valid;
alter table private.store_customer_habits
  drop constraint store_customer_habits_items_check,
  add constraint store_customer_habits_items_check
    check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 900) not valid;
