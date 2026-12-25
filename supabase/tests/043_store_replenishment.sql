begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
  select ('43000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.line(sku integer, quantity integer default 1, options integer[] default '{}')
returns jsonb language sql immutable as $$
  select jsonb_build_object('productId', pg_temp.uid(sku), 'quantity', quantity,
    'optionIds', array(select pg_temp.uid(n) from unnest(options) n))
$$;
create function pg_temp.read_list(token text default 'a', cart integer[] default '{}', tenant integer default 10)
returns jsonb language sql as $$
  select public.store_replenishment('getList', 'store-' || tenant, jsonb_build_object(
    'sessionHash', repeat(token,64), 'cartProductIds', array(select pg_temp.uid(n) from unnest(cart) n)))
$$;
create function pg_temp.save_list(version integer, request integer, items jsonb, token text default 'a')
returns jsonb language sql as $$
  select public.store_replenishment('saveList','store-10',jsonb_build_object(
    'version',version,'requestId',pg_temp.uid(request),'items',items,'sessionHash',repeat(token,64)))
$$;
create function pg_temp.review_list(lines jsonb, subtotal bigint, version integer default 6, cart integer[] default '{}')
returns boolean language sql as $$
  select (public.store_replenishment('getList', 'store-10', jsonb_build_object(
    'sessionHash',repeat('a',64), 'cartProductIds',array(select pg_temp.uid(n) from unnest(cart) n),
    'review',jsonb_build_object('version',version,'lines',lines,'subtotalCents',subtotal)))->>'reviewValid')::boolean
$$;
create function pg_temp.pick(sku integer, quantity integer, options integer[] default '{}', from_list boolean default true)
returns jsonb language sql immutable as $$
  select pg_temp.line(sku,quantity,options) || jsonb_build_object('fromList',from_list)
$$;
create function pg_temp.login(token text, tenant integer default 10, email text default 'buyer@example.test')
returns jsonb language plpgsql as $$
declare challenge jsonb := jsonb_build_object('ipHash',repeat('1',64),'emailHash',repeat(token,64),'codeHash',repeat('2',64));
begin
  perform public.store_account('sendCode','store-' || tenant,challenge);
  return public.store_account('verifyCode', 'store-' || tenant,
    challenge || jsonb_build_object('email',email,'sessionHash',repeat(token,64)));
end $$;
grant execute on function pg_temp.uid(integer), pg_temp.line(integer,integer,integer[]),
  pg_temp.read_list(text,integer[],integer), pg_temp.save_list(integer,integer,jsonb,text),
  pg_temp.pick(integer,integer,integer[],boolean), pg_temp.review_list(jsonb,bigint,integer,integer[]),
  pg_temp.login(text,integer,text) to service_role, authenticated;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  select pg_temp.uid(n), 'list-' || n || '@example.test', now(), '{}' from generate_series(1, 5) n;
insert into public.restaurants (id, name, trade_name, slug, status, whatsapp_phone_e164, order_prefix, store_enabled)
  select pg_temp.uid(n), 'Store', 'Store', 'store-' || n, 'active', '+5491111111111', 'STO', true
  from generate_series(10, 11) n;
insert into public.restaurant_members (restaurant_id, user_id, role, status) values
  (pg_temp.uid(10), pg_temp.uid(1), 'restaurant_admin', 'active'),
  (pg_temp.uid(10), pg_temp.uid(2), 'order_manager', 'active'),
  (pg_temp.uid(11), pg_temp.uid(3), 'restaurant_admin', 'active'),
  (pg_temp.uid(10), pg_temp.uid(4), 'restaurant_admin', 'suspended');
insert into public.categories (id, restaurant_id, name, slug)
  select pg_temp.uid(n + 20), pg_temp.uid(n), 'Category', 'category' from generate_series(10,11) n;
insert into public.products (id, restaurant_id, category_id, code, name, base_price_cents)
  select pg_temp.uid(n), pg_temp.uid(10), pg_temp.uid(30), 'SKU-' || n, 'Article ' || n, 1000
  from generate_series(100, 201) n;
insert into public.products (id, restaurant_id, category_id, code, name, base_price_cents)
  values (pg_temp.uid(202),pg_temp.uid(11),pg_temp.uid(31),'SKU-100','Other store',1);
insert into public.product_option_groups (id,restaurant_id,product_id,name,max_select)
  values (pg_temp.uid(50),pg_temp.uid(10),pg_temp.uid(100),'Options',2);
insert into public.product_options (id,restaurant_id,option_group_id,name,price_delta_cents)
  select pg_temp.uid(n),pg_temp.uid(10),pg_temp.uid(50),'Option '||n,50 from generate_series(51,52) n;
insert into public.product_quantity_prices (restaurant_id,product_id,quantity,total_price_cents)
  values (pg_temp.uid(10),pg_temp.uid(100),2,1600);
insert into private.commerce_workflow_flags (restaurant_id, store_repeat) values (pg_temp.uid(10), true);

select ok((select relrowsecurity from pg_class where oid = 'private.store_replenishment_lists'::regclass),
  'list storage is subject to RLS');
select ok(not has_table_privilege(role_name, 'private.store_replenishment_lists', 'SELECT, INSERT, UPDATE, DELETE'),
  role_name || ' cannot access lists directly') from unnest(array['anon','authenticated','service_role']) role_name;
select ok(not has_function_privilege('service_role','private.save_store_list(uuid,uuid,jsonb)','execute'),
  'the Edge role cannot bypass the session check');
select is(public.get_store_replenishment_enabled('store-10'),false,'repeat pilot does not imply replenishment');
select is(public.get_store_replenishment_enabled('store-11'),false,'missing flags fail closed');
select is(public.get_store_replenishment_enabled('unknown'),false,'unknown tenant has no feature');
select throws_ok($$select pg_temp.read_list()$$,'22023','STORE_ACCOUNT_DISABLED','direct access rejects disabled stores');

set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.uid(1)::text,true);
select throws_ok($$select public.set_store_replenishment_enabled('store-10',true)$$,
  '22023','STORE_ACCOUNT_DISABLED','list cannot be enabled independently of accounts');
