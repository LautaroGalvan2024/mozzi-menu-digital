-- Store buyers do not use staff Auth. No existing tenant is enrolled, including
-- those with the separate, temporary WhatsApp repeat-order pilot enabled.
alter table private.commerce_workflow_flags
  add column store_account boolean not null default false;

create table private.store_customers (
  id uuid primary key default extensions.gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and char_length(email) <= 254
    and email ~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+\.[^[:space:][:cntrl:]@]+$'),
  first_name text check (char_length(btrim(first_name)) between 1 and 120),
  last_name text check (char_length(btrim(last_name)) between 1 and 120),
  verified_at timestamptz not null default clock_timestamp(),
  unique (restaurant_id, email),
  unique (restaurant_id, id)
);

create table private.store_customer_sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  restaurant_id uuid not null,
  customer_id uuid not null,
  expires_at timestamptz not null,
  foreign key (restaurant_id, customer_id) references private.store_customers(restaurant_id, id) on delete cascade
);
create index store_customer_sessions_expiry on private.store_customer_sessions(restaurant_id, expires_at);

create table private.store_customer_orders (
  order_id uuid primary key,
  restaurant_id uuid not null,
  customer_id uuid not null,
  linked_at timestamptz not null default clock_timestamp(),
  at_checkout boolean not null,
  foreign key (order_id, restaurant_id) references public.orders(id, restaurant_id) on delete cascade,
  foreign key (restaurant_id, customer_id) references private.store_customers(restaurant_id, id)
);
create index store_customer_history on private.store_customer_orders(restaurant_id, customer_id, order_id);

create table private.store_customer_habits (
  id uuid primary key default extensions.gen_random_uuid(),
  restaurant_id uuid not null,
  customer_id uuid not null,
  create_key uuid not null,
  create_hash bytea not null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  version integer not null default 1 check (version > 0),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 25),
  updated_at timestamptz not null default clock_timestamp(),
  unique (restaurant_id, customer_id, create_key),
  foreign key (restaurant_id, customer_id) references private.store_customers(restaurant_id, id) on delete cascade
);
create index store_customer_habits_owner on private.store_customer_habits(restaurant_id, customer_id, updated_at desc);

-- Only keyed hashes from Edge. Limits span stores to prevent switching slugs.
create table private.store_code_limits (
  bucket text not null,
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  started_at timestamptz not null,
  hits integer not null,
  primary key (bucket, key_hash)
);
create index store_code_limits_age on private.store_code_limits(started_at);

-- The email HMAC is shared for quotas, but the active code is scoped to one
-- store. The keyed digest includes store, normalized email and one-time code.
create table private.store_email_codes (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  attempts smallint not null default 0 check (attempts between 0 and 5),
  expires_at timestamptz not null,
  primary key (restaurant_id, email_hash)
);
create index store_email_codes_expiry on private.store_email_codes(expires_at);

alter table private.store_customers enable row level security;
alter table private.store_customer_sessions enable row level security;
alter table private.store_customer_orders enable row level security;
alter table private.store_customer_habits enable row level security;
alter table private.store_code_limits enable row level security;
alter table private.store_email_codes enable row level security;
revoke all on private.store_customers, private.store_customer_sessions, private.store_customer_orders,
  private.store_customer_habits, private.store_code_limits, private.store_email_codes
  from public, anon, authenticated, service_role;

create function public.get_store_account_enabled(p_restaurant_slug text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.restaurants r
    join private.commerce_workflow_flags f on f.restaurant_id = r.id
    where r.slug = p_restaurant_slug and r.status = 'active' and r.store_enabled and f.store_account
  )
$$;

-- Shared by opt-in store features. Lock the membership for the whole change.
create function private.store_feature_admin(p_restaurant_slug text)
returns uuid language plpgsql volatile set search_path = '' as $$
declare tenant uuid;
begin
  -- A global platform role is not a membership of this store.
  select r.id into tenant from public.restaurants r
    join public.restaurant_members m on m.restaurant_id = r.id and m.user_id = auth.uid()
    join public.profiles p on p.id = m.user_id and p.active
    where r.slug = p_restaurant_slug and r.status = 'active'
      and m.role = 'restaurant_admin' and m.status = 'active'
    for share of r, m, p;
  if tenant is null then
    raise exception using errcode = '42501', message = 'STORE_ACCOUNT_FORBIDDEN';
  end if;
  return tenant;
