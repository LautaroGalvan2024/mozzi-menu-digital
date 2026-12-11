begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.prep_id(n integer) returns uuid language sql immutable as $$
  select ('40400000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
grant execute on function pg_temp.prep_id(integer) to authenticated;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
select pg_temp.prep_id(n), 'preparation-' || n || '@example.test', now(), '{}'
from generate_series(1, 4) n;
insert into public.restaurants (id, name, trade_name, slug, status, whatsapp_phone_e164, order_prefix, store_enabled)
select pg_temp.prep_id(n), 'Comercio de prueba', 'Comercio de prueba', 'preparation-' || n,
  'active', '+5491111111111', 'PRE', true
from generate_series(10, 11) n;
insert into public.restaurant_members (restaurant_id, user_id, role, status) values
  (pg_temp.prep_id(10), pg_temp.prep_id(1), 'restaurant_admin', 'active'),
  (pg_temp.prep_id(10), pg_temp.prep_id(2), 'order_manager', 'active'),
  (pg_temp.prep_id(11), pg_temp.prep_id(3), 'restaurant_admin', 'active'),
  (pg_temp.prep_id(10), pg_temp.prep_id(4), 'order_manager', 'suspended');
insert into public.payment_methods (id, restaurant_id, code, name)
select pg_temp.prep_id(n + 10), pg_temp.prep_id(n), 'cash', 'Efectivo'
from generate_series(10, 11) n;

insert into public.categories (id, restaurant_id, name, slug)
select pg_temp.prep_id(n + 20), pg_temp.prep_id(n), 'Categoría de prueba', 'preparation'
from generate_series(10, 11) n;
insert into public.products (id, restaurant_id, category_id, code, name, base_price_cents)
select pg_temp.prep_id(n + 30), pg_temp.prep_id(n), pg_temp.prep_id(n + 20), 'PREP', 'Producto de prueba', 100
from generate_series(10, 11) n;

insert into public.orders (
  id, restaurant_id, display_number, idempotency_key, status, channel, customer_name, customer_phone,
  fulfillment_type, payment_method_id, payment_method_name_snapshot, payment_adjustment_type_snapshot,
  payment_adjustment_scope_snapshot, payment_adjustment_bps_snapshot, payment_adjustment_fixed_cents_snapshot,
  subtotal_cents, total_cents, currency_code, accepted_by, accepted_at
)
select pg_temp.prep_id(n), pg_temp.prep_id(tenant), 'TEST-' || n, extensions.gen_random_uuid(),
  order_state::public.order_status, channel, 'Cliente ficticio', '+5491111111111', 'pickup',
  pg_temp.prep_id(tenant + 10), 'Efectivo', 'none', 'subtotal', 0, 0, 100, 100, 'ARS',
  case when order_state = 'accepted' then pg_temp.prep_id(case tenant when 10 then 1 else 3 end) end,
  case when order_state = 'accepted' then now() end
from (values
  (101, 10, 'accepted', 'store'), (102, 10, 'accepted', 'store'), (103, 10, 'accepted', 'menu'),
  (104, 10, 'completed', 'store'), (105, 10, 'generated', 'store'), (106, 11, 'accepted', 'store')
) as orders(n, tenant, order_state, channel);

insert into public.order_items (
  id, restaurant_id, order_id, product_id, product_code_snapshot, product_name_snapshot, quantity, unit_price_cents,
  line_total_cents, base_subtotal_cents, pricing_mode_snapshot, pricing_breakdown_snapshot
)
select pg_temp.prep_id(n), pg_temp.prep_id(tenant), pg_temp.prep_id(order_no), pg_temp.prep_id(tenant + 30), 'PREP',
  'Producto de prueba', 1, 100, 100, 100, 'unit', '{}'
from (values (201, 10, 101), (202, 10, 101), (203, 10, 102), (204, 10, 103),
  (205, 10, 104), (206, 11, 106)) as items(n,tenant,order_no);

create temporary table prep_orders_before as
select id, to_jsonb(o) as snapshot from public.orders o where id = pg_temp.prep_id(101);
create temporary table prep_items_before as
select id, to_jsonb(i) as snapshot from public.order_items i where order_id = pg_temp.prep_id(101);

select is(has_schema_privilege('authenticated', 'private', 'usage'), false, 'private schema remains hidden');
select is(has_table_privilege('authenticated', 'private.shared_order_preparation_flags', 'insert'), false, 'staff cannot enable flag');
select is(has_table_privilege('authenticated', 'private.shared_order_preparation_items', 'select'), false, 'staff cannot read state directly');
select is(has_table_privilege('authenticated', 'private.shared_order_preparation_items', 'update'), false, 'staff cannot change state directly');
select is(has_function_privilege('anon', 'private.read_shared_order_preparation(uuid,uuid)', 'execute'), false, 'anon cannot execute private read');
select is(has_function_privilege('service_role', 'public.set_shared_order_preparation_item(uuid,uuid,uuid,text,integer)', 'execute'),
  false, 'the staff write RPC is unavailable to service_role');

insert into private.shared_order_preparation_flags (restaurant_id) values (pg_temp.prep_id(11));
select is((select enabled from private.shared_order_preparation_flags where restaurant_id = pg_temp.prep_id(11)),
  false, 'an inserted flag defaults to disabled');

select set_config('request.jwt.claim.sub', pg_temp.prep_id(1)::text, true);
set local role authenticated;
select is(public.get_shared_order_preparation(pg_temp.prep_id(10), pg_temp.prep_id(101)),
  '{"enabled":false,"items":[]}'::jsonb, 'missing flag leaves the old detail flow enabled');
select is(public.get_shared_order_preparation_queue(pg_temp.prep_id(10), array[pg_temp.prep_id(101)]),
  '{"enabled":false,"orders":[]}'::jsonb, 'missing flag excludes preparation data from the queue');
select throws_ok($$select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(201), 'prepared', 0)$$,
  '42501', 'SHARED_PREPARATION_DISABLED', 'missing flag blocks writes');