select is(public.set_store_account_enabled('store-10',true),true,'admin opts in to accounts');
select is(public.get_store_replenishment_enabled('store-10'),false,'accounts alone do not enable lists');
select throws_ok($$select public.set_store_replenishment_enabled('store-11',true)$$,
  '42501','STORE_ACCOUNT_FORBIDDEN','cross-tenant admin cannot enable');
select set_config('request.jwt.claim.sub',pg_temp.uid(2)::text,true);
select throws_ok($$select public.set_store_replenishment_enabled('store-10',true)$$,
  '42501','STORE_ACCOUNT_FORBIDDEN','order manager cannot enable');
select set_config('request.jwt.claim.sub',pg_temp.uid(4)::text,true);
select throws_ok($$select public.set_store_replenishment_enabled('store-10',true)$$,
  '42501','STORE_ACCOUNT_FORBIDDEN','suspended admin cannot enable');
select set_config('request.jwt.claim.sub',pg_temp.uid(5)::text,true);
select throws_ok($$select public.set_store_replenishment_enabled('store-10',true)$$,
  '42501','STORE_ACCOUNT_FORBIDDEN','non-member cannot enable');
select set_config('request.jwt.claim.sub',pg_temp.uid(3)::text,true);
select is(public.set_store_account_enabled('store-11',true),true,'other store accounts are independent');
select is(public.set_store_replenishment_enabled('store-11',true),true,'other store lists are independent');
reset role;

set local role service_role;
select lives_ok($$select pg_temp.login('a')$$,'owner signs in on first device');
select lives_ok($$select pg_temp.login('b')$$,'owner signs in on second device');
select lives_ok($$select pg_temp.login('c',10,'other@example.test')$$,'a different buyer signs in');
select lives_ok($$select pg_temp.login('d',11)$$,'the same email signs in to another store');
select throws_ok($$select pg_temp.read_list()$$,'22023','STORE_LIST_DISABLED','customer cannot bypass list toggle');
select throws_ok($$select pg_temp.save_list(0,1,'[]')$$,'22023','STORE_LIST_DISABLED','disabled store rejects writes');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.uid(1)::text,true);
select is(public.set_store_replenishment_enabled('store-10',true),true,'store admin enables');
select is(public.set_store_replenishment_enabled('store-10',true),true,'retrying enabled state is safe');
select is(public.get_store_replenishment_enabled('store-10'),true,'getter reflects admin opt-in');
reset role;
select is((select count(*) from public.audit_logs where restaurant_id=pg_temp.uid(10)
  and entity_type='store_replenishment_settings'),1::bigint,'only changes are audited');

