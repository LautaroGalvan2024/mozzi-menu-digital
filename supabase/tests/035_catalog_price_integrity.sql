begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
create function pg_temp.k(n int) returns uuid language sql immutable as $$
  select ('35350000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
grant execute on function pg_temp.k(integer) to authenticated,service_role;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
values(pg_temp.k(1),'price-edit@example.test',now(),'{}'),(pg_temp.k(2),'price-view@example.test',now(),'{}');
insert into restaurants(id,name,trade_name,slug,status,whatsapp_phone_e164,order_prefix)
values(pg_temp.k(10),'Test','Test','prices-test-a','active','+5491111111111','PRA'),
  (pg_temp.k(11),'Other','Other','prices-test-b','active','+5491111111111','PRB');
insert into restaurant_members(restaurant_id,user_id,role,status) values
  (pg_temp.k(10),pg_temp.k(1),'restaurant_admin','active'),(pg_temp.k(10),pg_temp.k(2),'order_manager','active');
insert into categories(id,restaurant_id,name,slug) values(pg_temp.k(20),pg_temp.k(10),'A','a'),(pg_temp.k(21),pg_temp.k(11),'B','b');
insert into products(id,restaurant_id,category_id,code,name,base_price_cents,promotional_price_cents)
select pg_temp.k(n),pg_temp.k(10),pg_temp.k(20),'ITEM-'||n,'Producto '||n,1005,case when n%2=0 then 700 end
from generate_series(100,699) n;
insert into products(id,restaurant_id,category_id,code,name,base_price_cents)
values(pg_temp.k(700),pg_temp.k(11),pg_temp.k(21),'FOREIGN','Otro comercio',1005);
insert into product_quantity_prices(restaurant_id,product_id,quantity,total_price_cents)
values(pg_temp.k(10),pg_temp.k(101),2,1600);
update products set quantity_threshold_minimum=3,quantity_threshold_unit_price_cents=800 where id=pg_temp.k(102);
insert into product_quantity_prices(restaurant_id,product_id,quantity,total_price_cents)
values(pg_temp.k(10),pg_temp.k(101),4,3000),(pg_temp.k(10),pg_temp.k(102),2,1600);

create temp table form as select jsonb_build_object('id',id,'categoryId',category_id,'name',name,'code',code,
  'basePriceCents',2000,'promotionalPriceCents',800,'expectedRevision',edit_revision) as payload from products where id=pg_temp.k(100);
grant select on form to authenticated;
select set_config('request.jwt.claim.sub',pg_temp.k(1)::text,true);
set local role authenticated;
create temporary table first_save as select save_product_catalog_with_stock(pg_temp.k(10),(select payload from form),
  '[]','{}','{}',pg_temp.k(30),null) as receipt;
select is((select receipt#>>'{prices,basePriceCents}' from first_save),'2000','editor receives the persisted canonical price');
select is((select base_price_cents from products where id=pg_temp.k(100)),2000::bigint,'independent table read confirms individual save');
select is(get_product_save_result(pg_temp.k(10),pg_temp.k(30)),(select receipt from first_save),'lost response is recoverable by the original actor');
select is(save_product_catalog_with_stock(pg_temp.k(10),(select payload from form),'[]','{}','{}',pg_temp.k(30),null)->>'replayed',
  'true','retry with original payload returns its receipt after the revision moved');
select throws_ok($$select save_product_catalog(pg_temp.k(10),(select payload || '{"name":"Nombre viejo"}' from form),'[]')$$,
  'PT409','PRODUCT_VERSION_CONFLICT','stale complete form cannot overwrite the new price');
select throws_ok($$select save_product_catalog(pg_temp.k(10),(select payload - 'expectedRevision' from form),'[]')$$,
  'PT409','PRODUCT_VERSION_CONFLICT','pre-migration form is refused on an existing product');
select throws_ok($$update products set base_price_cents=1 where id=pg_temp.k(100)$$,'42501',null,'direct price overwrite is refused even for a merchant admin');
select is(get_product_save_result(pg_temp.k(10),pg_temp.k(999)),null::jsonb,'unknown operation has no confirmed receipt');

create temp table frozen as select array(select pg_temp.k(i) from generate_series(100,699) i order by i) as ids,
  '{"kind":"base_increase_percent","value":10}'::jsonb as action;
create temp table preview as select preview_catalog_price_change(pg_temp.k(10),ids,action) as doc from frozen;
select is((select (doc->>'changed')::int from preview),600,'all 600 selected items are reviewed');
select is((select doc#>>'{items,1,after,basePriceCents}' from preview),'1106','rounds half-cent totals once in PostgreSQL');
select is((select doc#>>'{items,1,hasQuantityPricing}' from preview),'true','review flags independent quantity packs');
select is((select doc#>>'{items,2,after,promotionalPriceCents}' from preview),'700','base increase preserves fixed promotions');
select throws_ok($$select apply_catalog_price_change(pg_temp.k(10),pg_temp.k(31),ids,'{"kind":"base_set","value":0}',doc->>'token')
  from frozen,preview$$,'22023','PRICE_REVIEW_INVALID','action cannot be swapped after review');
select throws_ok($$select apply_catalog_price_change(pg_temp.k(10),pg_temp.k(31),ids,action,(doc->>'token')||'1')
  from frozen,preview$$,'22023','PRICE_REVIEW_INVALID','caller cannot substitute a new expected revision');
create temp table outcome as select apply_catalog_price_change(pg_temp.k(10),pg_temp.k(31),ids,action,doc->>'token') as doc from frozen,preview;
select is((select doc->>'updated' from outcome),'600','all 600 products committed in one operation');
select is((select count(*)::int from products where base_price_cents=1106 and restaurant_id=pg_temp.k(10)),599,'independent read confirms each rounded price');
select is((select apply_catalog_price_change(pg_temp.k(10),pg_temp.k(31),ids,action,doc->>'token')->>'replayed' from frozen,preview),'true','repeating a 10% operation does not apply it twice');
select is(get_catalog_price_change_result(pg_temp.k(10),pg_temp.k(31)),(select doc from outcome),'independent receipt survives a missed response');
select is((select total_price_cents from product_quantity_prices where product_id=pg_temp.k(101) and quantity=2),1600::bigint,'bulk operation preserves fixed quantity prices');

create temp table conflict_preview as select preview_catalog_price_change(pg_temp.k(10),ids,action) as doc from frozen;
reset role;
update product_quantity_prices set total_price_cents=1500 where product_id=pg_temp.k(101) and quantity=2;
set local role authenticated;
create temp table refused as select apply_catalog_price_change(pg_temp.k(10),pg_temp.k(32),ids,action,doc->>'token') as doc from frozen,conflict_preview;
select is((select doc->>'status' from refused),'conflict','child edit invalidates the entire prepared operation');
select is((select doc#>>'{conflicts,0,id}' from refused),pg_temp.k(101)::text,'conflict identifies the affected product');
select is((select count(*)::int from products where base_price_cents=1106 and restaurant_id=pg_temp.k(10)),599,'no part of conflicted batch was written');
select is((select doc->>'updated' from refused),'0','conflict receipt reports zero updates');
select is(get_catalog_price_change_result(pg_temp.k(10),pg_temp.k(32)),(select doc from refused),'conflict receipt can also be recovered');
select throws_ok($$select apply_catalog_price_change(pg_temp.k(10),pg_temp.k(31),ids,action,doc->>'token') from frozen,conflict_preview$$,
  '22023','IDEMPOTENCY_CONFLICT','operation UUID cannot be reused with a new review');
select throws_ok($$select preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(700)],'{"kind":"promo_clear"}')$$,
  '22023','PRICE_SELECTION_INVALID','foreign merchant product is rejected');
select throws_ok($$select preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(100),pg_temp.k(100)],'{"kind":"promo_clear"}')$$,
  '22023','PRICE_SELECTION_INVALID','duplicate IDs are rejected');
select throws_ok($$select preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(100)],'{"kind":"base_decrease_percent","value":100.01}')$$,
  '22023','PRICE_ACTION_INVALID','decrease above 100% is rejected');
select throws_ok($$select preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(100)],'{"kind":"base_set","value":0.001}')$$,
  '22023','PRICE_ACTION_INVALID','fractional cent input is rejected');
select throws_ok($$select preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(100)],'{"kind":"promo_dates","startsAt":"2026-06-05T18:00:00","endsAt":null}')$$,
  '22023','PRICE_ACTION_INVALID','a local datetime without an offset is refused');
select is(preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(100)],'{"kind":"base_set","value":100}')->>'invalid','1','base below fixed offer is reported before applying');
select is(preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(100)],'{"kind":"promo_discount_percent","value":100}')#>>'{items,0,after,promotionalPriceCents}',
  '0','100% promotional discount gives a free item');
