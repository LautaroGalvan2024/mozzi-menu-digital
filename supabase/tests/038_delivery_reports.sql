begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('38380000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
grant execute on function pg_temp.fid(integer) to authenticated;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data)
select pg_temp.fid(n), 'report-' || n || '@example.test', now(), '{}'
from generate_series(1, 3) n;
insert into restaurants(id, name, trade_name, slug, status, whatsapp_phone_e164, order_prefix, timezone)
select pg_temp.fid(n), 'Mayorista de prueba', 'Mayorista de prueba', 'report-' || n,
  'active', '+5491111111111', 'TST', 'America/New_York' from generate_series(10, 11) n;
insert into restaurant_members(restaurant_id, user_id, role, status) values
  (pg_temp.fid(10), pg_temp.fid(1), 'order_manager', 'active'),
  (pg_temp.fid(11), pg_temp.fid(2), 'restaurant_admin', 'active');
insert into platform_user_roles(user_id, role, created_by)
values (pg_temp.fid(3), 'super_admin', pg_temp.fid(3));
insert into payment_methods(id, restaurant_id, code, name)
select pg_temp.fid(n+10), pg_temp.fid(n), 'cash', 'Efectivo' from generate_series(10, 11) n;
insert into delivery_zones(id, restaurant_id, name, delivery_fee_cents)
values (pg_temp.fid(30), pg_temp.fid(10), 'Zona de prueba', 0);
insert into categories(id, restaurant_id, name, slug)
values (pg_temp.fid(31), pg_temp.fid(10), 'Bebidas', 'bebidas');
insert into products(id, restaurant_id, category_id, code, name, base_price_cents) values
  (pg_temp.fid(32), pg_temp.fid(10), pg_temp.fid(31), 'CAJA', 'Caja', 100),
  (pg_temp.fid(33), pg_temp.fid(10), pg_temp.fid(31), 'LIM-12', 'Limonada', 100);

-- Supply fixed historical estimates at insertion; the live trigger normally captures the
-- estimate at checkout using the clock. Only this rollback-only fixture overrides it.
alter table orders disable trigger orders_capture_delivery_estimate;
create function pg_temp.add_order(n integer, tenant integer, order_state public.order_status,
    cents integer, currency text, delivered timestamptz, estimate date default null,
    checkout text default 'whatsapp', payment text default 'unpaid') returns void language sql as $$
  insert into orders(id, restaurant_id, display_number, idempotency_key, status,
    customer_name, customer_phone, fulfillment_type, delivery_zone_id, delivery_address,
    payment_method_id, payment_method_name_snapshot, payment_adjustment_type_snapshot,
    payment_adjustment_scope_snapshot, payment_adjustment_bps_snapshot, payment_adjustment_fixed_cents_snapshot,
    subtotal_cents, total_cents, currency_code, completed_at, completed_by, created_at,
    estimated_delivery_date, channel, checkout_mode, payment_status)
  values (pg_temp.fid(n), pg_temp.fid(tenant), 'QA-' || n, extensions.gen_random_uuid(), order_state,
    'Cliente ficticio', '+5491111111111',
    case when estimate is null then 'pickup' else 'delivery' end::public.fulfillment_type,
    case when estimate is not null then pg_temp.fid(30) end, case when estimate is not null then 'Calle prueba 100' end,
    pg_temp.fid(tenant+10), 'Efectivo', 'none', 'subtotal', 0, 0, cents, cents, currency,
    delivered, case when delivered is not null then pg_temp.fid(1) end, '2026-01-01 00:00+00',
    estimate, 'store', checkout, payment);