set local role service_role;
select throws_ok($$select pg_temp.read_list('d')$$,'22023','STORE_SESSION_INVALID','foreign session rejected');
select throws_ok($$select pg_temp.read_list('f')$$,'22023','STORE_SESSION_INVALID','unknown session rejected');
select throws_ok($$select pg_temp.save_list(0,1,'[]','d')$$,'22023','STORE_SESSION_INVALID','foreign write rejected');
select throws_ok($$select public.store_replenishment('getList','store-10',
  jsonb_build_object('sessionHash',repeat('a',64),'customerId',pg_temp.uid(3)))$$,
  '22023','STORE_ACCOUNT_INVALID','client cannot specify an owner');
select is(pg_temp.read_list()->>'version','0','first access is an empty draft');
select is(pg_temp.read_list()->'items','[]'::jsonb,'no automatic seeding or historical pairing');
select is(pg_temp.save_list(0,1,jsonb_build_array(pg_temp.line(100,2,array[52,51])))->>'version','1','first write');
select is(pg_temp.read_list('b')#>>'{items,0,lineTotalCents}','1800','combo and both option surcharges calculated on server');
select is(pg_temp.read_list('b')#>>'{items,0,optionIds,0}', pg_temp.uid(51)::text,'options are canonical');
select is(pg_temp.read_list('c')->'items','[]'::jsonb,'separate customers, same store');
select is(pg_temp.read_list('d','{}',11)->'items','[]'::jsonb,'same verified address, different store');
select is(pg_temp.read_list()->'stockCaps','[]'::jsonb,'untracked inventory is never advertised as stock');
select is(pg_temp.save_list(0,1,jsonb_build_array(pg_temp.line(100,2,array[52,51])),'b')->>'version','1',
  'lost response can be retried on a different verified session');
select throws_ok($$select pg_temp.save_list(0,1,'[]')$$,'22023','STORE_LIST_CONFLICT','request ID cannot change payload');
select throws_ok($$select pg_temp.save_list(0,2,'[]','b')$$,'22023','STORE_LIST_CONFLICT','stale device rejected');
select throws_ok($$select pg_temp.save_list(1,2,jsonb_build_array(pg_temp.line(202)))$$,
  '22023','STORE_LIST_UNAVAILABLE','foreign SKU rejected');
select throws_ok($$select pg_temp.save_list(1,2,jsonb_build_array(pg_temp.line(101,1,array[51])))$$,
  '22023','STORE_LIST_UNAVAILABLE','invalid option relationship rejected');
select throws_ok($$select pg_temp.save_list(1,2,jsonb_build_array(pg_temp.line(100,1,array[51,52]),
  pg_temp.line(100,1,array[52,51])))$$,'22023','STORE_ACCOUNT_INVALID','configuration duplicates do not depend on option order');
select throws_ok($$select pg_temp.save_list(1,2,jsonb_build_array(pg_temp.line(100) || '{"lineTotalCents":0}'))$$,
  '22023','STORE_ACCOUNT_INVALID','no client snapshots or notes');
select throws_ok($$select pg_temp.save_list(1,2,jsonb_build_array(pg_temp.line(100,0)))$$,
  '22023','STORE_ACCOUNT_INVALID','quantity must be positive');
select throws_ok($$select pg_temp.save_list(1,2,jsonb_build_array(pg_temp.line(100,901)))$$,
  '22023','STORE_ACCOUNT_INVALID','line maximum enforced');
select throws_ok($$select pg_temp.save_list(1,2,(select jsonb_agg(pg_temp.line(n)) from generate_series(100,200) n))$$,
  '22023','STORE_ACCOUNT_INVALID','101 configurations rejected');
select throws_ok($$select pg_temp.read_list('a',array(select generate_series(100,1000)))$$,
  '22023','STORE_ACCOUNT_INVALID','over 900 cart IDs rejected');
select is(pg_temp.read_list()->>'version','1','rejections do not mutate the original list');
reset role;

update public.product_options set price_delta_cents=100 where id=pg_temp.uid(51);
select is(pg_temp.save_list(1,2,jsonb_build_array(pg_temp.line(101),pg_temp.line(100,2,array[51,52])))#>>'{items,1,lineTotalCents}',
  '1800','reordering, option order, and editing a neighbor do not refresh the reference price');
select is(pg_temp.save_list(2,3,jsonb_build_array(pg_temp.line(100,3,array[51,52]),pg_temp.line(100,1)))#>>'{items,0,lineTotalCents}',
  '3050','changing quantity refreshes the recorded reference and keeps a different configuration separate');
update public.product_options set active=false where id=pg_temp.uid(51);
select is(pg_temp.save_list(3,4,jsonb_build_array(pg_temp.line(100,3,array[51,52]),pg_temp.line(101)))#>>'{items,0,lineTotalCents}',
  '3050','retired option retained untouched');
select throws_ok($$select pg_temp.save_list(4,5,jsonb_build_array(pg_temp.line(100,1,array[51,52])))$$,
  '22023','STORE_LIST_UNAVAILABLE','retired configuration cannot be re-added');
update public.products set active=false, deleted_at=now() where id=pg_temp.uid(101);
select is(pg_temp.save_list(4,5,jsonb_build_array(pg_temp.line(101),pg_temp.line(100,1)))#>>'{items,0,name}',
  'Article 101','retired SKU remains readable when other lines change');
select throws_ok($$select pg_temp.save_list(5,6,jsonb_build_array(pg_temp.line(101,2)))$$,
  '22023','STORE_LIST_UNAVAILABLE','cannot alter a retired SKU');
select is(pg_temp.save_list(5,6,jsonb_build_array(pg_temp.line(100),pg_temp.line(100,2,array[52])))->>'version',
  '6','owner can explicitly remove retired lines');
select ok(not (pg_temp.read_list() ? 'reviewValid'),'ordinary reads make no claims about a cart');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,2)),1600),true,
  'live combo price validates even when weekly quantity differs from usual');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,2)),2000),false,'old subtotal rejected');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,2)),1600,5),false,'older list version rejected');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,2,array[52])),1700),true,
  'options and quantity pricing are authoritative together');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,2,array[51])),1800),false,
  'removed option rejected');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(102,1)),1000),false,
  'an unrelated product cannot be passed off as a list item');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,1),pg_temp.pick(100,1)),2000),false,
  'the same list configuration cannot be added twice');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,1),pg_temp.pick(104,1,'{}',false)),2000),false,
  'extra product must be part of the existing cart');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,1),pg_temp.pick(104,1,'{}',false)),2000,6,array[104]),true,
  'other cart lines remain part of the verified subtotal');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,1),pg_temp.pick(100,1,'{}',false)),2000,6,array[100]),true,
  'an existing cart configuration with different notes is independently priced');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,1),pg_temp.pick(202,1,'{}',false)),1001,6,array[202]),false,
  'even existing cart items must belong to this store');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,1) || '{"notes":"hidden"}'),1000),false,
  'review never needs notes');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,100),pg_temp.pick(104,1,'{}',false)),81000,6,array[104]),false,
  '101 units rejected');
