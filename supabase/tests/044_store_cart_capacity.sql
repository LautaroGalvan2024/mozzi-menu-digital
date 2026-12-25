begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select is((select count(*) from pg_constraint where convalidated and (
  (conrelid='public.order_items'::regclass and conname='order_items_quantity_check') or
  (conrelid='private.store_customer_habits'::regclass and conname='store_customer_habits_items_check') or
  (conrelid='private.commerce_workflow_flags'::regclass and conname='commerce_workflow_flags_store_max_units_check')
)),3::bigint,'follow-up migration has validated all capacity checks');

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
  select ('44000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.line(sku integer, units integer default 1)
returns jsonb language sql immutable as $$
  select jsonb_build_object('productId', pg_temp.uid(sku), 'quantity', units, 'optionIds', '[]'::jsonb)
$$;
create function pg_temp.basket(n integer, units integer default 1)
returns jsonb language sql immutable as $$
  select jsonb_agg(pg_temp.line(100+i, units) order by i) from generate_series(1, n) i
$$;
create function pg_temp.request(intent integer, items jsonb, channel text default 'store')
returns jsonb language sql as $$
  select jsonb_build_object('restaurantSlug', 'store-10', 'channel', channel,
    'idempotencyKey', pg_temp.uid(intent), 'customer', '{"name":"Fixture","phone":"+5491111111111"}'::jsonb,
    'paymentMethodId',pg_temp.uid(20),'fulfillment','{"type":"pickup"}'::jsonb, 'items', items,
    'recoveryTokenHash',repeat('e',64),'recoveryExpiresAt',clock_timestamp() + interval '30 minutes')
$$;
create function pg_temp.checkout(intent integer, items jsonb, channel text default 'store', buyer boolean default false)
returns jsonb language sql as $$
  select public.create_order_transaction(pg_temp.request(intent, items, channel)
    || case when buyer then jsonb_build_object('customerSessionHash',repeat('a',64)) else '{}'::jsonb end,
    repeat('1',64), repeat('2',64), repeat('3',64))
$$;
create function pg_temp.account(action text, payload jsonb default '{}')
returns jsonb language sql as $$
  select public.store_account(action, 'store-10', payload || jsonb_build_object('sessionHash',repeat('a',64)))
$$;
create function pg_temp.review(items jsonb, cents bigint)
returns boolean language sql as $$
  select (public.store_replenishment('getList', 'store-10', jsonb_build_object(
    'sessionHash',repeat('a',64), 'cartProductIds',array(select pg_temp.uid(100+n) from generate_series(1,900) n),
    'review',jsonb_build_object('version',1,'subtotalCents',cents,'lines',(
      select jsonb_agg(x || jsonb_build_object('fromList',idx = 1))
      from jsonb_array_elements(items) with ordinality as rows(x,idx)
    ))))->>'reviewValid')::boolean
$$;
grant execute on function pg_temp.uid(integer), pg_temp.line(integer,integer),
  pg_temp.basket(integer,integer), pg_temp.request(integer,jsonb,text),
  pg_temp.checkout(integer,jsonb,text,boolean), pg_temp.account(text,jsonb), pg_temp.review(jsonb,bigint)
  to authenticated, service_role;

insert into auth.users (id,email,email_confirmed_at,raw_user_meta_data)
  select pg_temp.uid(n), 'capacity-'||n||'@example.test', now(), '{}' from generate_series(1,4) n;
insert into public.restaurants (id,name,trade_name,slug,status,whatsapp_phone_e164,order_prefix,store_enabled,public_menu_enabled)
  select pg_temp.uid(n), 'Store','Store','store-'||n,'active','+5491111111111','STO',true,true from generate_series(10,11) n;
insert into public.business_hours (restaurant_id,day_of_week,slot_index,opens_at,closes_at)
  select pg_temp.uid(10),n,0,'00:00'::time,'24:00'::time from generate_series(0,6) n;
insert into public.restaurant_members (restaurant_id,user_id,role,status) values
  (pg_temp.uid(10),pg_temp.uid(1),'restaurant_admin','active'),
  (pg_temp.uid(10),pg_temp.uid(2),'order_manager','active'),
  (pg_temp.uid(11),pg_temp.uid(3),'restaurant_admin','active'),
  (pg_temp.uid(10),pg_temp.uid(4),'restaurant_admin','suspended');
insert into public.categories (id,restaurant_id,name,slug) values (pg_temp.uid(30),pg_temp.uid(10),'Category','category');
insert into public.payment_methods (id,restaurant_id,code,name) values (pg_temp.uid(20),pg_temp.uid(10),'cash','Cash');
insert into public.products (id,restaurant_id,category_id,code,name,base_price_cents)
  select pg_temp.uid(n), pg_temp.uid(10), pg_temp.uid(30), 'SKU-'||n, 'Article '||n,1000 from generate_series(101,1003) n;
update public.products set quantity_threshold_minimum=6, quantity_threshold_unit_price_cents=750 where id=pg_temp.uid(1001);
insert into public.product_quantity_prices (restaurant_id,product_id,quantity,total_price_cents)
  values (pg_temp.uid(10),pg_temp.uid(1002),3,2500);
insert into public.inventory_balances (restaurant_id,product_id,on_hand)
  values (pg_temp.uid(10),pg_temp.uid(101),900);
update public.restaurants set inventory_mode='enforced',inventory_activated_at=now(),inventory_business_policy='{}'
  where id=pg_temp.uid(10);
create temporary table initial_revision as
  select revision from private.catalog_revisions where restaurant_id = pg_temp.uid(10);

select ok((select relrowsecurity from pg_class where oid='private.commerce_workflow_flags'::regclass),'settings have RLS');
select ok(not has_table_privilege(role_name,'private.commerce_workflow_flags','SELECT, INSERT, UPDATE, DELETE'),
  role_name || ' cannot bypass the settings RPC') from unnest(array['anon','authenticated','service_role']) role_name;
select is(public.get_store_cart_limit('store-10'),null::integer,'no opt-in on migration or new stores');
select is(public.get_public_catalog_meta('store-10','store')#>'{restaurant,maxOrderUnits}','null'::jsonb,
  'store advertises default capacity');
select lives_ok($$select pg_temp.checkout(2001,pg_temp.basket(100))$$,'store accepts 100 lines without configuration');
select throws_ok($$select pg_temp.checkout(2002,pg_temp.basket(101))$$,
  '22023','ORDER_CAPACITY_EXCEEDED','101 units rejected by default');
select throws_ok($$select pg_temp.checkout(2002,jsonb_build_array(pg_temp.line(101,101)))$$,
  '22023','ORDER_CAPACITY_EXCEEDED','single-line orders also respect the default');
select lives_ok($$select pg_temp.checkout(2003,pg_temp.basket(25,4),'menu')$$,'menu accepts the old 25 / 100 boundary');

set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.uid(2)::text,true);
select throws_ok($$select public.set_store_cart_limit('store-10',900)$$,
  '42501','STORE_ACCOUNT_FORBIDDEN','order managers cannot change capacity');