select throws_ok($$select public.get_shared_order_preparation(pg_temp.prep_id(11), pg_temp.prep_id(106))$$,
  '42501', 'SHARED_PREPARATION_FORBIDDEN', 'foreign tenant is forbidden');
select throws_ok($$select public.get_shared_order_preparation_queue(pg_temp.prep_id(11), array[pg_temp.prep_id(106)])$$,
  '42501', 'SHARED_PREPARATION_FORBIDDEN', 'foreign tenant queue is forbidden');

reset role;
insert into private.shared_order_preparation_flags (restaurant_id, enabled) values (pg_temp.prep_id(10), true);
set local role authenticated;
select is(public.get_shared_order_preparation(pg_temp.prep_id(10), pg_temp.prep_id(101)),
  jsonb_build_object('enabled', true, 'items', jsonb_build_array(
    jsonb_build_object('orderItemId', pg_temp.prep_id(201), 'state', 'pending', 'revision', 0, 'updatedBy', null, 'updatedAt', null),
    jsonb_build_object('orderItemId', pg_temp.prep_id(202), 'state', 'pending', 'revision', 0, 'updatedBy', null, 'updatedAt', null)
  )), 'eligible detail contains each canonical line as pending revision zero');
select is(public.get_shared_order_preparation(pg_temp.prep_id(10), pg_temp.prep_id(103)),
  '{"enabled":false,"items":[]}'::jsonb, 'menu orders remain outside shared preparation');
select is(public.get_shared_order_preparation(pg_temp.prep_id(10), pg_temp.prep_id(104)),
  '{"enabled":false,"items":[]}'::jsonb, 'completed orders remain outside shared preparation');
select is(public.get_shared_order_preparation(pg_temp.prep_id(10), pg_temp.prep_id(105)),
  '{"enabled":false,"items":[]}'::jsonb, 'generated orders remain outside shared preparation');
select is(public.get_shared_order_preparation(pg_temp.prep_id(10), pg_temp.prep_id(106)),
  '{"enabled":false,"items":[]}'::jsonb, 'a wrong order under an authorized tenant exposes nothing');

select throws_ok($$select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(103), pg_temp.prep_id(204), 'prepared', 0)$$,
  '22023', 'SHARED_PREPARATION_ORDER_UNAVAILABLE', 'menu order writes are rejected');
select throws_ok($$select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(104), pg_temp.prep_id(205), 'prepared', 0)$$,
  '22023', 'SHARED_PREPARATION_ORDER_UNAVAILABLE', 'completed order writes are rejected');
select throws_ok($$select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(203), 'prepared', 0)$$,
  '22023', 'SHARED_PREPARATION_ITEM_NOT_FOUND', 'a same-tenant item from another order cannot be changed');
select throws_ok($$select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(206), 'prepared', 0)$$,
  '22023', 'SHARED_PREPARATION_ITEM_NOT_FOUND', 'a foreign item cannot be changed');
select throws_ok($$select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(201), 'completed', 0)$$,
  '22023', 'SHARED_PREPARATION_INVALID', 'non-preparation states cannot be set');
select throws_ok($$select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(201), 'prepared', -1)$$,
  '22023', 'SHARED_PREPARATION_INVALID', 'negative revisions are rejected');
select throws_ok($$select public.get_shared_order_preparation_queue(pg_temp.prep_id(10), array_fill(pg_temp.prep_id(101), array[101]))$$,
  '22023', 'SHARED_PREPARATION_QUEUE_INVALID', 'queue request size is bounded');

with premature as (
  select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(201), 'prepared', 1) as r
)
select is(r, jsonb_build_object('outcome', 'conflict', 'item',
  jsonb_build_object('orderItemId', pg_temp.prep_id(201), 'state', 'pending', 'revision', 0, 'updatedAt', null, 'updatedBy', null)
), 'future expected revision conflicts with the untouched line') from premature;

