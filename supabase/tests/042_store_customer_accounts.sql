begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.sid(n integer) returns uuid language sql immutable as $$
  select ('42000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.account(action text, session_key text default 'a', extra jsonb default '{}', store text default 'store-10')
returns jsonb language sql as $$
  select public.store_account(action, store, extra || case when session_key is null then '{}'::jsonb
    else jsonb_build_object('sessionHash', repeat(session_key, 64)) end)
$$;
create function pg_temp.line(product integer, quantity integer) returns jsonb language sql immutable as $$
  select jsonb_build_object('productId', pg_temp.sid(product), 'quantity', quantity, 'optionIds', '[]'::jsonb)
$$;
create function pg_temp.challenge(ip integer, recipient integer, code integer) returns jsonb language sql immutable as $$
  select jsonb_build_object('ipHash',repeat(md5('ip-' || ip),2), 'emailHash',repeat(md5('email-' || recipient),2),
    'codeHash',repeat(md5('code-' || code),2))
$$;
-- Each synthetic challenge models a fresh email verification after cooldown.
create function pg_temp.verify_buyer(token text, identity jsonb, store text default 'store-10')
returns jsonb language plpgsql as $$
declare challenge jsonb := pg_temp.challenge(500,500+ascii(token),ascii(token));
begin
  perform pg_temp.account('sendCode',null,challenge,store);
  return pg_temp.account('verifyCode',token,challenge || identity,store);
end $$;
create function pg_temp.purchase_request(n integer, token text default null, tenant integer default 10)
returns jsonb language sql as $$
  select jsonb_build_object('restaurantSlug', 'store-' || tenant, 'checkoutMode', 'whatsapp', 'channel', 'store',
    'idempotencyKey', pg_temp.sid(n), 'customer', jsonb_build_object('phone', '+5491111111111', 'name', 'Synthetic Customer'),
    'paymentMethodId', pg_temp.sid(tenant + 10), 'fulfillment', '{"type":"pickup"}'::jsonb,
    'items', jsonb_build_array(pg_temp.line(tenant + 30, 2) || '{"notes":"private note"}'::jsonb),
    'recoveryTokenHash', repeat('e', 64), 'recoveryExpiresAt', clock_timestamp() + interval '30 minutes')
    || case when token is null then '{}'::jsonb else jsonb_build_object('customerSessionHash', repeat(token, 64)) end
$$;
create function pg_temp.checkout(n integer, token text default null) returns jsonb language sql as $$
  select public.create_order_transaction(pg_temp.purchase_request(n, token), repeat('1',64), repeat('2',64), repeat('3',64))
$$;
grant execute on function pg_temp.sid(integer), pg_temp.account(text,text,jsonb,text), pg_temp.line(integer,integer),
  pg_temp.challenge(integer,integer,integer), pg_temp.verify_buyer(text,jsonb,text),
  pg_temp.purchase_request(integer,text,integer), pg_temp.checkout(integer,text) to service_role, authenticated;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  select pg_temp.sid(n), 'store-account-' || n || '@example.test', now(), '{}' from generate_series(1, 4) n;
insert into public.restaurants (id, name, trade_name, slug, status, whatsapp_phone_e164, order_prefix, store_enabled)
  select pg_temp.sid(n), 'Store', 'Store', 'store-' || n, 'active', '+5491111111111', 'STO', true
  from generate_series(10, 11) n;
insert into public.restaurant_members (restaurant_id, user_id, role, status) values
  (pg_temp.sid(10), pg_temp.sid(1), 'restaurant_admin', 'active'),
  (pg_temp.sid(10), pg_temp.sid(2), 'order_manager', 'active'),
  (pg_temp.sid(11), pg_temp.sid(3), 'restaurant_admin', 'active'),
  (pg_temp.sid(10), pg_temp.sid(4), 'restaurant_admin', 'suspended');
insert into public.payment_methods (id, restaurant_id, code, name)
  select pg_temp.sid(n + 10), pg_temp.sid(n), 'cash', 'Cash' from generate_series(10, 11) n;
insert into public.categories (id, restaurant_id, name, slug)
  select pg_temp.sid(n + 20), pg_temp.sid(n), 'Category', 'category' from generate_series(10, 11) n;
insert into public.products (id, restaurant_id, category_id, code, name, base_price_cents)
  select pg_temp.sid(n + 30), pg_temp.sid(n), pg_temp.sid(n + 20), 'SKU', 'Product', 1000 from generate_series(10, 11) n;
insert into public.products (id, restaurant_id, category_id, code, name, base_price_cents)
  values (pg_temp.sid(42), pg_temp.sid(10), pg_temp.sid(30), 'EXTRA', 'Another product', 500);
insert into private.commerce_workflow_flags (restaurant_id, store_repeat) values (pg_temp.sid(10), true);

select ok(not has_table_privilege('authenticated', 'private.store_customers', 'select'), 'staff cannot read buyer identities');
select ok(not has_table_privilege('anon', 'private.store_customer_orders', 'select'), 'anonymous clients cannot enumerate history');
select ok(not has_table_privilege('service_role', 'private.store_customer_sessions', 'select'), 'Edge accesses sessions only via RPC');
select ok(not has_table_privilege('service_role','private.store_email_codes','select')
  and not has_table_privilege('authenticated','private.store_email_codes','select')
  and not has_table_privilege('anon','private.store_email_codes','select'), 'only the RPC can read code digests');
select ok(not has_function_privilege('service_role','private.store_email_code(uuid,jsonb,boolean)','execute')
  and not has_function_privilege('anon','public.store_account(text,text,jsonb)','execute'),
  'direct calls cannot bypass tenant or service checks');
select ok(not has_function_privilege('service_role', 'private.create_commerce_order_before_account(jsonb,text,text,text)', 'execute'),
  'no direct bypass of checkout identity checks');
select is(public.get_store_account_enabled('store-10'), false, 'existing pilot does not enable accounts');
select is(public.get_store_account_enabled('store-11'), false, 'absent flag means disabled');
select is(public.get_store_account_enabled('unknown'), false, 'unknown tenant exposes no feature');
select throws_ok($$select pg_temp.account('login','a','{"email":"buyer@example.test"}')$$,
  '22023', 'STORE_ACCOUNT_DISABLED', 'disabled store refuses customer sessions');
select throws_ok($$select pg_temp.account('sendCode',null,pg_temp.challenge(1,1,1))$$,
  '22023','STORE_ACCOUNT_DISABLED','disabled store cannot issue email codes');
select throws_ok($$select pg_temp.checkout(101,'a')$$,
  '22023', 'STORE_ACCOUNT_DISABLED', 'disabled store refuses authenticated checkout');
select lives_ok($$select pg_temp.checkout(101)$$, 'guest purchase remains available');

set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.sid(2)::text,true);
select throws_ok($$select public.set_store_account_enabled('store-10',true)$$,
  '42501','STORE_ACCOUNT_FORBIDDEN','order manager may not activate');
