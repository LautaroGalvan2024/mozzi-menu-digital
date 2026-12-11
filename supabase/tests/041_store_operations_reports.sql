begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('41410000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
grant execute on function pg_temp.fid(integer) to authenticated;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data)
select pg_temp.fid(n), 'ops-' || n || '@example.test', now(), '{}' from generate_series(1, 2) n;
insert into restaurants(id, name, trade_name, slug, status, whatsapp_phone_e164, order_prefix, timezone, store_enabled)
select pg_temp.fid(n), 'Mayorista de prueba', 'Mayorista de prueba', 'store-ops-' || n,
  'active', '+5491111111111', 'TST', 'America/New_York', true from generate_series(10, 11) n;
insert into restaurant_members(restaurant_id, user_id, role, status) values
  (pg_temp.fid(10), pg_temp.fid(1), 'order_manager', 'active'),
  (pg_temp.fid(11), pg_temp.fid(2), 'restaurant_admin', 'active');
insert into payment_methods(id, restaurant_id, code, name)
select pg_temp.fid(n+10), pg_temp.fid(n), 'cash', 'Efectivo' from generate_series(10, 11) n;
insert into delivery_zones(id, restaurant_id, name, delivery_fee_cents) values
  (pg_temp.fid(30), pg_temp.fid(10), 'Este', 0),
  (pg_temp.fid(31), pg_temp.fid(10), 'Sur', 0),
  (pg_temp.fid(32), pg_temp.fid(11), 'Otra zona', 0);
insert into categories(id, restaurant_id, name, slug) values
  (pg_temp.fid(40), pg_temp.fid(10), 'Bebidas', 'bebidas'),
  (pg_temp.fid(41), pg_temp.fid(11), 'Bebidas', 'bebidas');
insert into products(id, restaurant_id, category_id, code, name, base_price_cents) values
  (pg_temp.fid(50), pg_temp.fid(10), pg_temp.fid(40), 'AGUA', 'Agua', 100),
  (pg_temp.fid(51), pg_temp.fid(10), pg_temp.fid(40), 'LIM', 'Limonada', 100),
  (pg_temp.fid(52), pg_temp.fid(11), pg_temp.fid(41), 'AGUA', 'Agua ajena', 100);

alter table orders disable trigger orders_capture_delivery_estimate;
create function pg_temp.add_order(
  n integer, tenant integer, order_state public.order_status, amount integer, currency text,
  created timestamptz, accepted timestamptz, delivered timestamptz, zone integer default null,
  estimate date default null, checkout text default 'whatsapp', payment text default 'unpaid',
  source text default 'store'
) returns void language sql as $$
  insert into orders(
    id, restaurant_id, display_number, idempotency_key, status, customer_name, customer_phone,
    fulfillment_type, delivery_zone_id, delivery_address, payment_method_id,
    payment_method_name_snapshot, payment_adjustment_type_snapshot, payment_adjustment_scope_snapshot,
    payment_adjustment_bps_snapshot, payment_adjustment_fixed_cents_snapshot, subtotal_cents, total_cents,
    currency_code, created_at, accepted_at, accepted_by, completed_at, completed_by, estimated_delivery_date, channel, checkout_mode, payment_status
  ) values (
    pg_temp.fid(n), pg_temp.fid(tenant), 'OP-' || n, extensions.gen_random_uuid(), order_state,
    'Persona confidencial', '+5491111111111',
    case when zone is null then 'pickup' else 'delivery' end::public.fulfillment_type,
    case when zone is not null then pg_temp.fid(zone) end,
    case when zone is not null then 'Domicilio confidencial' end,
    pg_temp.fid(tenant + 10), 'Efectivo', 'none', 'subtotal', 0, 0, amount, amount, currency,
    created, accepted, case when accepted is not null then pg_temp.fid(tenant - 9) end, delivered,
    case when delivered is not null then pg_temp.fid(tenant - 9) end, estimate, source, checkout, payment
  );
$$;