select set_config('request.jwt.claim.sub',pg_temp.uid(4)::text,true);
select throws_ok($$select public.set_store_cart_limit('store-10',900)$$,
  '42501','STORE_ACCOUNT_FORBIDDEN','suspended administrators cannot change capacity');
select set_config('request.jwt.claim.sub',pg_temp.uid(1)::text,true);
select throws_ok($$select public.set_store_cart_limit('store-11',900)$$,
  '42501','STORE_ACCOUNT_FORBIDDEN','cannot configure another store');
select throws_ok($$select public.set_store_cart_limit('store-10',901)$$,
  '22023','STORE_CART_LIMIT_INVALID','901 rejected as a setting');
select throws_ok($$select public.set_store_cart_limit('store-10',0)$$,
  '22023','STORE_CART_LIMIT_INVALID','zero cannot silently reset the setting');
select is(public.set_store_cart_limit('store-10',300),300,'store administrator can enable 300 units');
select is(public.set_store_cart_limit('store-10',300),300,'same setting is idempotent');
reset role;
select is((select revision from private.catalog_revisions where restaurant_id=pg_temp.uid(10)),
  (select revision+1 from initial_revision),'one revision for the effective change');
select is((select count(*) from public.audit_logs where entity_type='store_cart_settings' and actor_user_id=pg_temp.uid(1)
  and restaurant_id=pg_temp.uid(10) and metadata='{"previousMaxOrderUnits":null,"maxOrderUnits":300}'),1::bigint,
  'one tenant-scoped audit with previous and new limit');