$$;
-- 8 March 2026 lasts 23 hours in New York. Include both boundaries and a different tenant.
select pg_temp.add_order(101, 10, 'completed', 10000, 'ARS', '2026-03-08 05:00+00');
select pg_temp.add_order(102, 10, 'completed',  9000, 'ARS', '2026-03-09 03:59:59+00');
select pg_temp.add_order(103, 10, 'completed',  1500, 'USD', '2026-03-08 07:00+00');
select pg_temp.add_order(104, 10, 'completed',  2100, 'ARS', '2026-03-08 04:59:59+00');
select pg_temp.add_order(105, 10, 'completed', 18000, 'ARS', '2026-03-09 04:00+00');
select pg_temp.add_order(106, 10, 'completed', 55000, 'ARS', '2026-03-08 14:00+00');
select pg_temp.add_order(107, 10, 'completed',  1000, 'ARS', '2026-03-08 12:00+00');
select pg_temp.add_order(108, 11, 'completed', 90000, 'ARS', '2026-03-08 12:00+00');
set local app.order_mutation = 'on';
update orders set inventory_outcome = 'returned' where id = pg_temp.fid(101);
update orders set inventory_outcome = 'corrected' where id = pg_temp.fid(106);
update orders set replaces_order_id = pg_temp.fid(101), root_order_id = pg_temp.fid(101) where id = pg_temp.fid(102);

insert into order_items(restaurant_id, order_id, product_id, product_code_snapshot, product_name_snapshot,
  variant_attributes_snapshot, quantity, unit_price_cents, line_total_cents, base_subtotal_cents,
  pricing_mode_snapshot, pricing_breakdown_snapshot)
select pg_temp.fid(10), pg_temp.fid(n), pg_temp.fid(case when sku='CAJA' then 32 else 33 end),
  sku, name, variant::jsonb, units, 100, units*100, units*100,'unit','{}'
from (values (101,'CAJA','Caja', '{}', 50), (106,'CAJA','Caja','{}', 40),
  (102,'CAJA','Caja', '{}', 6), (107,'CAJA','Caja','{}', 2),
  (103,'LIM-12','Limonada', '{"Presentación":"12 botellas"}',4)) lines(n,sku,name,variant,units);

select pg_temp.add_order(200, 10, 'accepted', 2000, 'ARS', null, (now() at time zone 'America/New_York')::date - 1);
select pg_temp.add_order(201, 10, 'generated', 2000, 'ARS', null, (now() at time zone 'America/New_York')::date);
select pg_temp.add_order(202, 10, 'accepted', 2000, 'ARS', null, (now() at time zone 'America/New_York')::date + 1);
select pg_temp.add_order(n, 10, 'accepted', 2000, 'ARS', null) from generate_series(210, 220) n;
select pg_temp.add_order(230, 10, 'generated', 2000, 'ARS', null, null, 'online', 'pending');
select pg_temp.add_order(231, 10, 'generated', 2000, 'ARS', null, null, 'online', 'approved');
select pg_temp.add_order(232, 10, 'cancelled', 2000, 'ARS', null);
select pg_temp.add_order(233, 11, 'accepted', 2000, 'ARS', null);
select pg_temp.add_order(234, 10, 'whatsapp_opened', 2000, 'ARS', null);
update orders set expires_at=now() - interval '1 hour' where id=pg_temp.fid(234);