select is(preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(101)],'{"kind":"promo_clear"}')->>'unchanged','1','clearing absent offer is an explicit no-op');
select is(preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(101)],'{"kind":"promo_dates","startsAt":null,"endsAt":null}')->>'invalid','1','dates alone cannot create a promotion');
select is(preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(100)],
  '{"kind":"promo_dates","startsAt":"2026-12-01T08:00:00-03:00","endsAt":null}')#>>'{items,0,after,promotionStartsAt}',
  '2026-12-01T11:00:00+00:00','offset date is canonicalized to UTC');
create temp table quantity_cases(target text,id uuid,action jsonb,operation_id uuid);
insert into quantity_cases values
  ('threshold',pg_temp.k(102),'{"kind":"base_decrease_percent","value":25,"target":"threshold"}',pg_temp.k(33)),
  ('bundle',pg_temp.k(101),'{"kind":"base_increase_fixed","value":200,"target":"bundle","quantity":2}',pg_temp.k(34));
create temp table quantity_previews as select q.*,preview_catalog_price_change(pg_temp.k(10),array[q.id],q.action) as doc from quantity_cases q;
select is((select doc#>>'{items,0,before,quantity}' from quantity_previews where target='threshold'),'3','threshold review names the actual minimum');
select is((select doc#>>'{items,0,after,quantityPriceCents}' from quantity_previews where target='threshold'),'600','percentage uses the existing threshold unit price');
select is((select doc#>>'{items,0,after,quantityPriceCents}' from quantity_previews where target='bundle'),'1700','fixed increase uses the existing pack total');
select is(preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(101),pg_temp.k(102)],
  '{"kind":"base_set","target":"threshold","value":100}')->>'invalid','1','missing threshold is explicitly rejected');
select is(preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(102)],'{"kind":"base_set","target":"bundle","quantity":2,"value":100}')->>'invalid',
  '1','dormant pack under an active threshold is excluded');
select is(preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(101)],'{"kind":"base_set","target":"bundle","quantity":3,"value":100}')->>'invalid',
  '1','missing pack is not created');