with first_edit as (
  select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(201), 'shortage', 0) as r
)
select ok(r->>'outcome' = 'saved' and r#>>'{item,state}' = 'shortage' and r#>>'{item,revision}' = '1'
  and r#>>'{item,updatedBy}' = pg_temp.prep_id(1)::text and (r#>>'{item,updatedAt}')::timestamptz >= now(),
  'authorized editor records current shortage, revision, actor, and time') from first_edit;

select set_config('request.jwt.claim.sub', pg_temp.prep_id(2)::text, true);
select is(public.get_shared_order_preparation(pg_temp.prep_id(10), pg_temp.prep_id(101))#>>'{items,0,state}',
  'shortage', 'another staff member sees the current state');
with second_edit as (
  select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(202), 'prepared', 0) as r
)
select ok(r->>'outcome' = 'saved' and r#>>'{item,revision}' = '1', 'a different line keeps its own revision') from second_edit;
with conflict as (
  select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(201), 'prepared', 0) as r
)
select ok(r->>'outcome' = 'conflict' and r#>>'{item,state}' = 'shortage' and r#>>'{item,revision}' = '1'
  and r#>>'{item,updatedBy}' = pg_temp.prep_id(1)::text, 'a stale edit cannot overwrite the other operator') from conflict;

with visible_queue as (
  select public.get_shared_order_preparation_queue(pg_temp.prep_id(10), array[
    pg_temp.prep_id(101), pg_temp.prep_id(101), pg_temp.prep_id(102), pg_temp.prep_id(103), pg_temp.prep_id(104),
    pg_temp.prep_id(105), pg_temp.prep_id(106)
  ]) as r
)
select is(r, jsonb_build_object('enabled', true, 'orders', jsonb_build_array(
  jsonb_build_object('orderId', pg_temp.prep_id(101), 'total', 2, 'prepared', 1, 'shortages', 1),
  jsonb_build_object('orderId', pg_temp.prep_id(102), 'total', 1, 'prepared', 0, 'shortages', 0)
)), 'queue returns exactly the eligible orders and current line counts') from visible_queue;

with resolved as (
  select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(201), 'prepared', 1) as r
)
select ok(r->>'outcome' = 'saved' and r#>>'{item,state}' = 'prepared' and r#>>'{item,revision}' = '2'
  and r#>>'{item,updatedBy}' = pg_temp.prep_id(2)::text, 'current revision can resolve a shortage and record the new editor') from resolved;
select is(public.get_shared_order_preparation_queue(pg_temp.prep_id(10), array[pg_temp.prep_id(101)])#>>'{orders,0,shortages}',
  '0', 'resolved shortages disappear from current counts');
with reset_line as (
  select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(201), 'pending', 2) as r
)
select ok(r->>'outcome' = 'saved' and r#>>'{item,state}' = 'pending' and r#>>'{item,revision}' = '3',
  'clearing a mark preserves the CAS sequence') from reset_line;

select set_config('request.jwt.claim.sub', pg_temp.prep_id(4)::text, true);
select throws_ok($$select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(201), 'shortage', 3)$$,
  '42501', 'SHARED_PREPARATION_FORBIDDEN', 'suspended staff cannot change preparation state');
select set_config('request.jwt.claim.sub', pg_temp.prep_id(3)::text, true);
select is(public.get_shared_order_preparation(pg_temp.prep_id(11), pg_temp.prep_id(106)),
  '{"enabled":false,"items":[]}'::jsonb, 'explicitly disabled tenant reads fall back cleanly');

reset role;
update private.shared_order_preparation_flags set enabled = false where restaurant_id = pg_temp.prep_id(10);
select set_config('request.jwt.claim.sub', pg_temp.prep_id(1)::text, true);
set local role authenticated;
select is(public.get_shared_order_preparation(pg_temp.prep_id(10), pg_temp.prep_id(101)),
  '{"enabled":false,"items":[]}'::jsonb, 'turning off the flag hides previously saved preparation');
select throws_ok($$select public.set_shared_order_preparation_item(pg_temp.prep_id(10), pg_temp.prep_id(101), pg_temp.prep_id(201), 'shortage', 3)$$,
  '42501', 'SHARED_PREPARATION_DISABLED', 'turning off the flag blocks later edits');

reset role;
select is((select revision from private.shared_order_preparation_items where order_item_id = pg_temp.prep_id(201)),
  3, 'disabled state preserves the saved revision');
select is((select count(*) from private.shared_order_preparation_items where restaurant_id = pg_temp.prep_id(10) and state = 'shortage'),
  0::bigint, 'no resolved or cleared mark survives as a current shortage');
select is((select to_jsonb(o) from public.orders o where id = pg_temp.prep_id(101)),
  (select snapshot from prep_orders_before), 'preparation never writes the order or its monetary snapshot');
select is(
  (select jsonb_agg(to_jsonb(i) order by i.id) from public.order_items i where order_id = pg_temp.prep_id(101)),
  (select jsonb_agg(snapshot order by id) from prep_items_before),
  'preparation never rewrites canonical order items'
);

select * from finish();
rollback;