select set_config('request.jwt.claim.sub',pg_temp.fid(1)::text,true);
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.fid(1),'role','authenticated','aal','aal1')::text,true);
set local role authenticated;
create temporary table daily as select public.get_delivery_report(pg_temp.fid(10), '2026-03-08','2026-03-08') as report;
select is(report #>> '{current,deliveries}', '3', 'counts eligible deliveries with no stock, including only the valid replacement') from daily;
select is(report #> '{current,amounts}', '[{"currency":"ARS","amountCents":"10000","deliveries":2},{"currency":"USD","amountCents":"1500","deliveries":1}]'::jsonb,
  'money and ticket denominators stay in their original currencies') from daily;
select is(report #>> '{previous,amounts,0,amountCents}', '2100', 'last second before local midnight belongs to the previous period') from daily;
select is(report ->> 'previousFrom', '2026-03-07', 'comparison has equal local calendar length across DST') from daily;
select is(report #>> '{series,0,amountCents}', '10000', 'series uses the identical eligible orders') from daily;
select is(report #>> '{products,0,units}', '8', 'ranking excludes returned and corrected lines') from daily;
select is(report #>> '{products,1,variant,Presentación}', '12 botellas', 'preserves historical variant') from daily;
select is(report #>> '{products,1,sku}', 'LIM-12', 'preserves historical SKU') from daily;
select is(public.get_delivery_report(pg_temp.fid(10),'2026-03-09','2026-03-09') #>> '{current,amounts,0,amountCents}', '18000', 'exclusive local end belongs to next day after DST');
with empty_period as (select public.get_delivery_report(pg_temp.fid(10),'2026-02-01','2026-02-02') r)
select ok(r #>> '{current,deliveries}'='0' and r->'series'='[]'::jsonb and r->'products'='[]'::jsonb, 'empty period has empty charts') from empty_period;
select is(public.get_delivery_report(pg_temp.fid(10),'2026-03-01','2026-04-01')->>'bucket','week','long ranges group by weeks');
select throws_ok($$select public.get_delivery_report(pg_temp.fid(10),'2026-03-09','2026-03-08')$$,'22023','DELIVERY_REPORT_RANGE_INVALID','inverted range rejected');
select throws_ok($$select public.get_delivery_report(pg_temp.fid(10),'2025-01-01','2026-01-03')$$,'22023','DELIVERY_REPORT_RANGE_INVALID','oversized range rejected');
select is(public.get_delivery_attention(pg_temp.fid(10),'today',0)#>>'{rows,0,number}','QA-200','past estimates sort before estimates for today');
select is(public.get_delivery_attention(pg_temp.fid(10),'today',0)->>'count','2','today includes actionable unaccepted and accepted orders');
select is(public.get_delivery_attention(pg_temp.fid(10),'upcoming',0)#>>'{rows,0,number}','QA-202','future estimates stay separate');
select is(public.get_delivery_attention(pg_temp.fid(10),'undated',0)->>'count','12','undated excludes unpaid online, expired, terminal and foreign orders');
select is(jsonb_array_length(public.get_delivery_attention(pg_temp.fid(10),'undated',0)->'rows'),10,'first page is bounded');
select is(jsonb_array_length(public.get_delivery_attention(pg_temp.fid(10),'undated',10)->'rows'),2,'second page contains the remaining orders');
select throws_ok($$select public.get_delivery_attention(pg_temp.fid(10),'invalid',0)$$,'22023','DELIVERY_ATTENTION_PAGE_INVALID','invalid group rejected');
select throws_ok($$select public.get_delivery_report(pg_temp.fid(11),'2026-03-08','2026-03-08')$$,'42501','DELIVERY_REPORT_FORBIDDEN','order manager cannot report on another commerce');
select throws_ok($$select public.get_delivery_attention(pg_temp.fid(11),'today',0)$$,'42501','DELIVERY_REPORT_FORBIDDEN','order manager cannot inspect foreign pending orders');
select set_config('request.jwt.claim.sub',pg_temp.fid(2)::text,true);
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.fid(2),'role','authenticated','aal','aal1')::text,true);
select is(public.get_delivery_report(pg_temp.fid(11),'2026-03-08','2026-03-08') #>> '{current,deliveries}','1','restaurant admin sees its own deliveries');
select set_config('request.jwt.claim.sub',pg_temp.fid(3)::text,true);
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.fid(3),'role','authenticated','aal','aal1')::text,true);
select throws_ok($$select public.get_delivery_report(pg_temp.fid(10),'2026-03-08','2026-03-08')$$,'42501','DELIVERY_REPORT_FORBIDDEN','platform role requires AAL2');
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.fid(3),'role','authenticated','aal','aal2')::text,true);
select is(public.get_delivery_report(pg_temp.fid(10),'2026-03-08','2026-03-08') #>> '{current,deliveries}','3','super admin with AAL2 can inspect selected commerce');
reset role;
select * from finish();
rollback;