end $$;

create function public.set_store_account_enabled(p_restaurant_slug text, p_enabled boolean)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare tenant uuid := private.store_feature_admin(p_restaurant_slug);
begin
  if p_enabled is null then
    raise exception using errcode = '42501', message = 'STORE_ACCOUNT_FORBIDDEN';
  end if;
  insert into private.commerce_workflow_flags as f (restaurant_id, store_account)
    values (tenant, p_enabled)
    on conflict (restaurant_id) do update set store_account = excluded.store_account
    where f.store_account is distinct from excluded.store_account;
  if found then
    if not p_enabled then
      delete from private.store_customer_sessions where restaurant_id = tenant;
      delete from private.store_email_codes where restaurant_id = tenant;
    end if;
    insert into public.audit_logs (restaurant_id, actor_user_id, action, entity_type, entity_id, metadata)
      values (tenant, auth.uid(), 'update', 'store_account_settings', tenant, jsonb_build_object('enabled', p_enabled));
  end if;
  return p_enabled;
end $$;

-- Lock the flag until the last check/write of this transaction. Switching off
-- waits for in-flight requests, then revokes every session for this store only.
create function private.store_account_tenant(p_slug text)
returns uuid language plpgsql volatile set search_path = '' as $$
declare tenant uuid;
begin
  select r.id into tenant from public.restaurants r
    join private.commerce_workflow_flags f on f.restaurant_id = r.id
    where r.slug = p_slug and r.status = 'active' and r.store_enabled and f.store_account
    for share of r, f;
  if tenant is null then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_DISABLED';
  end if;
  return tenant;
end $$;

create function private.store_session_customer(p_tenant uuid, p_hash text)
returns private.store_customers language plpgsql volatile set search_path = '' as $$
declare customer private.store_customers;
begin
  select c.* into customer from private.store_customer_sessions s
    join private.store_customers c on c.restaurant_id = s.restaurant_id and c.id = s.customer_id
    where s.restaurant_id = p_tenant and s.token_hash = p_hash and s.expires_at > clock_timestamp()
    for share of s;
  if not found then
    raise exception using errcode = '22023', message = 'STORE_SESSION_INVALID';
  end if;
  return customer;
end $$;

create function private.store_code_allowed(p_bucket text, p_hash text, p_window interval, p_limit integer)
returns boolean language plpgsql volatile set search_path = '' as $$
declare allowed boolean;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
  end if;
  insert into private.store_code_limits as l (bucket, key_hash, started_at, hits)
    values (p_bucket, p_hash, clock_timestamp(), 1)
    on conflict (bucket, key_hash) do update set
      hits = case when l.started_at + p_window <= excluded.started_at then 1 else least(l.hits + 1, p_limit + 1) end,
      started_at = case when l.started_at + p_window <= excluded.started_at then excluded.started_at else l.started_at end
    returning hits <= p_limit into allowed;
  return allowed;
end $$;

-- Commit both quotas and attempts even on a rejected code. Edge sends mail
-- only after a successful sendCode result. Only one verification can consume it.
create function private.store_email_code(p_tenant uuid, p_input jsonb, p_send boolean)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  ip_key text := p_input->>'ipHash';
  email_key text := p_input->>'emailHash';
  supplied_hash text := p_input->>'codeHash';
  challenge private.store_email_codes;
  allowed boolean;
  verified boolean := false;
