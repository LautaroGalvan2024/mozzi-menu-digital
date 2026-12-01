-- Metadata-only on existing products. Catalog values and order snapshots are never backfilled.
alter table public.products add column edit_revision bigint not null default 1;

create function private.prepare_product_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Imports may set only the base and retain a fixed promotion. Validate the final pair.
  if new.promotional_price_cents > new.base_price_cents and (tg_op='INSERT' or
    (old.promotional_price_cents,old.base_price_cents) is distinct from (new.promotional_price_cents,new.base_price_cents)) then
    raise exception using errcode='22023',message='CATALOG_PROMO_ABOVE_BASE';
  end if;
  new.edit_revision := case when tg_op='INSERT' then 1 else old.edit_revision + 1 end;
  return new;
end;
$$;
create trigger products_prepare_edit before insert or update on public.products
for each row execute function private.prepare_product_edit();

-- Children can change independently of the product editor (notably imports).
create function private.touch_catalog_parent() returns trigger
language plpgsql security definer set search_path = '' as $$
declare previous_id uuid; next_id uuid;
begin
  if tg_table_name = 'product_options' then
    if tg_op <> 'INSERT' then
      select product_id into previous_id from public.product_option_groups where id = old.option_group_id;
    end if;
    if tg_op <> 'DELETE' then
      select product_id into next_id from public.product_option_groups where id = new.option_group_id;
    end if;
  else
    if tg_op <> 'INSERT' then previous_id := old.product_id; end if;
    if tg_op <> 'DELETE' then next_id := new.product_id; end if;
  end if;
  update public.products set edit_revision = edit_revision + 1 where id in (previous_id, next_id);
  return null;
end;
$$;
create trigger product_groups_touch_parent after insert or update or delete on public.product_option_groups
for each row execute function private.touch_catalog_parent();
create trigger product_options_touch_parent after insert or update or delete on public.product_options
for each row execute function private.touch_catalog_parent();
create trigger product_bundles_touch_parent after insert or update or delete on public.product_quantity_prices
for each row execute function private.touch_catalog_parent();

-- Quick actions still have their existing field-level grants. Price writes take an expected version.
revoke update (base_price_cents,promotional_price_cents,promotion_starts_at,promotion_ends_at)
  on public.products from authenticated;
revoke insert, update on public.product_quantity_prices from authenticated;

create function private.catalog_price_values(p public.products) returns jsonb
language sql stable set search_path = '' set timezone = 'UTC' as $$
  select jsonb_build_object('basePriceCents',p.base_price_cents,'promotionalPriceCents',p.promotional_price_cents,
    'promotionStartsAt',p.promotion_starts_at,'promotionEndsAt',p.promotion_ends_at)
$$;

create function private.audit_catalog_price_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs(restaurant_id, actor_user_id, action, entity_type, entity_id, before_data, after_data, metadata)
  values(new.restaurant_id,auth.uid(),'update','product_price',new.id,
    private.catalog_price_values(old) || jsonb_build_object('quantityThresholdMinimum',old.quantity_threshold_minimum,'quantityThresholdUnitPriceCents',old.quantity_threshold_unit_price_cents),
    private.catalog_price_values(new) || jsonb_build_object('quantityThresholdMinimum',new.quantity_threshold_minimum,'quantityThresholdUnitPriceCents',new.quantity_threshold_unit_price_cents),
    jsonb_build_object('operationId',nullif(current_setting('app.catalog_price_operation',true),''),
      'editRevision',new.edit_revision));
  return null;
end;
$$;
create trigger products_audit_prices after update on public.products for each row
when ((old.base_price_cents,old.promotional_price_cents,old.promotion_starts_at,old.promotion_ends_at,old.quantity_threshold_minimum,old.quantity_threshold_unit_price_cents)
  is distinct from (new.base_price_cents,new.promotional_price_cents,new.promotion_starts_at,new.promotion_ends_at,new.quantity_threshold_minimum,new.quantity_threshold_unit_price_cents))
execute function private.audit_catalog_price_change();

