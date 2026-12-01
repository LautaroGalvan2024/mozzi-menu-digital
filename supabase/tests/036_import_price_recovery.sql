begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
create function pg_temp.i(n integer) returns uuid language sql immutable as $$
  select ('36360000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
grant execute on function pg_temp.i(integer) to authenticated;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select pg_temp.i(n),'import'||n||'@example.test',now(),'{}' from generate_series(1,2) n;
insert into restaurants(id,name,trade_name,slug,status,whatsapp_phone_e164,order_prefix)
values(pg_temp.i(10),'Test','Test','import-recovery-test','active','+5491111111111','IRT');
insert into restaurant_members(restaurant_id,user_id,role,status)
select pg_temp.i(10),pg_temp.i(n),'restaurant_admin','active' from generate_series(1,2) n;
insert into categories(id,restaurant_id,name,slug) values(pg_temp.i(20),pg_temp.i(10),'Test','test');
insert into products(id,restaurant_id,category_id,code,name,base_price_cents)
values(pg_temp.i(30),pg_temp.i(10),pg_temp.i(20),'P','Test',1000);
insert into product_option_groups(id,restaurant_id,product_id,code,name)
values(pg_temp.i(31),pg_temp.i(10),pg_temp.i(30),'G','Extras');
insert into product_options(restaurant_id,option_group_id,code,name,price_delta_cents)
values(pg_temp.i(10),pg_temp.i(31),'E','Extra',550);
create function pg_temp.payload(batch uuid,protect boolean) returns jsonb language sql stable as $$
  select jsonb_build_object('batchId',batch,'products',jsonb_build_array(jsonb_build_object(
    'rowRef','2','code','P','name','Test','category','Test','basePriceCents',1000,
    'expectedProduct',jsonb_build_object('id',id,'revision',edit_revision))),
    'optionGroups',jsonb_build_array(jsonb_build_object('productRowRef','2','groupCode','G','name','Extras')),
    'options',(select jsonb_agg(jsonb_build_object('productRowRef','2','groupCode','G','optionCode',c,'name',c,
      'priceDeltaCents',100) || case when protect then '{"preserveExistingPrice":true}'::jsonb else '{}'::jsonb end)
      from (values('E'),('NEW')) options(c)))
  from public.products where id=pg_temp.i(30)
$$;
grant execute on function pg_temp.payload(uuid,boolean) to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.i(1)::text,true);
create temp table rejected as select pg_temp.payload(pg_temp.i(41),true) as body;
alter table rejected add column receipt jsonb;
update rejected set receipt=public.submit_catalog_import(pg_temp.i(10),body,'create');
select is((select receipt->>'status' from rejected),'rejected','create-only conflict is durably rejected');
select is((select receipt->>'code' from rejected),'IMPORT_PRODUCT_CODE_EXISTS','safe reason returned for the rollback');
select is(public.get_catalog_import_result(pg_temp.i(10),pg_temp.i(41)),(select receipt from rejected),'lost response can recover rejection without a mutation');
select is(public.submit_catalog_import(pg_temp.i(10),(select body from rejected),'create'),(select receipt from rejected),'late identical request receives the same replacement UUID');
select throws_ok($$select public.import_products_batch(pg_temp.i(10),(select body from rejected),'create')$$,'22023','IMPORT_IDEMPOTENCY_CONFLICT','an older in-flight client cannot use the rejected UUID');
select throws_ok($$select public.submit_catalog_import(pg_temp.i(10),(select body from rejected),'upsert')$$,'22023','IMPORT_IDEMPOTENCY_CONFLICT','other content cannot take over a closed batch');
select set_config('request.jwt.claim.sub',pg_temp.i(2)::text,true);
select is(public.get_catalog_import_result(pg_temp.i(10),pg_temp.i(41)),null::jsonb,'another manager cannot recover the receipt');
select throws_ok($$select public.submit_catalog_import(pg_temp.i(10),(select body from rejected),'create')$$,'42501','CATALOG_IMPORT_FORBIDDEN','another manager cannot reuse the receipt');
select set_config('request.jwt.claim.sub',pg_temp.i(1)::text,true);
create temp table replacement as select pg_temp.payload((receipt->>'replacementBatchId')::uuid,true) as body from rejected;
select is(public.submit_catalog_import(pg_temp.i(10),(select body from replacement),'upsert')#>>'{summary,updated}','1','reviewed replacement can commit');
select is((select price_delta_cents from public.product_options where option_group_id=pg_temp.i(31) and code='E'),550::bigint,'protected existing extra keeps its database price');
select is((select price_delta_cents from public.product_options where option_group_id=pg_temp.i(31) and code='NEW'),100::bigint,'new extra takes the file price');
select is(public.submit_catalog_import(pg_temp.i(10),(select body from replacement),'upsert')#>>'{summary,updated}','1','successful replay is recovered after revisions change');
select is(public.submit_catalog_import(pg_temp.i(10),pg_temp.payload(pg_temp.i(42),false),'upsert')#>>'{summary,updated}','1','explicit price replacement remains supported');
select is((select price_delta_cents from public.product_options where option_group_id=pg_temp.i(31) and code='E'),100::bigint,'explicit replacement updates the existing option price');
select set_config('request.jwt.claim.sub',pg_temp.i(2)::text,true);
select throws_ok($$select public.import_products_batch(pg_temp.i(10),(select body from replacement),'upsert')$$,'42501','CATALOG_IMPORT_FORBIDDEN','legacy endpoint protects a committed receipt from other managers');
select * from finish();
rollback;