begin
  if coalesce(ip_key, '') !~ '^[0-9a-f]{64}$' or coalesce(email_key, '') !~ '^[0-9a-f]{64}$'
    or coalesce(supplied_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
  end if;
  delete from private.store_code_limits where (bucket, key_hash) in (
    select bucket, key_hash from private.store_code_limits
    where started_at < now() - interval '24 hours' limit 100 for update skip locked
  );
  delete from private.store_email_codes where (restaurant_id, email_hash) in (
    select restaurant_id, email_hash from private.store_email_codes
    where expires_at <= now() limit 100 for update skip locked
  );
  if p_send then
    allowed := private.store_code_allowed('send-ip', ip_key, interval '1 hour', 20);
    if allowed then
      allowed := private.store_code_allowed('send-email', email_key, interval '1 minute', 1);
    end if;
    if allowed then
      allowed := private.store_code_allowed('send-hour', email_key, interval '1 hour', 5);
    end if;
    if allowed then
      -- Shared delivery budget across all stores, independent of email and IP.
      allowed := private.store_code_allowed('send-day', repeat('0',64), interval '24 hours', 250);
    end if;
    if allowed then
      insert into private.store_email_codes (restaurant_id, email_hash, code_hash, expires_at)
        values (p_tenant, email_key, supplied_hash, clock_timestamp() + interval '10 minutes')
        on conflict (restaurant_id, email_hash) do update set
          code_hash = excluded.code_hash, attempts = 0, expires_at = excluded.expires_at;
    end if;
    return jsonb_build_object('allowed', allowed);
  end if;
  allowed := private.store_code_allowed('verify-ip', ip_key, interval '10 minutes', 60);
  if allowed then
    allowed := private.store_code_allowed('verify-email', email_key, interval '10 minutes', 10);
  end if;
  if allowed then
    select c.* into challenge from private.store_email_codes c
      where c.restaurant_id = p_tenant and c.email_hash = email_key for update;
    if found and challenge.expires_at > clock_timestamp() then
      if challenge.attempts >= 5 then
        allowed := false;
      elsif challenge.code_hash = supplied_hash then
        delete from private.store_email_codes where restaurant_id = p_tenant and email_hash = email_key;
        verified := true;
      else
        update private.store_email_codes set attempts = attempts + 1
          where restaurant_id = p_tenant and email_hash = email_key;
      end if;
    end if;
  end if;
  return jsonb_build_object('allowed', allowed, 'verified', verified);
end $$;

-- Check the immutable checkout identity AFTER the existing tenant/key lock.
-- A guest may claim later, but that does not change the original checkout intent.
-- Both create_order_transaction and begin_online_checkout call this same boundary.
alter function private.create_commerce_order(jsonb,text,text,text) rename to create_commerce_order_before_account;
create function private.create_commerce_order(
  p_request jsonb, p_ip_hash text, p_phone_hash text, p_client_event_token_hash text
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  tenant uuid;
  customer private.store_customers;
  receipt jsonb;
  order_key uuid;
  original_customer uuid;
begin
  if p_request ? 'customerSessionHash' then
    if p_request->>'channel' is distinct from 'store' then
      raise exception using errcode = '22023', message = 'STORE_ACCOUNT_DISABLED';
    end if;
    tenant := private.store_account_tenant(p_request->>'restaurantSlug');
    customer := private.store_session_customer(tenant, p_request->>'customerSessionHash');
  end if;
  receipt := private.create_commerce_order_before_account(
    p_request - 'customerSessionHash', p_ip_hash, p_phone_hash, p_client_event_token_hash
  );
  if p_request->>'channel' = 'store' then
    if (receipt->>'idempotentReplay')::boolean then
      select l.customer_id into original_customer
        from public.orders o join private.store_customer_orders l on l.order_id = o.id and l.at_checkout
        where o.action_id = (receipt#>>'{order,actionId}')::uuid;
      if original_customer is distinct from customer.id then
        raise exception using errcode = '22023', message = 'IDEMPOTENCY_CONFLICT';
      end if;
    elsif customer.id is not null then
      select o.id into strict order_key from public.orders o
        where o.restaurant_id = tenant and o.action_id = (receipt#>>'{order,actionId}')::uuid
          and o.channel = 'store';
      insert into private.store_customer_orders (order_id, restaurant_id, customer_id, at_checkout)
        values (order_key, tenant, customer.id, true);
    end if;
  end if;
  return receipt;
end $$;

-- Neither the contact phone nor the account email is part of an order proof.
-- A later-issued recovery token must never restart the guest's 30-minute window.
create function private.store_order_proof(
  p_tenant uuid, p_customer private.store_customers, p_input jsonb, p_claim boolean
) returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  purchase public.orders;
  owner_id uuid;
  proof_hash text := p_input->>'recoveryTokenHash';
begin
  select o.* into purchase from public.orders o
    where o.action_id = (p_input->>'actionId')::uuid and o.restaurant_id = p_tenant and o.channel = 'store'
    for update;
  if not found or purchase.created_at + interval '30 minutes' <= clock_timestamp()
    or not (
      (purchase.checkout_mode = 'whatsapp' and exists (
        select 1 from private.order_confirmation_recovery_tokens t
        where t.order_id = purchase.id and t.token_hash = proof_hash and t.expires_at > clock_timestamp()
      )) or
      (purchase.checkout_mode = 'online' and exists (
        select 1 from private.online_payment_status_tokens t
        where t.order_id = purchase.id and t.token_hash = proof_hash and t.expires_at > clock_timestamp()
      ))
    ) then
    raise exception using errcode = '22023', message = 'STORE_ORDER_UNAVAILABLE';
  end if;
  select l.customer_id into owner_id from private.store_customer_orders l where l.order_id = purchase.id;
  if not p_claim then
    return jsonb_build_object(
      'claimUntil', purchase.created_at + interval '30 minutes',
      'customerName', case when p_customer.id is not null and (owner_id is null or owner_id = p_customer.id)
        then purchase.customer_name end,
      'claimed', owner_id is not null
    );
  end if;
  if owner_id is null then
    insert into private.store_customer_orders (order_id, restaurant_id, customer_id, at_checkout)
      values (purchase.id, p_tenant, p_customer.id, false);
  elsif owner_id <> p_customer.id then
    raise exception using errcode = '22023', message = 'STORE_ORDER_UNAVAILABLE';
  end if;
  return '{"ok":true}'::jsonb;
end $$;

-- Preserve a merchandise snapshot only. Notes, addresses, staff fields, payment
-- credentials and customer contact data never travel with the order history.
create function private.store_order_items(p_order uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'productId', i.product_id, 'name', i.product_name_snapshot, 'quantity', i.quantity,
    'lineTotalCents', i.line_total_cents,
    'optionIds', coalesce((select jsonb_agg(x.product_option_id order by x.product_option_id)
      from public.order_item_options x where x.order_item_id = i.id and x.restaurant_id = i.restaurant_id), '[]'::jsonb)
  ) order by i.created_at, i.id), '[]'::jsonb)
  from public.order_items i where i.order_id = p_order
$$;

create function private.store_account_history(p_tenant uuid, p_customer uuid, p_offset integer)
returns jsonb language sql stable set search_path = '' as $$
  with page as materialized (
    select o.id, o.action_id, o.display_number, o.created_at, o.total_cents, o.currency_code, o.status, r.locale
    from private.store_customer_orders l
    join public.orders o on o.id = l.order_id and o.restaurant_id = l.restaurant_id
    join public.restaurants r on r.id = o.restaurant_id
    where l.restaurant_id = p_tenant and l.customer_id = p_customer and o.channel = 'store'
    order by o.created_at desc, o.id desc limit 11 offset p_offset
  )
  select jsonb_build_object(
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
      'actionId', o.action_id, 'displayNumber', o.display_number, 'createdAt', o.created_at,
      'totalCents', o.total_cents, 'currencyCode', o.currency_code, 'locale', o.locale,
      'status', o.status, 'items', private.store_order_items(o.id)
    ) order by o.created_at desc, o.id desc)
      from (select * from page order by created_at desc, id desc limit 10) o), '[]'::jsonb),
    'hasMore', (select count(*) > 10 from page),
    'habits', coalesce((select jsonb_agg(jsonb_build_object(
      'id', h.id, 'name', h.name, 'version', h.version, 'items', h.items
    ) order by h.updated_at desc, h.id)
      from private.store_customer_habits h where h.restaurant_id = p_tenant and h.customer_id = p_customer), '[]'::jsonb)
  )