create function private.audit_catalog_bundle_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='UPDATE' and (old.quantity,old.total_price_cents,old.active) is not distinct from
    (new.quantity,new.total_price_cents,new.active) then return null; end if;
  insert into public.audit_logs(restaurant_id,actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
  values(coalesce(new.restaurant_id,old.restaurant_id),auth.uid(),'update','product_bundle_price',coalesce(new.product_id,old.product_id),
    case when tg_op<>'INSERT' then jsonb_build_object('quantity',old.quantity,'totalPriceCents',old.total_price_cents,'active',old.active) end,
    case when tg_op<>'DELETE' then jsonb_build_object('quantity',new.quantity,'totalPriceCents',new.total_price_cents,'active',new.active) end,
    jsonb_build_object('operationId',nullif(current_setting('app.catalog_price_operation',true),'')));
  return null;
end;
$$;
create trigger product_bundles_audit_prices after insert or update or delete on public.product_quantity_prices
for each row execute function private.audit_catalog_bundle_change();

-- Wrap the existing transactional graph writer. Both stock-aware and older public entry points
-- reach this guard. Earlier open forms must refresh before editing any existing SKU.
alter function public.save_product_catalog(uuid,jsonb,jsonb,uuid[],uuid[]) set schema private;
revoke all on function private.save_product_catalog(uuid,jsonb,jsonb,uuid[],uuid[]) from public,anon,authenticated,service_role;
create function public.save_product_catalog(p_restaurant_id uuid,p_product jsonb,p_groups jsonb,
  p_removed_group_ids uuid[] default '{}',p_removed_option_ids uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare item public.products%rowtype; requested_id uuid := (p_product->>'id')::uuid; result jsonb;
  saved_packs jsonb; requested_packs jsonb;
begin
  if auth.uid() is null or not private.can_manage_catalog(p_restaurant_id) then
    raise exception using errcode='42501',message='CATALOG_MANAGEMENT_FORBIDDEN';
  end if;
  perform private.lock_catalog_codes(p_restaurant_id);
  select * into item from public.products where id=requested_id and restaurant_id=p_restaurant_id for update;
  if (found and (item.deleted_at is not null or item.edit_revision::text is distinct from (p_product->>'expectedRevision')))
    or (not found and p_product->>'expectedRevision' is not null) then
    -- PostgREST can retry SQLSTATE 40001 as a transient serialization failure. This
    -- application conflict requires a new merchant review and must return immediately.
    raise exception using errcode='PT409',message='PRODUCT_VERSION_CONFLICT';
  end if;
  if coalesce(p_product->>'basePriceCents','') !~ '^[0-9]{1,13}$'
    or (p_product->>'promotionalPriceCents' is not null and (p_product->>'promotionalPriceCents') !~ '^[0-9]{1,13}$') then
    raise exception using errcode='22023',message='PRODUCT_VALUE_INVALID';
  end if;
  if (p_product->>'basePriceCents')::bigint > 1000000000000
    or (p_product->>'promotionalPriceCents')::bigint > (p_product->>'basePriceCents')::bigint then
    raise exception using errcode='22023',message='PRODUCT_VALUE_INVALID';
  end if;
  result := private.save_product_catalog(p_restaurant_id,p_product,p_groups,p_removed_group_ids,p_removed_option_ids);
  select * into item from public.products where id=requested_id and restaurant_id=p_restaurant_id and deleted_at is null;
  if not found or item.edit_revision::text = p_product->>'expectedRevision'
    or (item.code,item.name,item.description,item.category_id,item.image_path,item.active,item.available,item.featured,item.sort_order)
      is distinct from (result->>'code',btrim(p_product->>'name'),btrim(coalesce(p_product->>'description','')),
        (p_product->>'categoryId')::uuid,nullif(p_product->>'imagePath',''),coalesce((p_product->>'active')::boolean,true),
        coalesce((p_product->>'available')::boolean,true),coalesce((p_product->>'featured')::boolean,false),coalesce((p_product->>'sortOrder')::integer,0))
    or (item.base_price_cents,item.promotional_price_cents,item.promotion_starts_at,item.promotion_ends_at)
      is distinct from ((p_product->>'basePriceCents')::bigint,(p_product->>'promotionalPriceCents')::bigint,
        nullif(p_product->>'promotionStartsAt','')::timestamptz,nullif(p_product->>'promotionEndsAt','')::timestamptz)
    or (p_product ? 'quantityThreshold' and (item.quantity_threshold_minimum,item.quantity_threshold_unit_price_cents)
      is distinct from ((p_product#>>'{quantityThreshold,minimumQuantity}')::integer,(p_product#>>'{quantityThreshold,unitPriceCents}')::bigint)) then
    raise exception using errcode='PT409',message='PRICE_WRITE_UNCONFIRMED';
  end if;
  if p_product ? 'quantityPrices' then
    select jsonb_object_agg(q.quantity,q.total_price_cents) into saved_packs from public.product_quantity_prices q
      where q.product_id=requested_id and q.restaurant_id=p_restaurant_id and q.active;
    select jsonb_object_agg((q->>'quantity')::integer,(q->>'totalPriceCents')::bigint) into requested_packs
      from jsonb_array_elements(p_product->'quantityPrices') q;
    if saved_packs is distinct from requested_packs then
      raise exception using errcode='PT409',message='PRICE_WRITE_UNCONFIRMED';
    end if;
  end if;
  return result || jsonb_build_object('editRevision',item.edit_revision,'prices',private.catalog_price_values(item));
end;
$$;

alter function public.save_product_catalog_with_stock(uuid,jsonb,jsonb,uuid[],uuid[],uuid,jsonb) set schema private;
revoke all on function private.save_product_catalog_with_stock(uuid,jsonb,jsonb,uuid[],uuid[],uuid,jsonb) from public,anon,authenticated,service_role;
create function public.save_product_catalog_with_stock(p_restaurant_id uuid,p_product jsonb,p_groups jsonb,
  p_removed_group_ids uuid[],p_removed_option_ids uuid[],p_operation_id uuid,p_stock jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb; previous_operation text := current_setting('app.catalog_price_operation',true);
begin
  perform private.inventory_authorize(p_restaurant_id,true,true);
  if exists(select 1 from private.catalog_stock_commands where restaurant_id=p_restaurant_id and operation_id=p_operation_id
    and actor_user_id is distinct from auth.uid()) then
    raise exception using errcode='22023',message='IDEMPOTENCY_CONFLICT';
  end if;
  perform set_config('app.catalog_price_operation',p_operation_id::text,true);
  result := private.save_product_catalog_with_stock(p_restaurant_id,p_product,p_groups,p_removed_group_ids,p_removed_option_ids,p_operation_id,p_stock);
  perform set_config('app.catalog_price_operation',coalesce(previous_operation,''),true);
  return result || jsonb_build_object('operationId',p_operation_id,'legacy',not (result ? 'editRevision'));
end;
$$;
create function public.get_product_save_result(p_restaurant_id uuid,p_operation_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.can_manage_catalog(p_restaurant_id) then
    raise exception using errcode='42501',message='CATALOG_MANAGEMENT_FORBIDDEN';
  end if;
  return (select result || jsonb_build_object('operationId',p_operation_id,'legacy',not (result ? 'editRevision'))
    from private.catalog_stock_commands where restaurant_id=p_restaurant_id and operation_id=p_operation_id
    and actor_user_id=auth.uid() and result ? 'code');
end;
$$;

-- One command, one transaction and one durable receipt per merchant/UUID.
-- audit_logs records each changed product's before/after values under the same UUID.
create table private.catalog_price_commands (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  operation_id uuid not null,
  actor_user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  request_hash text not null,
  action jsonb not null,
  product_ids uuid[] not null,
  result jsonb not null,
  primary key(restaurant_id,operation_id)
);
alter table private.catalog_price_commands enable row level security;
revoke all on private.catalog_price_commands from public,anon,authenticated,service_role;

create function private.validate_catalog_price_action(p_action jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare kind text := p_action->>'kind'; amount numeric; instant jsonb;
begin
  if jsonb_typeof(p_action) is distinct from 'object' or octet_length(p_action::text)>1024 or kind is null then
    raise exception using errcode='22023',message='PRICE_ACTION_INVALID';
  end if;
  case kind
    when 'promo_dates' then
      if not p_action ?& array['startsAt','endsAt'] or p_action - array['kind','startsAt','endsAt'] <> '{}' then
        raise exception using errcode='22023',message='PRICE_ACTION_INVALID';
      end if;
      foreach instant in array array[p_action->'startsAt',p_action->'endsAt'] loop
        if instant <> 'null' and (jsonb_typeof(instant) <> 'string'
          or (instant #>> '{}') !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,6})?)?(Z|[+-]\d\d:\d\d)$') then
          raise exception using errcode='22023',message='PRICE_ACTION_INVALID';
        end if;
      end loop;
      begin
        if (p_action->>'startsAt')::timestamptz >= (p_action->>'endsAt')::timestamptz then
          raise exception using errcode='22023',message='PRICE_ACTION_INVALID';
        end if;
      exception when invalid_datetime_format or datetime_field_overflow or invalid_time_zone_displacement_value then
        raise exception using errcode='22023',message='PRICE_ACTION_INVALID';
      end;
    when 'promo_clear' then
      if p_action - 'kind' <> '{}' then raise exception using errcode='22023',message='PRICE_ACTION_INVALID'; end if;
    else
      if kind not in ('base_increase_percent','base_decrease_percent','base_increase_fixed','base_decrease_fixed',
        'base_set','promo_set','promo_discount_percent') or jsonb_typeof(p_action->'value') is distinct from 'number'
        or p_action - array['kind','value','target','quantity'] <> '{}'
        or (p_action ? 'target' and (kind not like 'base_%' or coalesce(p_action->>'target','') not in ('threshold','bundle')))
        or (p_action ? 'quantity') is distinct from coalesce(p_action->>'target'='bundle',false) then
        raise exception using errcode='22023',message='PRICE_ACTION_INVALID';
      end if;
      if p_action->>'target'='bundle' and (jsonb_typeof(p_action->'quantity') is distinct from 'number'
        or (p_action->>'quantity') !~ '^([2-9]|1[0-9]|20)$') then
        raise exception using errcode='22023',message='PRICE_ACTION_INVALID';
      end if;
      amount := (p_action->>'value')::numeric;
      if amount < 0 or amount > 1000000000000
        or (kind like '%percent' and (amount <> round(amount,2) or amount > 10000))
        or (kind in ('base_decrease_percent','promo_discount_percent') and amount > 100)
        or (kind not like '%percent' and amount <> trunc(amount))
        or (kind not in ('base_set','promo_set') and amount = 0) then
        raise exception using errcode='22023',message='PRICE_ACTION_INVALID';
      end if;
  end case;
end;
$$;

-- This calculation is shared verbatim by preview and apply. Percent promotions are converted
-- once to the merchant's actual model (a fixed promotional unit price).
create function private.catalog_price_change_rows(p_restaurant_id uuid,p_product_ids uuid[],p_action jsonb)
returns table(ordinal bigint,id uuid,code text,name text,revision bigint,before_values jsonb,after_values jsonb,
  has_quantity_pricing boolean,error_message text)
language sql stable set search_path = '' set timezone = 'UTC' as $$
  with selected_prices as (
    select selected.ordinal,selected.id,p.code,p.name,p.edit_revision,p.quantity_threshold_minimum,
      case when p.id is not null then private.catalog_price_values(p) end as unit_prices,
      p.base_price_cents,p_action->>'target' as target,(p_action->>'value')::numeric as amount,
      case p_action->>'target' when 'threshold' then p.quantity_threshold_minimum when 'bundle' then (p_action->>'quantity')::integer end as quantity,
      case p_action->>'target' when 'threshold' then p.quantity_threshold_unit_price_cents
        when 'bundle' then bundle.total_price_cents else p.base_price_cents end as selected_price,
      case p_action->>'kind'
        when 'promo_set' then (p_action->>'value')::numeric
        when 'promo_discount_percent' then round(p.base_price_cents*(1-(p_action->>'value')::numeric/100))
        when 'promo_clear' then null else p.promotional_price_cents end as new_promo,
      case p_action->>'kind' when 'promo_clear' then null when 'promo_dates' then (p_action->>'startsAt')::timestamptz
        else p.promotion_starts_at end as starts_at,
      case p_action->>'kind' when 'promo_clear' then null when 'promo_dates' then (p_action->>'endsAt')::timestamptz
        else p.promotion_ends_at end as ends_at,
      p.quantity_threshold_minimum is not null or exists(select 1 from public.product_quantity_prices q
        where q.product_id=p.id and q.restaurant_id=p_restaurant_id and q.active) as has_quantity_pricing
    from unnest(p_product_ids) with ordinality selected(id,ordinal)
    left join public.products p on p.id=selected.id and p.restaurant_id=p_restaurant_id and p.deleted_at is null
    left join public.product_quantity_prices bundle on p_action->>'target'='bundle' and p.quantity_threshold_minimum is null
      and bundle.product_id=p.id and bundle.restaurant_id=p.restaurant_id and bundle.active and bundle.quantity=(p_action->>'quantity')::integer
  ), calculated as (
    select s.*,case p_action->>'kind'
      when 'base_increase_percent' then round(s.selected_price*(1+s.amount/100))
      when 'base_decrease_percent' then round(s.selected_price*(1-s.amount/100))
      when 'base_increase_fixed' then s.selected_price+s.amount
      when 'base_decrease_fixed' then s.selected_price-s.amount
      when 'base_set' then s.amount else s.selected_price end as new_price
    from selected_prices s
  ), validated as (
    select c.*,case
      when c.edit_revision is null then 'El producto ya no está disponible.'
      when c.target='threshold' and c.selected_price is null then 'El producto no tiene un precio unitario desde una cantidad mínima.'
      when c.target='bundle' and c.quantity_threshold_minimum is not null then 'Este producto usa precio por cantidad mínima y sus combos no se aplican.'
      when c.target='bundle' and c.selected_price is null then 'El producto no tiene un combo activo de esa cantidad.'
      when c.new_price not between 0 and 1000000000000 then 'El precio calculado queda fuera del importe permitido.'
      when c.target is null and c.new_promo > c.new_price then 'El precio de oferta supera el nuevo precio habitual.'
      when p_action->>'kind'='promo_dates' and c.new_promo is null then 'Primero asigná un precio de oferta.'
      end as issue
    from calculated c
  )
  select v.ordinal,v.id,v.code,v.name,v.edit_revision,
    v.unit_prices || case when v.target is null then '{}'::jsonb else jsonb_build_object('quantity',v.quantity,'quantityPriceCents',v.selected_price) end,
    case when v.issue is null then case when v.target is not null then
      v.unit_prices || jsonb_build_object('quantity',v.quantity,'quantityPriceCents',v.new_price::bigint)
      else jsonb_build_object('basePriceCents',v.new_price::bigint,'promotionalPriceCents',v.new_promo::bigint,
        'promotionStartsAt',v.starts_at,'promotionEndsAt',v.ends_at) end end,
    v.has_quantity_pricing,v.issue from validated v order by v.ordinal
$$;

create function private.validate_price_selection(p_product_ids uuid[]) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_product_ids is null or cardinality(p_product_ids) not between 1 and 5000
    or array_ndims(p_product_ids) <> 1
    or (select count(distinct id) from unnest(p_product_ids) id) <> cardinality(p_product_ids) then
    raise exception using errcode='22023',message='PRICE_SELECTION_INVALID';
  end if;
end;
$$;

-- The token binds ordered stable IDs, actor, tenant, proposed change and the revision of every
-- displayed item. Versions are carried back only for comparison; new prices are always computed here.
create table private.catalog_price_review_key (
  singleton boolean primary key check(singleton),
  signing_key bytea not null
);
alter table private.catalog_price_review_key enable row level security;
revoke all on private.catalog_price_review_key from public,anon,authenticated,service_role;
insert into private.catalog_price_review_key values(true,extensions.gen_random_bytes(32));

create function private.catalog_price_scope(p_restaurant_id uuid,p_product_ids uuid[],p_action jsonb,p_versions text) returns text
language sql stable set search_path = '' as $$
  select encode(extensions.hmac(convert_to(jsonb_build_array('price-v1',auth.uid(),p_restaurant_id,p_product_ids,p_action,p_versions)::text,'UTF8'),
    k.signing_key,'sha256'),'hex') from private.catalog_price_review_key k where singleton
$$;
create function public.preview_catalog_price_change(p_restaurant_id uuid,p_product_ids uuid[],p_action jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb; complete boolean; versions text;
begin
  if auth.uid() is null or not private.can_manage_catalog(p_restaurant_id) then
    raise exception using errcode='42501',message='CATALOG_MANAGEMENT_FORBIDDEN';
  end if;
  perform private.validate_price_selection(p_product_ids);
  perform private.validate_catalog_price_action(p_action);
  select bool_and(r.revision is not null),string_agg(r.revision::text,',' order by r.ordinal),
    jsonb_build_object('items',jsonb_agg(jsonb_build_object('id',r.id,'code',r.code,'name',r.name,'before',r.before_values,'after',r.after_values,
        'hasQuantityPricing',r.has_quantity_pricing,'error',r.error_message) order by r.ordinal),
      'changed',count(*) filter(where r.error_message is null and r.before_values<>r.after_values),
      'unchanged',count(*) filter(where r.before_values=r.after_values),
      'invalid',count(*) filter(where r.error_message is not null)) into complete,versions,result
  from private.catalog_price_change_rows(p_restaurant_id,p_product_ids,p_action) r;
  if not complete then raise exception using errcode='22023',message='PRICE_SELECTION_INVALID'; end if;
  return result || jsonb_build_object('token',private.catalog_price_scope(p_restaurant_id,p_product_ids,p_action,versions)||'.'||versions);
end;
$$;

create function public.apply_catalog_price_change(p_restaurant_id uuid,p_operation_id uuid,p_product_ids uuid[],
  p_action jsonb,p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid; fingerprint text; previous private.catalog_price_commands%rowtype;
  versions text[]; conflicts jsonb; expected_changes integer; changed integer; result jsonb;
  previous_operation text := current_setting('app.catalog_price_operation',true);
begin
  if auth.uid() is null or not private.can_manage_catalog(p_restaurant_id) then
    raise exception using errcode='42501',message='CATALOG_MANAGEMENT_FORBIDDEN';
  end if;
  perform private.validate_price_selection(p_product_ids);
  perform private.validate_catalog_price_action(p_action);
  if p_operation_id is null or p_token is null or octet_length(p_token) > 100065
    or split_part(p_token,'.',1) is distinct from private.catalog_price_scope(p_restaurant_id,p_product_ids,p_action,split_part(p_token,'.',2))
    or split_part(p_token,'.',2) !~ '^[0-9]+(,[0-9]+)*$' or array_length(string_to_array(p_token,'.'),1) <> 2 then
    raise exception using errcode='22023',message='PRICE_REVIEW_INVALID';
  end if;
  versions := string_to_array(split_part(p_token,'.',2),',');
  if cardinality(versions) <> cardinality(p_product_ids) then
    raise exception using errcode='22023',message='PRICE_REVIEW_INVALID';
  end if;
  -- Same authorization/lock hierarchy as checkout and the individual writer. An import in
  -- progress finishes first; quick edits are serialized by the sorted product locks below.
  actor := private.inventory_authorize(p_restaurant_id,true,true);
  fingerprint := private.inventory_hash(jsonb_build_array(p_product_ids,p_action,p_token));
  select * into previous from private.catalog_price_commands where restaurant_id=p_restaurant_id and operation_id=p_operation_id;
  if found then
    if previous.request_hash <> fingerprint or previous.actor_user_id <> actor then
      raise exception using errcode='22023',message='IDEMPOTENCY_CONFLICT';
    end if;
    return previous.result || jsonb_build_object('replayed',true);
  end if;
  perform p.id from public.products p where p.restaurant_id=p_restaurant_id and p.id=any(p_product_ids)
    order by p.id for update;
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',coalesce(r.name,'Producto no disponible'),
    'reason',coalesce(r.error_message,'El producto cambió desde la revisión.')) order by r.ordinal)
    filter(where r.revision::text is distinct from versions[r.ordinal] or r.error_message is not null),'[]'::jsonb),
    count(*) filter(where r.before_values<>r.after_values)
    into conflicts,expected_changes from private.catalog_price_change_rows(p_restaurant_id,p_product_ids,p_action) r;
  if jsonb_array_length(conflicts) > 0 then
    result := jsonb_build_object('operationId',p_operation_id,'status','conflict','updated',0,'unchanged',0,'conflicts',conflicts,'replayed',false);
  else
    perform set_config('app.catalog_price_operation',p_operation_id::text,true);
    if p_action->>'target'='bundle' then
      update public.product_quantity_prices q set total_price_cents=(r.after_values->>'quantityPriceCents')::bigint
      from private.catalog_price_change_rows(p_restaurant_id,p_product_ids,p_action) r
      where q.restaurant_id=p_restaurant_id and q.product_id=r.id and q.quantity=(p_action->>'quantity')::integer
        and q.active and r.before_values<>r.after_values;
      get diagnostics changed = row_count;
    elsif p_action->>'target'='threshold' then
      update public.products p set quantity_threshold_unit_price_cents=(r.after_values->>'quantityPriceCents')::bigint,updated_by=actor
      from private.catalog_price_change_rows(p_restaurant_id,p_product_ids,p_action) r
      where p.restaurant_id=p_restaurant_id and p.id=r.id and r.before_values<>r.after_values;
      get diagnostics changed = row_count;
    else
      update public.products p set base_price_cents=(r.after_values->>'basePriceCents')::bigint,
        promotional_price_cents=(r.after_values->>'promotionalPriceCents')::bigint,
        promotion_starts_at=(r.after_values->>'promotionStartsAt')::timestamptz,
        promotion_ends_at=(r.after_values->>'promotionEndsAt')::timestamptz,updated_by=actor
      from private.catalog_price_change_rows(p_restaurant_id,p_product_ids,p_action) r
      where p.restaurant_id=p_restaurant_id and p.id=r.id and r.before_values<>r.after_values;
      get diagnostics changed = row_count;
    end if;
    if changed <> expected_changes then
      raise exception using errcode='PT409',message='PRICE_WRITE_UNCONFIRMED';
    end if;
    perform set_config('app.catalog_price_operation',coalesce(previous_operation,''),true);
    result := jsonb_build_object('operationId',p_operation_id,'status','applied','updated',changed,
      'unchanged',cardinality(p_product_ids)-changed,'conflicts','[]'::jsonb,'replayed',false);
  end if;
  insert into private.catalog_price_commands(restaurant_id,operation_id,actor_user_id,request_hash,action,product_ids,result)
    values(p_restaurant_id,p_operation_id,actor,fingerprint,p_action,p_product_ids,result);
  return result;
end;
$$;

create function public.get_catalog_price_change_result(p_restaurant_id uuid,p_operation_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.can_manage_catalog(p_restaurant_id) then
    raise exception using errcode='42501',message='CATALOG_MANAGEMENT_FORBIDDEN';
  end if;
  return (select result from private.catalog_price_commands where restaurant_id=p_restaurant_id and operation_id=p_operation_id
    and actor_user_id=auth.uid());
end;
$$;

revoke all on function private.prepare_product_edit(),private.touch_catalog_parent(),
  private.catalog_price_values(public.products),private.audit_catalog_price_change(),private.audit_catalog_bundle_change(),
  private.validate_catalog_price_action(jsonb),private.catalog_price_change_rows(uuid,uuid[],jsonb),
  private.validate_price_selection(uuid[]),private.catalog_price_scope(uuid,uuid[],jsonb,text)
  from public,anon,authenticated,service_role;
revoke all on function public.save_product_catalog(uuid,jsonb,jsonb,uuid[],uuid[]),
  public.save_product_catalog_with_stock(uuid,jsonb,jsonb,uuid[],uuid[],uuid,jsonb),
  public.get_product_save_result(uuid,uuid),public.preview_catalog_price_change(uuid,uuid[],jsonb),
  public.apply_catalog_price_change(uuid,uuid,uuid[],jsonb,text),public.get_catalog_price_change_result(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.save_product_catalog(uuid,jsonb,jsonb,uuid[],uuid[]),
  public.save_product_catalog_with_stock(uuid,jsonb,jsonb,uuid[],uuid[],uuid,jsonb),
  public.get_product_save_result(uuid,uuid),public.preview_catalog_price_change(uuid,uuid[],jsonb),
  public.apply_catalog_price_change(uuid,uuid,uuid[],jsonb,text),public.get_catalog_price_change_result(uuid,uuid)
  to authenticated;