select is(public.get_store_cart_limit('store-11'),null::integer,'another store stays on default');
select is(public.get_store_account_enabled('store-10'),false,'cart capacity never turns on accounts');
set local role anon;
select is(public.get_store_cart_limit('store-10'),300,'public store exposes only the capacity');
select is(public.get_public_catalog_meta('store-10','store')#>'{restaurant,maxOrderUnits}','300'::jsonb,
  'catalog carries the same capacity without a separate read');
select ok(not ((public.get_public_catalog_meta('store-10','menu')->'restaurant') ? 'maxOrderUnits'),
  'menu never advertises the store customization');
reset role;
select throws_ok($$select pg_temp.checkout(2004,pg_temp.basket(26),'menu')$$,
  '22023','ORDER_CAPACITY_EXCEEDED','26 lines are still blocked in menu');
select throws_ok($$select pg_temp.checkout(2004,jsonb_build_array(pg_temp.line(101,101)),'menu')$$,
  '22023','ORDER_CAPACITY_EXCEEDED','101 units are still blocked in menu');
select is(pg_temp.checkout(2004,pg_temp.basket(300))#>>'{order,totalCents}','300000',
  '300 distinct products are accepted as one checkout');
select throws_ok($$select pg_temp.checkout(2005,pg_temp.basket(301))$$,
  '22023','ORDER_CAPACITY_EXCEEDED','server rejects stale capacity independent of browser guards');

update public.restaurants set store_enabled=false where id=pg_temp.uid(10);
select set_config('request.jwt.claim.sub','',true);
set local role anon;
select is(public.get_store_cart_limit('store-10'),null::integer,'hidden store does not disclose settings');
reset role;
select set_config('request.jwt.claim.sub',pg_temp.uid(1)::text,true);
select is(public.get_store_cart_limit('store-10'),300,'local admin can read its unpublished configuration');
update public.restaurants set store_enabled=true where id=pg_temp.uid(10);
select is(public.set_store_cart_limit('store-10',900),900,'upper bound can be configured');
select is(public.set_store_account_enabled('store-10',true),true,'enable account independently');
select is(public.set_store_replenishment_enabled('store-10',true),true,'enable list independently');
update private.commerce_workflow_flags set store_repeat=true where restaurant_id=pg_temp.uid(10);
insert into private.store_customers (id, restaurant_id, email, first_name, last_name)
  values (pg_temp.uid(40),pg_temp.uid(10),'buyer@example.test','Synthetic','Buyer');
insert into private.store_customer_sessions (token_hash,restaurant_id,customer_id,expires_at)
  values (repeat('a',64),pg_temp.uid(10),pg_temp.uid(40),now()+interval '1 day');