$$;

-- Resolve all configurations of a product together, including the existing cart.
-- Untracked products have no cap, while a tracked, sold-out SKU returns zero.
create function private.store_merchandise_context(p_tenant uuid, p_lines jsonb, p_cart_ids jsonb)
returns jsonb language sql stable set search_path = '' as $$
  with ids as (
    select (item->>'productId')::uuid as id from jsonb_array_elements(p_lines) item
    union select value::uuid from jsonb_array_elements_text(p_cart_ids)
  )
  select jsonb_build_object(
    'items', p_lines, 'serverNow', statement_timestamp(), 'catalogRevision', cr.revision,
    'minimumOrderCents', r.minimum_order_cents, 'currencyCode', r.currency_code, 'locale', r.locale,
    'stockCaps', coalesce((
      select jsonb_agg(jsonb_build_object(
        'productId', b.product_id, 'quantity', least(100, greatest(0, b.on_hand - b.reserved))
      ) order by b.product_id)
      from ids join public.inventory_balances b on b.product_id = ids.id and b.restaurant_id = r.id
      join public.products p on p.id = b.product_id and p.restaurant_id = r.id and p.active and p.deleted_at is null
      join public.categories c on c.id = p.category_id and c.restaurant_id = r.id and c.active and c.deleted_at is null
      left join public.product_families f on f.id = p.family_id and f.restaurant_id = r.id
      where r.inventory_mode = 'enforced' and r.inventory_cutover_id is null and (f.id is null or f.active)
    ), '[]'::jsonb)
  ) from public.restaurants r join private.catalog_revisions cr on cr.restaurant_id = r.id
  where r.id = p_tenant