select throws_ok($$select preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(101)],'{"kind":"base_set","target":"bundle","quantity":1,"value":100}')$$,
  '22023','PRICE_ACTION_INVALID','pack size must be valid for the existing product model');
select throws_ok($$select preview_catalog_price_change(pg_temp.k(10),array[pg_temp.k(102)],'{"kind":"promo_set","target":"threshold","value":100}')$$,
  '22023','PRICE_ACTION_INVALID','unit promotion cannot be applied implicitly to another price type');
create temp table quantity_results as select target,apply_catalog_price_change(pg_temp.k(10),operation_id,array[id],action,doc->>'token') as doc from quantity_previews;
select is((select sum((doc->>'updated')::int) from quantity_results),2::bigint,'both reviewed price types can be committed');
select is((select quantity_threshold_unit_price_cents from products where id=pg_temp.k(102)),600::bigint,'threshold unit price survives independent read');
select is((select promotional_price_cents from products where id=pg_temp.k(102)),700::bigint,'threshold operation preserves fixed promo');
select is((select base_price_cents from products where id=pg_temp.k(102)),1106::bigint,'threshold operation preserves usual price');
select is((select total_price_cents from product_quantity_prices where product_id=pg_temp.k(101) and quantity=2),1700::bigint,'pack total survives independent read');
select is((select total_price_cents from product_quantity_prices where product_id=pg_temp.k(101) and quantity=4),3000::bigint,'other pack sizes keep their price');
select is((select apply_catalog_price_change(pg_temp.k(10),operation_id,array[id],action,doc->>'token')->>'replayed'
  from quantity_previews where target='bundle'),'true','repeating the pack increase only replays its receipt');
reset role;
select is(private.calculate_product_base_pricing(pg_temp.k(10),pg_temp.k(102),3,700)->>'baseSubtotalCents',
  '1800','canonical checkout applies the new unit threshold at the reviewed quantity');
select is(private.calculate_product_base_pricing(pg_temp.k(10),pg_temp.k(101),2,1106)->>'baseSubtotalCents',
  '1700','canonical checkout applies the new pack total');
select is((select before_data->>'quantityThresholdUnitPriceCents' from audit_logs where entity_type='product_price' and metadata->>'operationId'=pg_temp.k(33)::text),
  '800','audit retains previous threshold price');
select is((select before_data->>'totalPriceCents' from audit_logs where entity_type='product_bundle_price' and metadata->>'operationId'=pg_temp.k(34)::text),
  '1500','audit retains the previous total and quantity of a pack');
select throws_ok($$update products set base_price_cents=699 where id=pg_temp.k(102)$$,'22023','CATALOG_PROMO_ABOVE_BASE',
  'partial update of the base cannot leave an existing fixed promotion above it');
select is((select count(*)::int from audit_logs where entity_type='product_price' and metadata->>'operationId'=pg_temp.k(31)::text),600,'audit retains per-product values for controlled recovery');
select is((select before_data->>'basePriceCents' from audit_logs where entity_type='product_price' and entity_id=pg_temp.k(101) and metadata->>'operationId'=pg_temp.k(31)::text),
  '1005','audit retained original cents');