select set_config('request.jwt.claim.sub',pg_temp.sid(4)::text,true);
select throws_ok($$select public.set_store_account_enabled('store-10',true)$$,
  '42501','STORE_ACCOUNT_FORBIDDEN','suspended administrator may not activate');
select set_config('request.jwt.claim.sub',pg_temp.sid(3)::text,true);
select throws_ok($$select public.set_store_account_enabled('store-10',true)$$,
  '42501','STORE_ACCOUNT_FORBIDDEN','administrator of a different store may not activate');
select is(public.set_store_account_enabled('store-11',true),true,'second store can opt in independently');
select set_config('request.jwt.claim.sub',pg_temp.sid(1)::text,true);
select is(public.set_store_account_enabled('store-10',true),true,'local administrator can activate');
select is(public.get_store_repeat_enabled('store-10'),true,'activation preserves independent repeat pilot');
select is(public.get_store_account_enabled('store-10'),true,'store becomes visible');
select throws_ok($$select public.store_account('me','store-10','{}')$$,
  '42501', 'permission denied for function store_account', 'staff session cannot impersonate a buyer');
reset role;

set local role service_role;
select throws_ok($$select pg_temp.account('sendCode',null,pg_temp.challenge(1,1,1) - 'codeHash')$$,
  '22023','STORE_ACCOUNT_INVALID','code digest required');
select throws_ok($$select pg_temp.account('verifyCode',null,pg_temp.challenge(1,1,1) || '{"emailHash":"x"}')$$,
  '22023','STORE_ACCOUNT_INVALID','recipient digest required');
select is(pg_temp.account('sendCode',null,pg_temp.challenge(1,1,1)), '{"allowed":true}'::jsonb,'first code request allowed');
select is(pg_temp.account('sendCode',null,pg_temp.challenge(2,1,2),'store-11'), '{"allowed":false}'::jsonb,
  'one-minute email cooldown spans stores and IPs');
select is(pg_temp.account('verifyCode',null,pg_temp.challenge(1,1,1),'store-11'),
  '{"allowed":true,"verified":false}'::jsonb,'code cannot be used at another store');
select is(pg_temp.account('verifyCode',null,pg_temp.challenge(1,2,1)),
  '{"allowed":true,"verified":false}'::jsonb,'code cannot be used by another recipient');