$$;

create function private.store_account_source(p_tenant uuid, p_customer uuid, p_input jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  source_id uuid;
  lines jsonb;
  cart_ids jsonb := coalesce(p_input->'cartProductIds', '[]'::jsonb);
begin
  if (p_input ? 'habitId') = (p_input ? 'actionId') or jsonb_typeof(cart_ids) <> 'array'
    or jsonb_array_length(cart_ids) > 25 then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
  end if;
  if p_input ? 'habitId' then
    select h.id, h.items into source_id, lines from private.store_customer_habits h
      where h.id = (p_input->>'habitId')::uuid and h.restaurant_id = p_tenant and h.customer_id = p_customer;
    if not found then raise exception using errcode = '22023', message = 'STORE_HABIT_UNAVAILABLE'; end if;
  else
    select o.action_id, private.store_order_items(o.id) into source_id, lines
      from public.orders o join private.store_customer_orders l on l.order_id = o.id and l.restaurant_id = o.restaurant_id
      where o.action_id = (p_input->>'actionId')::uuid and o.channel = 'store'
        and l.restaurant_id = p_tenant and l.customer_id = p_customer;
    if not found then raise exception using errcode = '22023', message = 'STORE_ORDER_UNAVAILABLE'; end if;
  end if;
  return (private.store_merchandise_context(p_tenant, lines, cart_ids) - 'catalogRevision')
    || jsonb_build_object('actionId', source_id);
end $$;

-- Do not reserve stock while editing a list. Only the server supplies the
-- display name and price. An unavailable line can remain in its owner's list.
create function private.store_habit_items(p_tenant uuid, p_items jsonb, p_previous jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  item jsonb;
  snapshot jsonb := '[]'::jsonb;
  prior jsonb;
  sku uuid;
  product public.products;
  quantity integer;
  units integer := 0;
  options uuid[];
  option_count integer;
  delta bigint;
  unit_price bigint;
  line_total bigint;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 25 then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
  end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item->'quantity') is distinct from 'number' or item->>'quantity' !~ '^[1-9][0-9]{0,2}$'
      or jsonb_typeof(item->'optionIds') is distinct from 'array' or jsonb_array_length(item->'optionIds') > 30 then
      raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
    end if;
    sku := (item->>'productId')::uuid;
    quantity := (item->>'quantity')::integer;
    units := units + quantity;
    options := array(select distinct value::uuid from jsonb_array_elements_text(item->'optionIds') order by 1);
    if sku is null or units > 100 or cardinality(options) <> jsonb_array_length(item->'optionIds') then
      raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
    end if;
    select p.* into product from public.products p
      join public.categories c on c.id = p.category_id and c.restaurant_id = p.restaurant_id
      left join public.product_families f on f.id = p.family_id and f.restaurant_id = p.restaurant_id
      where p.id = sku and p.restaurant_id = p_tenant and p.active and p.deleted_at is null
        and c.active and c.deleted_at is null and (f.id is null or f.active);
    select count(*), coalesce(sum(po.price_delta_cents), 0) into option_count, delta
      from public.product_options po
      join public.product_option_groups g on g.id = po.option_group_id and g.restaurant_id = po.restaurant_id
      where po.restaurant_id = p_tenant and po.id = any(options) and po.active and g.product_id = sku and g.active;
    if product.id is null or option_count <> cardinality(options) or exists (
      select 1 from public.product_option_groups g
      where g.restaurant_id = p_tenant and g.product_id = sku and g.active and (
        select count(*) from public.product_options po where po.option_group_id = g.id and po.id = any(options)
      ) not between g.min_select and g.max_select
    ) then
      select value into prior from jsonb_array_elements(p_previous) where value @> jsonb_build_object(
        'productId', sku, 'quantity', quantity, 'optionIds', options
      ) and value->'optionIds' = to_jsonb(options) limit 1;
      if prior is null then
        raise exception using errcode = '22023', message = 'STORE_HABIT_UNAVAILABLE';
      end if;
      snapshot := snapshot || jsonb_build_array(prior);
      continue;
    end if;
    unit_price := case when product.promotional_price_cents is not null
      and (product.promotion_starts_at is null or product.promotion_starts_at <= now())
      and (product.promotion_ends_at is null or product.promotion_ends_at > now())
      then product.promotional_price_cents else product.base_price_cents end;
    line_total := (private.calculate_product_base_pricing(p_tenant, sku, quantity, unit_price)
      ->>'baseSubtotalCents')::bigint + delta * quantity;
    snapshot := snapshot || jsonb_build_array(jsonb_build_object(
      'productId', sku, 'quantity', quantity, 'optionIds', options, 'name', product.name, 'lineTotalCents', line_total
    ));
  end loop;
  return snapshot;
end $$;

create function private.write_store_habit(p_tenant uuid, p_customer uuid, p_input jsonb, p_delete boolean)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  current_habit private.store_customer_habits;
  label text := btrim(p_input->>'name');
  lines jsonb;
  draft_key uuid;
  draft_hash bytea;
  original_hash bytea;
begin
  if p_input ? 'id' then
    if p_input ? 'createKey' or p_input->>'version' is null then
      raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
    end if;
    select h.* into current_habit from private.store_customer_habits h
      where h.restaurant_id = p_tenant and h.customer_id = p_customer and h.id = (p_input->>'id')::uuid for update;
    if not found then
      raise exception using errcode = '22023', message = 'STORE_HABIT_UNAVAILABLE';
    end if;
    if current_habit.version is distinct from (p_input->>'version')::integer then
      raise exception using errcode = '22023', message = 'STORE_HABIT_CONFLICT';
    end if;
  elsif p_delete or p_input ? 'version' or p_input->>'createKey' is null then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
  else
    -- A retry may come from a new session or after a price or list change.
    -- Serialize creates for one buyer. Different draft keys compete for the
    -- same last slot. Compare a retry before applying the per-buyer cap.
    draft_key := (p_input->>'createKey')::uuid;
    draft_hash := extensions.digest(jsonb_build_object('name', label, 'items', p_input->'items')::text, 'sha256');
    perform pg_advisory_xact_lock(hashtextextended(
      'store-habit:' || p_tenant::text || ':' || p_customer::text, 0
    ));
    select h.create_hash into original_hash from private.store_customer_habits h
      where h.restaurant_id = p_tenant and h.customer_id = p_customer and h.create_key = draft_key;
    if found then
      if original_hash is distinct from draft_hash then
        raise exception using errcode = '22023', message = 'STORE_HABIT_CONFLICT';
      end if;
      return '{"ok":true}'::jsonb;
    end if;
    if (select count(*) from private.store_customer_habits h
        where h.restaurant_id = p_tenant and h.customer_id = p_customer) >= 10 then
      raise exception using errcode = '22023', message = 'STORE_HABIT_LIMIT';
    end if;
  end if;
  if p_delete then
    delete from private.store_customer_habits where id = current_habit.id;
  else
    if label is null or char_length(label) not between 1 and 80 or label ~ '[[:cntrl:]]' then
      raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
    end if;
    lines := private.store_habit_items(p_tenant, p_input->'items', current_habit.items);
    if current_habit.id is null then
      insert into private.store_customer_habits (restaurant_id, customer_id, create_key, create_hash, name, items)
        values (p_tenant, p_customer, draft_key, draft_hash, label, lines);
    else
      update private.store_customer_habits set name = label, items = lines, version = version + 1, updated_at = clock_timestamp()
        where id = current_habit.id;
    end if;
  end if;
  return '{"ok":true}'::jsonb;
end $$;

-- Verification, OTP consumption and session issuance share a single tenant
-- and feature lock. The service has no separate login operation to replay.
create function public.store_account(p_action text, p_restaurant_slug text, p_input jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  tenant uuid;
  customer private.store_customers;
  session_hash text := p_input->>'sessionHash';
  expires timestamptz;
  given_name text;
  family_name text;
  page_offset integer;
  normalized_email text;
  verification jsonb;
begin
  if jsonb_typeof(p_input) is distinct from 'object' or pg_column_size(p_input) > 131072 then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
  end if;
  tenant := private.store_account_tenant(p_restaurant_slug);
  if p_action = 'sendCode' then
    return private.store_email_code(tenant, p_input, true);
  elsif p_action = 'logout' then
    delete from private.store_customer_sessions where restaurant_id = tenant and token_hash = session_hash;
    return '{"ok":true}'::jsonb;
  elsif p_action = 'login' then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
  elsif p_action = 'verifyCode' then
    verification := private.store_email_code(tenant, p_input, false);
    -- Return, do not raise. Rate counters and failed attempts must commit.
    if verification->'verified' is distinct from 'true'::jsonb
      or verification->'allowed' is distinct from 'true'::jsonb then
      return verification;
    end if;
    normalized_email := lower(btrim(p_input->>'email'));
    if coalesce(normalized_email, '') !~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+\.[^[:space:][:cntrl:]@]+$'
      or char_length(normalized_email) > 254 or coalesce(session_hash, '') !~ '^[0-9a-f]{64}$' then
      raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
    end if;
    insert into private.store_customers (restaurant_id, email) values (tenant, normalized_email)
      on conflict (restaurant_id, email) do update set verified_at = clock_timestamp() returning * into customer;
    delete from private.store_customer_sessions where restaurant_id = tenant and expires_at <= now();
    expires := clock_timestamp() + interval '30 days';
    insert into private.store_customer_sessions (restaurant_id, customer_id, token_hash, expires_at)
      values (tenant, customer.id, session_hash, expires);
  elsif p_action is distinct from 'proof' or session_hash is not null then
    customer := private.store_session_customer(tenant, session_hash);
  end if;
  if p_action in ('proof', 'claim') then
    return private.store_order_proof(tenant, customer, p_input, p_action = 'claim');
  elsif p_action = 'profile' then
    given_name := btrim(p_input->>'firstName');
    family_name := btrim(p_input->>'lastName');
    if given_name is null or family_name is null or char_length(given_name) not between 1 and 60
      or char_length(family_name) not between 1 and 60 or char_length(given_name || ' ' || family_name) > 120
      or (given_name || family_name) ~ '[[:cntrl:]]' then
      raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
    end if;
    update private.store_customers set first_name = given_name, last_name = family_name
      where id = customer.id and restaurant_id = tenant returning * into customer;
  elsif p_action = 'history' then
    page_offset := coalesce((p_input->>'offset')::integer, 0);
    if page_offset not between 0 and 10000 then
      raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
    end if;
    return private.store_account_history(tenant, customer.id, page_offset);
  elsif p_action = 'source' then
    return private.store_account_source(tenant, customer.id, p_input);
  elsif p_action in ('saveHabit', 'deleteHabit') then
    return private.write_store_habit(tenant, customer.id, p_input, p_action = 'deleteHabit');
  elsif p_action is null or p_action not in ('verifyCode', 'me') then
    raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
  end if;
  return jsonb_build_object('profile', jsonb_build_object(
    'id', customer.id, 'email', customer.email, 'firstName', customer.first_name, 'lastName', customer.last_name
  )) || case when p_action = 'verifyCode' then verification || jsonb_build_object('expiresAt', expires)
             else '{}'::jsonb end;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception using errcode = '22023', message = 'STORE_ACCOUNT_INVALID';
end $$;

revoke all on function private.store_feature_admin(text), private.store_merchandise_context(uuid,jsonb,jsonb),
  private.store_account_tenant(text), private.store_session_customer(uuid,text),
  private.store_code_allowed(text,text,interval,integer),
  private.store_email_code(uuid,jsonb,boolean),
  private.create_commerce_order_before_account(jsonb,text,text,text), private.create_commerce_order(jsonb,text,text,text),
  private.store_order_proof(uuid,private.store_customers,jsonb,boolean), private.store_order_items(uuid),
  private.store_account_history(uuid,uuid,integer), private.store_account_source(uuid,uuid,jsonb),
  private.store_habit_items(uuid,jsonb,jsonb), private.write_store_habit(uuid,uuid,jsonb,boolean),
  public.get_store_account_enabled(text), public.set_store_account_enabled(text,boolean), public.store_account(text,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.get_store_account_enabled(text) to anon, authenticated, service_role;
grant execute on function public.set_store_account_enabled(text,boolean) to authenticated;
grant execute on function public.store_account(text,text,jsonb) to service_role;