select is((select base_price_cents from products where id=pg_temp.k(700)),1005::bigint,'other merchant price stayed unchanged');

-- 100 units plus 3 allowed extras. The stored subtotal and final total both fit bigint;
-- multiplying the subtotal by 50,000 basis points before division used to overflow.
update restaurants set public_menu_enabled=true where id=pg_temp.k(10);
insert into business_hours(restaurant_id,day_of_week,slot_index,opens_at,closes_at)
select pg_temp.k(10),d,0,'00:00'::time,'24:00'::time from generate_series(0,6) d;
insert into payment_methods(id,restaurant_id,code,name,adjustment_type,adjustment_bps)
values(pg_temp.k(800),pg_temp.k(10),'extreme','Synthetic','surcharge',50000);
update products set base_price_cents=1000000000000,promotional_price_cents=null where id=pg_temp.k(103);
insert into product_option_groups(id,restaurant_id,product_id,name,max_select)
values(pg_temp.k(801),pg_temp.k(10),pg_temp.k(103),'Extras',3);
insert into product_options(id,restaurant_id,option_group_id,name,price_delta_cents)
select pg_temp.k(i),pg_temp.k(10),pg_temp.k(801),'Extra '||i,1000000000000 from generate_series(802,804) i;
set local role service_role;
create temp table order_receipt as select create_order_transaction(jsonb_build_object('restaurantSlug','prices-test-a',
  'idempotencyKey',pg_temp.k(805),'customer','{"name":"Test","phone":"+5491111111111"}'::jsonb,
  'fulfillment','{"type":"pickup"}'::jsonb,'paymentMethodId',pg_temp.k(800),'items',jsonb_build_array(jsonb_build_object(
    'productId',pg_temp.k(103),'quantity',100,'optionIds',jsonb_build_array(pg_temp.k(802),pg_temp.k(803),pg_temp.k(804))))),
  repeat('a',64),repeat('b',64),repeat('c',64)) as doc;
reset role;
select is((select doc#>>'{order,totalCents}' from order_receipt),'2400000000000000','canonical checkout rounds the permitted large surcharge without overflow');
update products set base_price_cents=100 where id=pg_temp.k(103);
select is((select total_cents from orders where idempotency_key=pg_temp.k(805)),2400000000000000::bigint,'subsequent catalog price does not alter the historical charged total');
-- Simulate a storage hook suppressing one row. A partial UPDATE must never look like
-- one update plus a legitimate no-op. The entire command and its receipt roll back.
create function pg_temp.suppress_row() returns trigger language plpgsql as $$ begin return null; end; $$;
create trigger test_suppress_row before update on products for each row
when (old.id=pg_temp.k(105)) execute function pg_temp.suppress_row();
set local role authenticated;
create temp table suppressed as select array[pg_temp.k(104),pg_temp.k(105)] ids,'{"kind":"base_increase_fixed","value":1}'::jsonb action;
select throws_ok($$select apply_catalog_price_change(pg_temp.k(10),pg_temp.k(36),ids,action,
  preview_catalog_price_change(pg_temp.k(10),ids,action)->>'token') from suppressed$$,
  'PT409','PRICE_WRITE_UNCONFIRMED','unconfirmed row count rolls back the batch');
select is((select base_price_cents from products where id=pg_temp.k(104)),1106::bigint,'other writes in a suppressed batch were rolled back');
select is(get_catalog_price_change_result(pg_temp.k(10),pg_temp.k(36)),null::jsonb,'suppressed write cannot leave a successful receipt');
select throws_ok($$select save_product_catalog_with_stock(pg_temp.k(10),jsonb_build_object('id',pg_temp.k(105),'categoryId',pg_temp.k(20),
  'name','Silent hook test','basePriceCents',3500,'expectedRevision',(select edit_revision from products where id=pg_temp.k(105))),
  '[]','{}','{}',pg_temp.k(37),null)$$,'PT409','PRICE_WRITE_UNCONFIRMED','suppressed individual save cannot confirm a price that was not persisted');
select is(get_product_save_result(pg_temp.k(10),pg_temp.k(37)),null::jsonb,'suppressed individual save leaves no confirmed receipt');
reset role;
select set_config('request.jwt.claim.sub',pg_temp.k(2)::text,true);
set local role authenticated;
select throws_ok($$select get_catalog_price_change_result(pg_temp.k(10),pg_temp.k(31))$$,'42501','CATALOG_MANAGEMENT_FORBIDDEN','order manager cannot recover a merchant price command');
select * from finish();
rollback;