-- Events on the 23-hour DST day are included by their local event date.
select pg_temp.add_order(101, 10, 'completed', 2000, 'ARS', '2026-03-08 05:00+00', '2026-03-08 05:15+00', '2026-03-08 05:35+00', checkout => 'online', payment => 'approved');
select pg_temp.add_order(102, 10, 'completed', 0, 'ARS', '2026-03-08 05:00+00', '2026-03-08 05:30+00', '2026-03-08 06:00+00');
select pg_temp.add_order(103, 10, 'completed', 0, 'USD', '2026-03-08 05:00+00', '2026-03-08 05:05+00', '2026-03-08 05:15+00', checkout => 'online', payment => 'approved');
select pg_temp.add_order(104, 10, 'completed', 1000, 'ARS', '2026-03-08 05:00+00', null, '2026-03-08 05:15+00');
select pg_temp.add_order(105, 10, 'completed', 1500, 'EUR', '2026-03-08 06:01+00', '2026-03-08 05:55+00', '2026-03-08 05:45+00', checkout => 'online', payment => 'approved');
select pg_temp.add_order(106, 10, 'accepted', 1200, 'ARS', '2026-03-08 05:00+00', '2026-03-08 05:10+00', null);
select pg_temp.add_order(107, 10, 'completed', 1111, 'ARS', '2026-03-08 04:00+00', '2026-03-08 04:30+00', '2026-03-08 05:05+00');
select pg_temp.add_order(108, 10, 'completed', 9900, 'ARS', '2026-03-08 05:00+00', '2026-03-08 05:04+00', '2026-03-08 05:08+00');
select pg_temp.add_order(109, 10, 'completed', 9800, 'ARS', '2026-03-08 05:00+00', '2026-03-08 05:12+00', '2026-03-08 05:15+00');
select pg_temp.add_order(110, 10, 'completed', 900, 'ARS', '2026-03-08 05:00+00', '2026-03-08 05:20+00', '2026-03-08 05:30+00');
select pg_temp.add_order(111, 10, 'cancelled', 6000, 'ARS', '2026-03-08 05:00+00', '2026-03-08 05:05+00', null);
select pg_temp.add_order(112, 11, 'completed', 7000, 'ARS', '2026-03-08 05:00+00', '2026-03-08 05:01+00', '2026-03-08 05:03+00');
select pg_temp.add_order(113, 10, 'completed', 0, 'CLP', '2026-03-08 05:00+00', '2026-03-08 05:00+00', '2026-03-08 05:10+00');
select pg_temp.add_order(114, 10, 'completed', 8000, 'ARS', '2026-03-08 05:00+00', '2026-03-08 05:03+00', '2026-03-08 05:04+00', source => 'menu');
select pg_temp.add_order(115, 10, 'completed', 1200, 'ARS', '2026-03-09 03:58+00', '2026-03-09 04:00+00', '2026-03-09 04:03+00');
set local app.order_mutation = 'on';
update orders set inventory_outcome = 'corrected' where id = pg_temp.fid(108);
update orders set inventory_outcome = 'returned' where id = pg_temp.fid(109);
update orders set replaces_order_id = pg_temp.fid(109), root_order_id = pg_temp.fid(109) where id = pg_temp.fid(110);

insert into private.payment_accounts(id, restaurant_id, provider_user_id, encrypted_credentials, expires_at, live_mode, is_current, active)
values
  (pg_temp.fid(90),pg_temp.fid(10),'report-live','irrelevant',now()+interval '1 day',true,true,true),
  (pg_temp.fid(91),pg_temp.fid(10),'report-sandbox','irrelevant',now()+interval '1 day',false,false,false);
insert into private.online_payment_attempts(id, order_id, restaurant_id, provider_payment_id, account_id)
select pg_temp.fid(n + 300), pg_temp.fid(n), pg_temp.fid(10), 'verified-' || n, pg_temp.fid(case when n = 105 then 91 else 90 end) from unnest(array[101,103,105]) n;
insert into private.online_payment_receipts(provider_payment_id, attempt_id, status, amount_cents, currency, provider_updated_at)
values
  ('verified-101', pg_temp.fid(401), 'approved', 2000, 'ARS', now()),
  ('verified-103', pg_temp.fid(403), 'approved', 0, 'USD', now()),
  ('verified-105', pg_temp.fid(405), 'approved', 1500, 'EUR', now());

select pg_temp.add_order(200, 10, 'accepted', 2000, 'ARS', now()-interval '3 hours', now()-interval '2 hours', null, 30, current_date);
select pg_temp.add_order(201, 10, 'generated', 2000, 'ARS', now()-interval '1 hour', null, null, 30);
select pg_temp.add_order(202, 10, 'accepted', 2000, 'ARS', now()-interval '3 hours', now()-interval '2 hours', null);
select pg_temp.add_order(203, 10, 'generated', 2000, 'ARS', now()-interval '1 hour', null, null, 31, checkout => 'online', payment => 'pending');
select pg_temp.add_order(204, 10, 'accepted', 2000, 'ARS', now()-interval '3 hours', now()-interval '2 hours', null, 31);
select pg_temp.add_order(205, 10, 'whatsapp_opened', 2000, 'ARS', now()-interval '3 hours', null, null, 31);
select pg_temp.add_order(206, 10, 'accepted', 2000, 'ARS', now()-interval '3 hours', now()-interval '2 hours', null, 30, source => 'menu');
select pg_temp.add_order(207, 11, 'accepted', 2000, 'ARS', now()-interval '3 hours', now()-interval '2 hours', null, 32);
update orders set expires_at = now() - interval '1 hour' where id = pg_temp.fid(205);

insert into order_items(id, restaurant_id, order_id, product_id, product_code_snapshot, product_name_snapshot,
  variant_attributes_snapshot, quantity, unit_price_cents, line_total_cents, base_subtotal_cents, pricing_mode_snapshot, pricing_breakdown_snapshot)