select is(pg_temp.review_list((select jsonb_agg(pg_temp.pick(100,1,'{}',n=1)) from generate_series(1,26) n),
  26000,6,array[100]),true,'26 valid single-unit lines fit the default store capacity');
update public.products set available=false where id=pg_temp.uid(100);
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,2)),1600),false,
  'paused product is not available for cart review even without inventory enforcement');
update public.products set available=true where id=pg_temp.uid(100);
select is(jsonb_array_length(pg_temp.save_list(0,1,(select jsonb_agg(pg_temp.line(n,100))
  from generate_series(102,201) n),'c')->'items'),100,'100 distinct rows of 100 units without order-wide restrictions');
select is((select count(*) from public.orders where restaurant_id=pg_temp.uid(10)),0::bigint,'no implicit order');
select is((select count(*) from private.store_customer_habits where restaurant_id=pg_temp.uid(10)),0::bigint,
  'list saves do not create habits');

insert into public.inventory_balances (restaurant_id,product_id,on_hand,reserved) values
  (pg_temp.uid(10),pg_temp.uid(100),15,3), (pg_temp.uid(10),pg_temp.uid(101),5,0),
  (pg_temp.uid(10),pg_temp.uid(102),5,5), (pg_temp.uid(10),pg_temp.uid(103),1000,0),
  (pg_temp.uid(11),pg_temp.uid(202),1000,0);