select throws_ok($$select pg_temp.account('me','1')$$,'22023','STORE_SESSION_INVALID','no session before verified login');
select is(pg_temp.account('verifyCode','1',pg_temp.challenge(1,1,1) || '{"email":"code1@example.test"}')#>>'{profile,email}',
  'code1@example.test','verification issues the session under the same lock');
select is(pg_temp.account('me','1')#>>'{profile,email}','code1@example.test','successful verification created a usable session');
select is(pg_temp.account('verifyCode',null,pg_temp.challenge(1,1,1)),
  '{"allowed":true,"verified":false}'::jsonb,'consumed code is not replayable');
select is(pg_temp.account('sendCode',null,pg_temp.challenge(1,3,1)), '{"allowed":true}'::jsonb,'issue another code');
select is((select count(*) from generate_series(1,5) i where pg_temp.account('verifyCode',null,pg_temp.challenge(i,3,i+1))
  = '{"allowed":true,"verified":false}'::jsonb),5::bigint,'each rejected code consumes a persistent attempt');
select is(pg_temp.account('verifyCode',null,pg_temp.challenge(1,3,1)),
  '{"allowed":false,"verified":false}'::jsonb,'even the correct code fails after five wrong attempts');
select is((select count(*) from generate_series(1,11) i
  where pg_temp.account('verifyCode',null,pg_temp.challenge(i,4,1))->>'allowed' = 'true'),
  10::bigint, 'only ten verifications per email in ten minutes');
select is((select count(*) from generate_series(1,61) i
  where pg_temp.account('verifyCode',null,pg_temp.challenge(99,100+i,1))->>'allowed' = 'true'),
  60::bigint,'only sixty checks per IP per ten minutes');
select is((select count(*) from generate_series(1,21) i
  where pg_temp.account('sendCode',null,pg_temp.challenge(99,100+i,1))->>'allowed' = 'true'),
  20::bigint,'only twenty sends per IP per hour');
reset role;
select ok((select expires_at between clock_timestamp() + interval '9 minutes' and clock_timestamp() + interval '10 minutes'
  from private.store_email_codes where email_hash = pg_temp.challenge(1,3,1)->>'emailHash'),
  'code validity is ten minutes');
update private.store_code_limits set started_at = now() - interval '61 seconds'
  where bucket = 'send-email' and key_hash = pg_temp.challenge(1,3,1)->>'emailHash';
select is(pg_temp.account('sendCode',null,pg_temp.challenge(1,3,2)), '{"allowed":true}'::jsonb,'resend after cooldown');
select is(pg_temp.account('verifyCode',null,pg_temp.challenge(1,3,1)),
  '{"allowed":true,"verified":false}'::jsonb,'resend replaces the previous code');
select is(pg_temp.account('verifyCode','2',pg_temp.challenge(1,3,2) || '{"email":"code2@example.test"}')->>'verified',
  'true','replacement has its own attempts');
update private.store_email_codes set expires_at = clock_timestamp() - interval '1 second'
  where email_hash = pg_temp.challenge(99,101,1)->>'emailHash';
select is(pg_temp.account('verifyCode',null,pg_temp.challenge(1,101,1)),
  '{"allowed":true,"verified":false}'::jsonb,'expired code cannot be used');
update private.store_code_limits set started_at = now() - interval '61 seconds'
  where bucket = 'send-email' and key_hash = pg_temp.challenge(1,3,1)->>'emailHash';
update private.store_code_limits set hits = 5
  where bucket = 'send-hour' and key_hash = pg_temp.challenge(1,3,1)->>'emailHash';
select is(pg_temp.account('sendCode',null,pg_temp.challenge(2,3,3),'store-11'),
  '{"allowed":false}'::jsonb,'hourly recipient cap spans stores');
update private.store_code_limits set hits = 249 where bucket = 'send-day';
select is(pg_temp.account('sendCode',null,pg_temp.challenge(9,9,9)), '{"allowed":true}'::jsonb,'last daily slot accepted');
select is(pg_temp.account('sendCode',null,pg_temp.challenge(10,10,1),'store-11'),
  '{"allowed":false}'::jsonb,'shared delivery cap is 250 per day across stores');
select is(pg_temp.account('verifyCode',null,pg_temp.challenge(10,10,1),'store-11'),
  '{"allowed":true,"verified":false}'::jsonb,'denied send does not persist a usable code');
select is((select count(*) from private.store_customers),2::bigint,'only successful verifications create accounts');
select is((select count(*) from private.store_customer_sessions),2::bigint,'failed attempts and retries create no sessions');
-- Isolate subsequent fixture creation from the global-limit boundary test.
update private.store_code_limits set hits=1 where bucket='send-day';

set local role service_role;
select throws_ok($$select pg_temp.account('login','a','{"email":"buyer@example.test"}')$$,
  '22023','STORE_ACCOUNT_INVALID','service cannot independently mint sessions');
select throws_ok($$select pg_temp.verify_buyer('a','{"phone":"+5491111111111"}')$$,
  '22023','STORE_ACCOUNT_INVALID','checkout phone cannot be a login identity');
select throws_ok($$select pg_temp.verify_buyer('a','{"email":"buyer"}')$$,
  '22023','STORE_ACCOUNT_INVALID','invalid email is rejected');
create temporary table accounts as
  select pg_temp.verify_buyer('a','{"email":" BUYER@Example.TEST "}') buyer,
         pg_temp.verify_buyer('b','{"email":"other@example.test"}') another,
         pg_temp.verify_buyer('c','{"email":"buyer@example.test"}','store-11') foreign_buyer;
select ok((select buyer#>>'{profile,id}' <> foreign_buyer#>>'{profile,id}' and (buyer->>'expiresAt')::timestamptz > now()
  and not buyer ? 'sessionHash' from accounts),'same email in different stores has independent profiles');
select ok((select buyer#>>'{profile,email}' = 'buyer@example.test' and not (buyer->'profile' ? 'phone') from accounts),
  'identity is a normalized email, never a phone number');
select throws_ok($$select pg_temp.account('me','c')$$,'22023','STORE_SESSION_INVALID','session cannot cross tenants');
select throws_ok($$select pg_temp.account('me',null)$$,'22023','STORE_SESSION_INVALID','session cannot be omitted');
select is(pg_temp.account('profile','a','{"firstName":"Synthetic","lastName":"Customer"}')#>>'{profile,lastName}',
  'Customer','profile values are persisted');
select is(pg_temp.account('me')#>>'{profile,firstName}', 'Synthetic','active buyer can read the profile');
select is(pg_temp.account('history')->'orders','[]'::jsonb,'login does not recover older purchases');

create temporary table guest as
  select jsonb_build_object('actionId', pg_temp.checkout(102)#>>'{order,actionId}', 'recoveryTokenHash', repeat('e',64)) proof;
select is(pg_temp.account('proof',null,(select proof from guest))->>'customerName',null::text,
  'guest proof does not disclose the name');
select is(pg_temp.account('proof','a',(select proof from guest))->>'customerName','Synthetic Customer',
  'verified buyer with the original guest proof can confirm their submitted name');
select ok(not (pg_temp.account('proof','a',(select proof from guest)) ?| array['phone','email','maskedPhone']),
  'order proof contains no phone, mask or email');
select throws_ok($$select pg_temp.account('claim',null,(select proof from guest))$$,
  '22023','STORE_SESSION_INVALID','guest proof alone cannot claim without a verified session');
select throws_ok($$select pg_temp.account('claim','a',(select proof - 'recoveryTokenHash' from guest))$$,
  '22023','STORE_ORDER_UNAVAILABLE','action ID is insufficient');
select throws_ok($$select pg_temp.account('claim','a',(select proof || jsonb_build_object('recoveryTokenHash',repeat('3',64)) from guest))$$,
  '22023','STORE_ORDER_UNAVAILABLE','WhatsApp telemetry token is insufficient');
select throws_ok($$select pg_temp.account('claim','c',(select proof from guest),'store-11')$$,
  '22023','STORE_ORDER_UNAVAILABLE','same verified email in another store cannot claim');
select is(pg_temp.account('claim','a',(select proof from guest)), '{"ok":true}'::jsonb, 'valid guest proof links order');
select is(pg_temp.account('claim','a',(select proof from guest)), '{"ok":true}'::jsonb, 'claim retry is idempotent');
select throws_ok($$select pg_temp.account('claim','b',(select proof from guest))$$,
  '22023','STORE_ORDER_UNAVAILABLE','a different account cannot take over a claimed order');
select is(pg_temp.account('proof','b',(select proof from guest))->>'customerName',null::text,
  'another account cannot see the owner name on a claimed order');
select is(pg_temp.account('proof','a',(select proof from guest))->>'customerName','Synthetic Customer',
  'owner retains access to the submitted name within the proof window');
select is(pg_temp.account('proof',null,(select proof from guest))->>'claimed','true','claimed proof is recognized');
select is(jsonb_array_length(pg_temp.account('history')->'orders'),1,'only the claimed purchase is linked');
select is(pg_temp.checkout(102)->>'idempotentReplay','true','later claim leaves guest checkout replayable');
select throws_ok($$select pg_temp.checkout(102,'a')$$,'22023','IDEMPOTENCY_CONFLICT','guest attempt cannot become signed in on replay');
select throws_ok($$select pg_temp.checkout(103,'f')$$,'22023','STORE_SESSION_INVALID','expired or unknown session is refused');
select is(pg_temp.checkout(103,'a')->>'idempotentReplay','false','customer order created after failed checks');
select is(pg_temp.checkout(103,'a')->>'idempotentReplay','true','checkout retry is idempotent');
select throws_ok($$select pg_temp.checkout(103,'b')$$,'22023','IDEMPOTENCY_CONFLICT',
  'a different session using the same checkout phone cannot replay this buyer order');
select throws_ok($$select pg_temp.checkout(103)$$,'22023','IDEMPOTENCY_CONFLICT','signed checkout cannot replay as guest');
select is(pg_temp.verify_buyer('d','{"email":"buyer@example.test"}')#>>'{profile,firstName}', 'Synthetic',
  're-authenticating preserves profile and account');
select is(pg_temp.checkout(103,'d')->>'idempotentReplay','true','fresh session for same account can recover attempt');
select is(jsonb_array_length(pg_temp.account('history')->'orders'),2,'auto-link occurs exactly once');
select is(pg_temp.account('history','b')->'orders','[]'::jsonb,'different buyer cannot read history');
select ok(pg_temp.account('history')::text not like '%private note%' and pg_temp.account('history')::text not like '%5491111111111%'
  and pg_temp.account('history')::text not like '%buyer@example.test%', 'notes, phone and email are excluded');
select throws_ok($$select pg_temp.account('source','b',(select proof - 'recoveryTokenHash' from guest))$$,
  '22023','STORE_ORDER_UNAVAILABLE','source requires purchaser ownership');
select is(pg_temp.account('source','a',(select proof - 'recoveryTokenHash' from guest))->'stockCaps','[]'::jsonb,
  'stock disabled does not turn into zero stock');
reset role;

-- Replay issues a second token, but MUST NOT extend the original order deadline.
select set_config('app.order_mutation','on',true);
update public.orders set created_at = now() - interval '30 minutes' where idempotency_key = pg_temp.sid(101);
create temporary table expired as
  select jsonb_build_object('actionId', public.create_order_transaction(pg_temp.purchase_request(101) ||
    jsonb_build_object('recoveryTokenHash', repeat('4',64)), repeat('1',64),repeat('2',64),repeat('3',64))#>>'{order,actionId}',
    'recoveryTokenHash', repeat('4',64)) proof;
select throws_ok($$select pg_temp.account('claim','a',(select proof from expired))$$,
  '22023','STORE_ORDER_UNAVAILABLE','order age overrides fresh recovery token');
select is((select count(*) from private.store_customer_orders),2::bigint,'no implicit linkage of previous guest order');
-- Reordering a saved purchase next week must not rely on the temporary receipt.
update public.orders set created_at = now() - interval '7 days' where idempotency_key = pg_temp.sid(102);
delete from private.order_confirmation_recovery_tokens
  where order_id = (select id from public.orders where idempotency_key = pg_temp.sid(102));
select throws_ok($$select pg_temp.account('proof',null,(select proof from guest))$$,
  '22023','STORE_ORDER_UNAVAILABLE','temporary access is gone after a week');
select ok(exists (
  select 1 from jsonb_array_elements(pg_temp.account('history')->'orders') o
    where o->>'actionId' = (select proof->>'actionId' from guest)
), 'saved order remains in history a week later');
select is(pg_temp.account('source','a',(select proof - 'recoveryTokenHash' from guest))->>'actionId',
  (select proof->>'actionId' from guest),'buyer can reorder next week without a recovery token');
update private.store_customer_sessions set expires_at = now() - interval '1 second' where token_hash = repeat('d',64);
select throws_ok($$select pg_temp.account('history','d')$$,'22023','STORE_SESSION_INVALID','expired session cannot read history');

-- If the private history write fails, the whole checkout must roll back.
create function pg_temp.fail_store_link() returns trigger language plpgsql as $$
begin raise exception 'SYNTHETIC_LINK_FAILURE'; end $$;
create trigger store_atomic_failure before insert on private.store_customer_orders
  for each row execute function pg_temp.fail_store_link();
select throws_ok($$select pg_temp.checkout(104,'a')$$,'P0001','SYNTHETIC_LINK_FAILURE','checkout propagates link failures');
drop trigger store_atomic_failure on private.store_customer_orders;
select ok(not exists(select 1 from public.orders where idempotency_key = pg_temp.sid(104))
  and not exists(select 1 from private.order_request_receipts where idempotency_key = pg_temp.sid(104)),
  'no orphaned order or consumed idempotency key on link failure');

set local role service_role;
create temporary table habit_draft as select jsonb_build_object(
  'createKey', pg_temp.sid(301), 'name', 'Weekly', 'items', jsonb_build_array(pg_temp.line(40,3))) body;
select throws_ok($$select pg_temp.account('saveHabit','a',(select body - 'createKey' from habit_draft))$$,
  '22023','STORE_ACCOUNT_INVALID','creating a habit requires a draft key');
select throws_ok($$select pg_temp.account('saveHabit','a',(select body || '{"version":1}' from habit_draft))$$,
  '22023','STORE_ACCOUNT_INVALID','creation cannot include an edit version');
select is(pg_temp.account('saveHabit','a',(select body from habit_draft)),
  '{"ok":true}'::jsonb, 'create named habit');
select is(pg_temp.account('saveHabit','a',(select body from habit_draft)),
  '{"ok":true}'::jsonb, 'retrying a lost response succeeds');
select is(jsonb_array_length(pg_temp.account('history')->'habits'),1,'retry creates no second habit');
select throws_ok($$select pg_temp.account('saveHabit','a',(select body || '{"name":"Different"}' from habit_draft))$$,
  '22023','STORE_HABIT_CONFLICT','same key cannot silently accept another name');
select throws_ok($$select pg_temp.account('saveHabit','a',(select body || jsonb_build_object(
  'items',jsonb_build_array(pg_temp.line(40,4))) from habit_draft))$$,
  '22023','STORE_HABIT_CONFLICT','same key cannot silently accept other products or quantities');
create temporary table saved_habit as select pg_temp.account('history')#>'{habits,0}' h;
select ok((select not (h ?| array['createKey','createHash']) and h->>'version' = '1' from saved_habit),
  'retry leaves version unchanged and history hides deduplication fields');
select throws_ok($$select pg_temp.account('saveHabit','a',(select h || jsonb_build_object('createKey',pg_temp.sid(301)) from saved_habit))$$,
  '22023','STORE_ACCOUNT_INVALID','edits may not carry creation keys');
select is((select h#>>'{items,0,lineTotalCents}' from saved_habit),'3000','list total comes from server pricing');
select is(pg_temp.account('saveHabit','a',jsonb_build_object('createKey',pg_temp.sid(302),'name','Daily','items',jsonb_build_array(pg_temp.line(42,1)))),
  '{"ok":true}'::jsonb, 'second habit is independent');
select is(jsonb_array_length(pg_temp.account('history')->'habits'),2,'both lists present');
select is(pg_temp.account('history','b')->'habits','[]'::jsonb,'no other buyer lists');
select is(pg_temp.account('saveHabit','b',(select body from habit_draft)),
  '{"ok":true}'::jsonb, 'same key is independent for a different customer');
select is(jsonb_array_length(pg_temp.account('history','b')->'habits'),1,'second buyer receives a separate habit');
select is((select count(pg_temp.account('saveHabit','b',body || jsonb_build_object('createKey',pg_temp.sid(n))))
  from habit_draft cross join generate_series(400,408) n),9::bigint,'buyer may create ten habits including first');
select throws_ok($$select pg_temp.account('saveHabit','b',(select body || jsonb_build_object('createKey',pg_temp.sid(409)) from habit_draft))$$,
  '22023','STORE_HABIT_LIMIT','eleventh unique habit rejected');
select is(pg_temp.account('saveHabit','b',(select body from habit_draft)),'{"ok":true}'::jsonb,'idempotent replay works at capacity');
select is(jsonb_array_length(pg_temp.account('history','b')->'habits'),10,'no duplicate or over-limit history');
select is(pg_temp.account('deleteHabit','b',pg_temp.account('history','b')#>'{habits,0}'),'{"ok":true}'::jsonb,
  'buyer can free one slot');
select is(pg_temp.account('saveHabit','b',(select body || jsonb_build_object('createKey',pg_temp.sid(409)) from habit_draft)),
  '{"ok":true}'::jsonb,'a deleted habit frees its slot');
select is(pg_temp.account('saveHabit','c',(select body || jsonb_build_object('items',jsonb_build_array(pg_temp.line(41,2)))
  from habit_draft),'store-11'),'{"ok":true}'::jsonb, 'same draft key is independent in another store');
select throws_ok($$select pg_temp.account('source','b',jsonb_build_object('habitId',(select h->>'id' from saved_habit)))$$,
  '22023','STORE_HABIT_UNAVAILABLE','no source from another buyer');
select throws_ok($$select pg_temp.account('deleteHabit','b',(select h from saved_habit))$$,
  '22023','STORE_HABIT_UNAVAILABLE','another buyer cannot remove a list');
select throws_ok($$select pg_temp.account('saveHabit','c',(select h from saved_habit),'store-11')$$,
  '22023','STORE_HABIT_UNAVAILABLE','matching email in another store cannot change list');
select throws_ok($$select pg_temp.account('saveHabit','a',jsonb_build_object('createKey',pg_temp.sid(303),'name','Bad','items',jsonb_build_array(pg_temp.line(41,1))))$$,
  '22023','STORE_HABIT_UNAVAILABLE','cannot save products of another store');
select throws_ok($$select pg_temp.account('saveHabit','a',jsonb_build_object('createKey',pg_temp.sid(303),'name','Bad','items',jsonb_build_array(
  pg_temp.line(40,1) || jsonb_build_object('optionIds',jsonb_build_array(pg_temp.sid(999))))))$$,
  '22023','STORE_HABIT_UNAVAILABLE','cannot attach unrelated options');
select throws_ok($$select pg_temp.account('saveHabit','a',jsonb_build_object('createKey',pg_temp.sid(303),'name','Big','items',
  jsonb_build_array(pg_temp.line(40,100),pg_temp.line(42,1))))$$,
  '22023','ORDER_CAPACITY_EXCEEDED','101 units rejected by default');
select throws_ok($$select pg_temp.account('saveHabit','a',jsonb_build_object('createKey',pg_temp.sid(303),'name','Big','items',
  (select jsonb_agg(pg_temp.line(40,1)) from generate_series(1,101))))$$,
  '22023','ORDER_CAPACITY_EXCEEDED','101 single-unit lines rejected by default');
select is(pg_temp.account('saveHabit','a',(select h || jsonb_build_object('items',jsonb_build_array(pg_temp.line(40,100))) from saved_habit)),
  '{"ok":true}'::jsonb, '100 units accepted while editing a list');
select is(pg_temp.account('saveHabit','a',(select body from habit_draft)),
  '{"ok":true}'::jsonb, 'delayed retry of the original draft does not overwrite an edit');
select is(jsonb_array_length(pg_temp.account('history')->'habits'),2,'delayed retry cannot recreate the original habit');
select throws_ok($$select pg_temp.account('saveHabit','a',(select h from saved_habit))$$,
  '22023','STORE_HABIT_CONFLICT','stale changes rejected');
select throws_ok($$select pg_temp.account('deleteHabit','a',(select h from saved_habit))$$,
  '22023','STORE_HABIT_CONFLICT','stale removal rejected');
select is(pg_temp.account('source','a',jsonb_build_object('habitId',(select h->>'id' from saved_habit)))#>>'{items,0,quantity}',
  '100','habit projects edited quantity');
select is(pg_temp.account('source','a',(select proof - 'recoveryTokenHash' from guest))#>>'{items,0,quantity}',
  '2','habit edit leaves the original order unchanged');
reset role;
select is((select count(*) from public.orders where restaurant_id = pg_temp.sid(10)),3::bigint,'habit editing never places an order');
update public.products set active = false where id = pg_temp.sid(42);
select lives_ok($$select pg_temp.account('saveHabit','a',(
  select h || '{"name":"Keep temporarily missing product"}' from jsonb_array_elements(pg_temp.account('history')->'habits') h
  where h->>'name' = 'Daily'))$$, 'unavailable item can remain in the same existing list');
select is(pg_temp.account('deleteHabit','a',(select h || '{"version":2}' from saved_habit)),
  '{"ok":true}'::jsonb, 'current version may be removed');
select is(jsonb_array_length(pg_temp.account('history')->'habits'),1,'removing a list preserves the other');
select is((select count(pg_temp.checkout(n,'a')) from generate_series(110,118) n),9::bigint,'create paginated customer orders');
select ok(jsonb_array_length(pg_temp.account('history')->'orders') = 10 and (pg_temp.account('history')->>'hasMore')::boolean,
  'first page has ten orders and more results');
select ok(jsonb_array_length(pg_temp.account('history','a','{"offset":10}')->'orders') = 1
  and not (pg_temp.account('history','a','{"offset":10}')->>'hasMore')::boolean,'last page has remaining order');

-- Exercise the normal online checkout with a synthetic connection and no external calls.
insert into public.products(id, restaurant_id, category_id, code, name, base_price_cents)
  values (pg_temp.sid(43), pg_temp.sid(11), pg_temp.sid(31), 'EXTRA', 'In cart', 1000);
insert into public.inventory_balances (restaurant_id, product_id, on_hand) values
  (pg_temp.sid(11), pg_temp.sid(41), 12), (pg_temp.sid(11), pg_temp.sid(43), 0);
update public.restaurants set inventory_mode='enforced',inventory_activated_at=now(),inventory_business_policy='{}'
  where id=pg_temp.sid(11);
select public.save_payment_account(pg_temp.sid(11),'synthetic-merchant','synthetic',now()+interval '1 day',false);
update public.restaurants set store_checkout_online_enabled=true where id=pg_temp.sid(11);
create function pg_temp.online_checkout(n integer, token text) returns jsonb language sql as $$
  select public.begin_online_checkout(pg_temp.purchase_request(n,token,11) - 'recoveryTokenHash' - 'recoveryExpiresAt'
    || '{"checkoutMode":"online"}', repeat('1',64),repeat('2',64),repeat('3',64),repeat('4',64),false,
    (public.get_payment_account(pg_temp.sid(11))->>'accountId')::uuid)
$$;
create temporary table online_purchases as
  select pg_temp.online_checkout(200,'c') signed, pg_temp.online_checkout(201,null) guest_order;
select is(jsonb_array_length(pg_temp.account('history','c','{}','store-11')->'orders'),1,'only signed online purchase is automatically linked');
select is(pg_temp.online_checkout(200,'c')->>'replayed','true','same customer can retry online checkout');
select throws_ok($$select pg_temp.online_checkout(200,null)$$,'22023','IDEMPOTENCY_CONFLICT','online replay cannot drop account');
select throws_ok($$select pg_temp.account('claim','c',(select jsonb_build_object('actionId',guest_order->>'actionId',
  'recoveryTokenHash',repeat('3',64)) from online_purchases),'store-11')$$,'22023','STORE_ORDER_UNAVAILABLE',
  'online purchase must use its payment status token');
select is(pg_temp.account('claim','c',(select jsonb_build_object('actionId',guest_order->>'actionId',
  'recoveryTokenHash',repeat('4',64)) from online_purchases),'store-11'),'{"ok":true}'::jsonb,'valid payment status token links guest order');
select is(pg_temp.account('source','c',(select jsonb_build_object('actionId',signed->>'actionId',
  'cartProductIds',jsonb_build_array(pg_temp.sid(43))) from online_purchases),'store-11')->'stockCaps',
  jsonb_build_array(jsonb_build_object('productId',pg_temp.sid(41),'quantity',8),
    jsonb_build_object('productId',pg_temp.sid(43),'quantity',0)),'source includes full available balance and existing cart SKU at zero');
select is((select reserved from public.inventory_balances where product_id = pg_temp.sid(41)),4::bigint,
  'claims, retries and reads do not change stock');
select is(pg_temp.account('logout','b'),'{"ok":true}'::jsonb,'session revoked');
select throws_ok($$select pg_temp.account('history','b')$$,'22023','STORE_SESSION_INVALID','revocation blocks subsequent use');
select is(public.set_store_account_enabled('store-10',false),false,'admin can switch off');
select throws_ok($$select pg_temp.account('history')$$,'22023','STORE_ACCOUNT_DISABLED','disabled store blocks account actions');
select is(public.get_store_repeat_enabled('store-10'),true,'switching off preserves temporary repeat pilot');
select is(pg_temp.checkout(210)->>'idempotentReplay','false','guest checkout still available after switch-off');
select is(public.set_store_account_enabled('store-10',true),true,'admin can re-enable');
select throws_ok($$select pg_temp.account('me')$$,'22023','STORE_SESSION_INVALID','enabling again never revives old sessions');
select is(pg_temp.account('verifyCode',null,pg_temp.challenge(9,9,9)),
  '{"allowed":true,"verified":false}'::jsonb,'reenabling the store cannot revive an unconsumed code');
select throws_ok($$select pg_temp.account('login','a','{"email":"buyer@example.test"}')$$,
  '22023','STORE_ACCOUNT_INVALID','old login request cannot mint a session after OFF/ON');
select is(pg_temp.verify_buyer('f','{"email":"buyer@example.test"}')#>>'{profile,firstName}','Synthetic',
  'disabling retains buyer profile');
select is(jsonb_array_length(pg_temp.account('history','f')->'habits'),1,'disabling retains saved list');
select is(jsonb_array_length(pg_temp.account('history','c','{}','store-11')->'orders'),2,'other tenant remains unaffected');

set constraints all immediate;
select * from finish();
rollback;