select pg_temp.fid(n + 500), pg_temp.fid(tenant), pg_temp.fid(n), pg_temp.fid(product), sku, name, '{}', 12, 100, 1200, 1200, 'unit', '{}'
from (values (200,10,50,'AGUA','Agua'), (202,10,50,'AGUA','Agua'), (204,10,51,'LIM','Limonada'),
  (205,10,51,'LIM','Limonada'), (111,10,51,'LIM','Limonada'), (109,10,50,'AGUA','Agua'), (207,11,52,'AGUA','Agua ajena')
) as lines(n, tenant, product, sku, name);
insert into private.shared_order_preparation_flags values (pg_temp.fid(10), true), (pg_temp.fid(11), false);
insert into private.shared_order_preparation_items(order_item_id, restaurant_id, state, revision, updated_at, updated_by)
select pg_temp.fid(n + 500), pg_temp.fid(tenant), state, 1, now(), pg_temp.fid(actor)
from (values (200,10,1,'shortage'), (202,10,1,'shortage'), (204,10,1,'prepared'), (205,10,1,'shortage'),
  (111,10,1,'shortage'), (109,10,1,'shortage'), (207,11,2,'shortage')) as marks(n,tenant,actor,state);

select set_config('request.jwt.claim.sub', pg_temp.fid(1)::text, true);
select set_config('request.jwt.claims', jsonb_build_object('sub',pg_temp.fid(1),'role','authenticated','aal','aal1')::text, true);
set local role authenticated;

create temporary table ops as select public.get_store_operations_report(pg_temp.fid(10), '2026-03-08','2026-03-08') as report;
select is(report->'acceptance', '{"eligible":7,"samples":6,"averageSeconds":800}'::jsonb,
  'acceptance timing uses acceptance date and comparable creation times') from ops;
select is(report->'delivery', '{"eligible":8,"samples":6,"averageSeconds":1150}'::jsonb,
  'delivery timing uses completion date, valid replacement and comparable times') from ops;
select is(report->'collection',
  '[{"currency":"ARS","amountCents":"2000","recorded":1,"unrecorded":3,"notApplicable":1},
    {"currency":"CLP","amountCents":null,"recorded":0,"unrecorded":0,"notApplicable":1},
    {"currency":"EUR","amountCents":null,"recorded":0,"unrecorded":1,"notApplicable":0},
    {"currency":"USD","amountCents":"0","recorded":1,"unrecorded":0,"notApplicable":0}]'::jsonb,
  'keeps currency separate and distinguishes measured zero, unrecorded receipts and no payable amount') from ops;
select is(public.get_store_operations_report(pg_temp.fid(10),'2026-03-09','2026-03-09') #>> '{delivery,samples}', '1',
  'the next local midnight belongs only to the next day across DST');
select is(public.get_store_operations_report(pg_temp.fid(10),'2026-02-01','2026-02-02')->'collection', '[]'::jsonb,
  'an empty period has no collection outcomes');
select throws_ok($$select public.get_store_operations_report(pg_temp.fid(10),'2026-03-09','2026-03-08')$$,
  '22023','DELIVERY_REPORT_RANGE_INVALID','range validation matches delivery report');
select throws_ok($$select public.get_store_operations_report(pg_temp.fid(11),'2026-03-08','2026-03-08')$$,
  '42501','DELIVERY_REPORT_FORBIDDEN','operations metrics are isolated to the current membership');
select throws_ok($$select public.get_store_operations_attention(pg_temp.fid(11))$$,
  '42501','DELIVERY_REPORT_FORBIDDEN','operational attention is isolated to the current membership');

create temporary table attention as select public.get_store_operations_attention(pg_temp.fid(10)) as report;
select is(report->'zones', jsonb_build_array(
  jsonb_build_object('id',pg_temp.fid(30),'name','Este','total',2,'withEstimate',1,'withoutEstimate',1),
  jsonb_build_object('id',pg_temp.fid(31),'name','Sur','total',1,'withEstimate',0,'withoutEstimate',1)
), 'groups actionable store deliveries by zone without pickups, unpaid, expired or menu orders') from attention;
select is(report->'shortages', '{"enabled":true,"orders":2,"lines":2,"products":[{"name":"Agua","sku":"AGUA","variant":{},"lines":2}]}'::jsonb,
  'counts marked lines, not quantities, and excludes terminal, resolved and foreign marks') from attention;
select ok(report::text not like '%confidencial%' and report::text not like '%+5491111111111%', 'new reports omit customer and address data') from attention;

reset role;
-- Report operations continue without stock, then repeat the same query with stock enforced.
set local app.order_mutation = 'on';
update public.restaurants set inventory_mode = 'enforced', inventory_activated_at = now(), inventory_business_policy = '{}' where id = pg_temp.fid(10);
set local role authenticated;
select is(public.get_store_operations_attention(pg_temp.fid(10)) #>> '{shortages,lines}', '2',
  'shortage counts are independent of inventory mode');
select set_config('request.jwt.claim.sub', pg_temp.fid(2)::text, true);
select set_config('request.jwt.claims', jsonb_build_object('sub',pg_temp.fid(2),'role','authenticated','aal','aal1')::text, true);
select is(public.get_store_operations_attention(pg_temp.fid(11)) #> '{shortages}',
  '{"enabled":false,"orders":0,"lines":0,"products":[]}'::jsonb,
  'disabled preparation exposes an explicit disabled state and hides stale marks');

reset role;
select * from finish();
rollback;