set local role service_role;
create temporary table large_order as select pg_temp.checkout(2005,pg_temp.basket(900),'store',true) as doc;
select is(jsonb_array_length((select doc->'items' from large_order)),900,'900 distinct lines reach the full receipt');
select is((select doc#>>'{order,totalCents}' from large_order),'900000','all units included in the total');
select is(jsonb_array_length(pg_temp.account('history')#>'{orders,0,items}'),900,'900 rows available in customer history');
select is(jsonb_array_length(public.recover_order_confirmation((select (doc#>>'{order,actionId}')::uuid from large_order),
  repeat('e',64))->'items'),900,'recovery returns the complete order');
select is(public.get_store_repeat_order((select (doc#>>'{order,actionId}')::uuid from large_order),
  repeat('e',64),'store-10')->>'maxOrderUnits','900','receipt pilot sees current capacity');
select is(pg_temp.checkout(2006,jsonb_build_array(pg_temp.line(1001,900)))#>>'{order,totalCents}',
  '675000','900 units in one line apply the threshold unit price');
select is(pg_temp.checkout(2007,jsonb_build_array(pg_temp.line(1002,900)))#>>'{order,totalCents}',
  '750000','300 complete three-unit offers are priced correctly');
select throws_ok($$select pg_temp.checkout(2008,pg_temp.basket(901))$$,
  '22023','ITEMS_INVALID','901 lines rejected at the absolute ceiling');
select throws_ok($$select pg_temp.checkout(2008,jsonb_build_array(pg_temp.line(101,900),pg_temp.line(102)))$$,
  '22023','ORDER_CAPACITY_EXCEEDED','901 aggregate units rejected');
select throws_ok($$select pg_temp.checkout(2008,jsonb_build_array(pg_temp.line(101,901)))$$,
  '22023','ITEM_LIMIT_INVALID','901 units of one item rejected');
select throws_ok($$select pg_temp.checkout(2008,jsonb_build_array(pg_temp.line(101)-'quantity',pg_temp.line(102,900)))$$,
  '22023','ITEM_LIMIT_INVALID','missing quantity cannot nullify the running total');
select is(pg_temp.account('saveHabit',jsonb_build_object('name','Bulk','createKey',pg_temp.uid(41),'items',pg_temp.basket(900))),
  '{"ok":true}'::jsonb,'can save a 900-line habit');
select is(jsonb_array_length(pg_temp.account('source',jsonb_build_object(
  'habitId',pg_temp.account('history')#>>'{habits,0,id}',
  'cartProductIds',array(select pg_temp.uid(n) from generate_series(101,1000) n)))->'items'),900,
  'full habit and full current cart can be reviewed together');
select is(public.store_replenishment('saveList','store-10',jsonb_build_object('sessionHash',repeat('a',64),
  'version',0,'requestId',pg_temp.uid(42),'items',jsonb_build_array(pg_temp.line(101,900),pg_temp.line(102,900))))
  ->>'maxOrderUnits','900','two 900-unit template rows may be saved without placing an order');
select is(pg_temp.review(pg_temp.basket(900),900000),true,'reprice 900 rows including manually added products');
select is(pg_temp.review(jsonb_build_array(pg_temp.line(101,900)),900000),true,'review allows a single 900-unit row');
select is(pg_temp.review(jsonb_build_array(pg_temp.line(101,900),pg_temp.line(102,1)),901000),false,
  'review rejects a 901-unit aggregate');
reset role;

-- Exercise both SQL byte guards using the maximum number of options and
-- four-byte Unicode notes. The foreign options must reach catalog validation.
create function pg_temp.dense(review boolean)
returns jsonb language sql immutable as $$
  select jsonb_agg(jsonb_build_object('productId',pg_temp.uid(i),'quantity',1,
    'optionIds',array(select pg_temp.uid(n) from generate_series(1101,1130) n))
    || case when review then jsonb_build_object('fromList',i=101)
       else jsonb_build_object('notes',repeat(chr(128722),500)) end)
  from generate_series(101,1000) i
$$;
select ok(pg_column_size(pg_temp.request(2008,pg_temp.dense(false))) between 2600000 and 4194304,
  '900 full lines with 30 options and 500 Unicode characters fit the SQL request budget');
select throws_ok($$select pg_temp.checkout(2008,pg_temp.dense(false))$$,
  '22023','OPTION_NOT_VALID_FOR_PRODUCT','both checkout size guards allow a full request to reach validation');
select is(pg_temp.review(pg_temp.dense(true),900000),false,
  'full review including 900 cart IDs fits the payload guard, invalid options still fail');
select throws_ok($$select public.create_order_transaction(
  pg_temp.request(2008,pg_temp.basket(1)) || jsonb_build_object('padding',repeat('a',4194304)),
  repeat('1',64),repeat('2',64),repeat('3',64))$$,'22023','ORDER_PAYLOAD_INVALID','oversize request rejected');
select throws_ok($$select public.create_order_transaction(
  pg_temp.request(2008,pg_temp.basket(1),'menu') || jsonb_build_object('padding',repeat('a',131072)),
  repeat('1',64),repeat('2',64),repeat('3',64))$$,'22023','ORDER_PAYLOAD_INVALID','menu byte ceiling preserved');

insert into public.product_option_groups (id,restaurant_id,product_id,name,max_select)
  values (pg_temp.uid(1100),pg_temp.uid(10),pg_temp.uid(1003),'Extras',11);
insert into public.product_options (id,restaurant_id,option_group_id,name,price_delta_cents)
  select pg_temp.uid(n),pg_temp.uid(10),pg_temp.uid(1100),'Extra '||n,1000000000000 from generate_series(1101,1111) n;
create temporary table expensive as select jsonb_build_array(pg_temp.line(1003,900)
  || jsonb_build_object('optionIds',array(select pg_temp.uid(n) from generate_series(1101,1111) n))) as items;
select throws_ok($$select pg_temp.checkout(2008,(select items from expensive))$$,
  '22023','ORDER_AMOUNT_EXCEEDED','unrepresentable integer cents rejected before checkout persistence');
select throws_ok($$select pg_temp.account('saveHabit',jsonb_build_object('name','Expensive','createKey',pg_temp.uid(47),
  'items',(select items from expensive)))$$,
  '22023','ORDER_AMOUNT_EXCEEDED','unsafe line amounts cannot poison history');
select throws_ok($$select pg_temp.account('saveHabit',jsonb_build_object('name','Two lines','createKey',pg_temp.uid(48),
  'items',(select jsonb_build_array(
    items->0 || '{"quantity":450}'::jsonb, (items->0 || '{"quantity":450}'::jsonb) #- '{optionIds,0}'
  ) from expensive)))$$,
  '22023','ORDER_AMOUNT_EXCEEDED','two valid lines cannot create an unsafe aggregate');
select is((select count(*) from public.orders where idempotency_key=pg_temp.uid(2008)),0::bigint,
  'invalid requests never committed a partial order');

-- Synthetic payment attempt without a network connection. Check both tracked
-- and untracked rows, reservation, replay and cap changes while still held.
select lives_ok($$select public.save_payment_account(pg_temp.uid(10),'synthetic-merchant',
  'encrypted-synthetic',now()+interval '1 day',false)$$,'payment fixture ready');
update public.restaurants set store_checkout_online_enabled=true where id=pg_temp.uid(10);
create function pg_temp.online(intent integer, items jsonb) returns jsonb language sql as $$
  select public.begin_online_checkout(pg_temp.request(intent,items)
    || '{"paymentMethodId":"00000000-0000-4000-8000-000000000000"}'::jsonb,
    repeat('a',64),repeat('b',64),repeat('c',64),repeat('d',64),false,
    (public.get_payment_account(pg_temp.uid(10))->>'accountId')::uuid)
$$;
select is(public.store_replenishment('getList','store-10',jsonb_build_object('sessionHash',repeat('a',64)))
  ->'stockCaps',jsonb_build_array(jsonb_build_object('productId',pg_temp.uid(101),'quantity',900)),
  '900 tracked units exposed, no artificial cap on untracked lines');
create function pg_temp.online(intent integer, sku integer, units integer) returns jsonb language sql as $$
  select pg_temp.online(intent,jsonb_build_array(pg_temp.line(sku,units)))
$$;

-- 8,100,000,000,000,001 cents fit in a JS safe integer. Dividing by 100
-- to send a major-unit amount, however, would charge one extra cent.
update public.products set base_price_cents=1000000000000 where id=pg_temp.uid(1003);
insert into public.product_options (id,restaurant_id,option_group_id,name,price_delta_cents)
  values (pg_temp.uid(1112),pg_temp.uid(10),pg_temp.uid(1100),'One cent',1);
create temporary table lossy as select jsonb_build_array(
  pg_temp.line(1003,899) || jsonb_build_object('optionIds',extras),
  pg_temp.line(1003) || jsonb_build_object('optionIds',extras || array[pg_temp.uid(1112)])
) as items from (select array(select pg_temp.uid(n) from generate_series(1101,1108) n) as extras) a;
select is(pg_temp.checkout(2021,(select items from lossy))#>>'{order,totalCents}','8100000000000001',
  'integer cents preserved in WhatsApp checkout');
insert into public.inventory_balances(restaurant_id,product_id,on_hand)
  values (pg_temp.uid(10),pg_temp.uid(1003),900);
select throws_ok($$select pg_temp.online(2022,(select items from lossy))$$,
  '22023','ORDER_AMOUNT_EXCEEDED','cannot issue a lossy provider charge');
update public.products set base_price_cents=154425790418 where id=pg_temp.uid(104);
select throws_ok($$select pg_temp.online(2023,104,89)$$,
  '22023','ORDER_AMOUNT_EXCEEDED','reject an amount outside reconciliation tolerance before reserving');
select is((select count(*) from public.orders where idempotency_key in (pg_temp.uid(2022),pg_temp.uid(2023))),0::bigint,
  'no order for a lossy amount');
select is((select reserved from public.inventory_balances where product_id=pg_temp.uid(1003)),0::bigint,
  'no stock reservation for a lossy provider charge');

create temporary table held as select pg_temp.online(2010,101,900) as doc;
select is((select reserved from public.inventory_balances where product_id=pg_temp.uid(101)),900::bigint,
  '900-unit payment holds stock atomically');
select is(pg_temp.review(jsonb_build_array(pg_temp.line(101)),1000),false,
  'reservation makes the tracked SKU unavailable at review');
select throws_ok($$select pg_temp.online(2011,101,1)$$,'22023','INSUFFICIENT_STOCK','no second hold on the same units');
select is(pg_temp.review(jsonb_build_array(pg_temp.line(101),pg_temp.line(102,899)),900000),false,
  'reserved items cannot be hidden by untracked stock');
select is(public.set_store_cart_limit('store-10',1),1,'lower limit allowed');
select is(pg_temp.online(2010,101,900)->>'attemptId',(select doc->>'attemptId' from held),
  'payment retry recovers original attempt despite a new limit');
select throws_ok($$select pg_temp.online(2012,102,2)$$,'22023','ORDER_CAPACITY_EXCEEDED',
  'new online checkout obeys capacity even for untracked products');
select is(public.reconcile_online_payment((select (doc->>'attemptId')::uuid from held),
  'capacity-synthetic','rejected',900000,'ARS',now())->>'paymentStatus','rejected',
  'a rejected attempt still releases its full hold');
select is((select reserved from public.inventory_balances where product_id=pg_temp.uid(101)),0::bigint,
  'no remaining reservation');
select is(pg_temp.review(jsonb_build_array(pg_temp.line(101,2)),2000),false,'stale list review refused after lowering');
select is(pg_temp.review(jsonb_build_array(pg_temp.line(101)),1000),true,'single-unit review still works');
select is(pg_temp.checkout(2005,pg_temp.basket(900),'store',true)->>'idempotentReplay','true',
  'same authorized 900-line checkout recovers after lowering without creating another order');
select throws_ok($$select pg_temp.checkout(2005,pg_temp.basket(899),'store',true)$$,
  '22023','IDEMPOTENCY_CONFLICT','a changed request cannot replay a receipt');
select throws_ok($$select pg_temp.checkout(2005,pg_temp.basket(900))$$,
  '22023','IDEMPOTENCY_CONFLICT','a guest cannot replay another buyer’s checkout');
select is(pg_temp.account('saveHabit',jsonb_build_object('name','Bulk','createKey',pg_temp.uid(41),'items',pg_temp.basket(900))),
  '{"ok":true}'::jsonb,'same habit request recovers without duplication after lowering');
select throws_ok($$select pg_temp.account('saveHabit',jsonb_build_object('name','Bulk','createKey',pg_temp.uid(43),'items',pg_temp.basket(2)))$$,
  '22023','ORDER_CAPACITY_EXCEEDED','new habits obey the lowered limit');
select is(public.set_store_cart_limit('store-10',null),null::integer,'merchant can return to 100 units');
select is(pg_temp.account('source',jsonb_build_object('habitId',pg_temp.account('history')#>>'{habits,0,id}'))
  ->'maxOrderUnits','null'::jsonb,'current default included when retrieving an old habit');
select is(jsonb_array_length(pg_temp.account('history')#>'{habits,0,items}'),900,'old habits readable at full size');
select is(jsonb_array_length(pg_temp.account('history')#>'{orders,0,items}'),900,'old receipt detail remains available');
select is(public.store_replenishment('getList','store-10',jsonb_build_object('sessionHash',repeat('a',64)))
  #>>'{items,0,quantity}','900','saved template remains intact');
select throws_ok($$select pg_temp.checkout(2013,pg_temp.basket(101))$$,
  '22023','ORDER_CAPACITY_EXCEEDED','reset is enforced in checkout');
select is((select count(*) from public.orders where idempotency_key=pg_temp.uid(2005)),1::bigint,
  'one order for all retries');
select is(jsonb_array_length(public.get_order_by_action(
  (select (doc#>>'{order,actionId}')::uuid from large_order))->'items'),900,'staff reprint includes every line after reset');

-- A second store enables only the limit. Guest checkout needs neither a stock
-- balance, nor an account, nor any of the store's other optional features.
select set_config('request.jwt.claim.sub',pg_temp.uid(3)::text,true);
select is(public.set_store_cart_limit('store-11',900),900,'second tenant opts in on its own');
insert into public.categories (id,restaurant_id,name,slug) values (pg_temp.uid(31),pg_temp.uid(11),'Other','other');
insert into public.payment_methods (id,restaurant_id,code,name) values (pg_temp.uid(21),pg_temp.uid(11),'cash','Cash');
insert into public.products (id,restaurant_id,category_id,code,name,base_price_cents)
  values (pg_temp.uid(1004),pg_temp.uid(11),pg_temp.uid(31),'OTHER','Untracked',1000);
select is(public.create_order_transaction(pg_temp.request(2014,jsonb_build_array(pg_temp.line(1004,900)))
    || jsonb_build_object('restaurantSlug','store-11','paymentMethodId',pg_temp.uid(21)),
  repeat('1',64),repeat('2',64),repeat('3',64))#>>'{order,totalCents}','900000',
  'guest can submit 900 units at an independently configured store with no inventory');
select is((select inventory_tracked from public.orders where idempotency_key=pg_temp.uid(2014)),false,
  'capacity does not create inventory tracking');
select throws_ok($$select public.get_order_by_action((select (doc#>>'{order,actionId}')::uuid from large_order))$$,
  '42501','ORDER_NOT_FOUND_OR_FORBIDDEN','other administrator cannot read the first store receipt');
set constraints all immediate;
select * from finish();
rollback;