select is(pg_temp.read_list()->'stockCaps','[]'::jsonb,'inactive stock model hides even initialized balances');
update public.restaurants set inventory_mode='enforced',inventory_activated_at=now(),inventory_business_policy='{}'
  where id=pg_temp.uid(10);
select is(pg_temp.read_list('a',array[100,101,102,103,104,202])->'stockCaps',jsonb_build_array(
  jsonb_build_object('productId',pg_temp.uid(100),'quantity',12),
  jsonb_build_object('productId',pg_temp.uid(102),'quantity',0),
  jsonb_build_object('productId',pg_temp.uid(103),'quantity',100)),
  'deduplicates SKUs, uses current unreserved stock up to 100 and excludes disabled, untracked and foreign products');
select is(pg_temp.read_list()->>'catalogRevision',
  (select revision::text from private.catalog_revisions where restaurant_id=pg_temp.uid(10)),'returns current revision');
update public.inventory_balances set on_hand=6 where product_id=pg_temp.uid(100);
select is(pg_temp.read_list()#>>'{stockCaps,0,quantity}','3','revalidation sees stock changes without editing');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,1),pg_temp.pick(100,2,array[52])),2700),true,
  'three units of the same SKU across two configurations fit the balance');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,2),pg_temp.pick(100,2,array[52])),3300),false,
  'four combined units exceed the shared stock');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,1),pg_temp.pick(104,1,'{}',false)),2000,6,array[104]),true,
  'untracked product with inventory enabled has no invented zero cap');
select is(pg_temp.review_list(jsonb_build_array(pg_temp.pick(100,1),pg_temp.pick(102,1,'{}',false)),2000,6,array[102]),false,
  'zero unreserved balance blocks an existing cart item');
select is((select count(*) from public.orders where restaurant_id=pg_temp.uid(10)),0::bigint,
  'no review creates an order');
select is((select reserved from public.inventory_balances where product_id=pg_temp.uid(100)),3::bigint,'no new holds');

set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.uid(1)::text,true);
select is(public.set_store_replenishment_enabled('store-10',false),false,'admin can switch off list only');
select is(public.get_store_account_enabled('store-10'),true,'account remains enabled');
select is(public.get_store_repeat_enabled('store-10'),true,'temporary pilot unaffected');
select is(public.get_store_replenishment_enabled('store-11'),true,'other tenant unaffected');
reset role;
select throws_ok($$select pg_temp.read_list()$$,'22023','STORE_LIST_DISABLED','a valid session cannot bypass switch-off');
select lives_ok($$select public.store_account('history','store-10',jsonb_build_object('sessionHash', repeat('a',64)))$$,
  'switching off lists preserves account access');
select is(public.set_store_replenishment_enabled('store-10',true),true,'admin can re-enable list only');
select is(pg_temp.read_list()->>'version','6','ON to OFF to ON preserves list and original session');
select is(public.set_store_account_enabled('store-10',false),false,'turning off accounts also stops lists');
select is(public.set_store_account_enabled('store-10',true),true,'account can be re-enabled');
select is(public.get_store_replenishment_enabled('store-10'),false,'lists still require explicit new opt-in');
select is(public.set_store_replenishment_enabled('store-10',true),true,'admin can re-enable after account opt-in');
select throws_ok($$select pg_temp.read_list()$$,'22023','STORE_SESSION_INVALID','old account sessions remain revoked');
select lives_ok($$select pg_temp.login('e')$$,'owner verifies again');
select is(pg_temp.read_list('e')->>'version','6','fresh account session restores list');
select is(pg_temp.save_list(6,7,'[]','e')->>'version','7','clearing list preserves the version');
select throws_ok($$select pg_temp.save_list(0,1,'[]','e')$$,'22023','STORE_LIST_CONFLICT','stale tab cannot resurrect list');
select is(pg_temp.read_list('d','{}',11)->>'version','0','other tenant sessions remain valid');
update private.store_customer_sessions set expires_at=clock_timestamp()-interval '1 second' where token_hash=repeat('e',64);
select throws_ok($$select pg_temp.read_list('e')$$,'22023','STORE_SESSION_INVALID','expired session rejected');

select * from finish();
rollback;
