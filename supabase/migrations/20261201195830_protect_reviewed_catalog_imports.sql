-- Keep one implementation of SKU allocation, family validation and batch receipts.
alter function public.import_products_batch(uuid,jsonb,text) set schema private;
revoke all on function private.import_products_batch(uuid,jsonb,text) from public,anon,authenticated,service_role;

create function public.import_products_batch(p_restaurant_id uuid,p_rows jsonb,p_mode text default 'upsert')
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  batch_id_value uuid := nullif(p_rows->>'batchId','')::uuid;
  item jsonb;
  items jsonb := case when jsonb_typeof(p_rows)='array' then p_rows else p_rows->'products' end;
  matched public.products%rowtype;
  expected jsonb;
  result jsonb;
  previous_operation text := current_setting('app.catalog_price_operation',true);
begin
  if auth.uid() is null or not private.can_manage_catalog(p_restaurant_id) then
    raise exception using errcode='42501', message='CATALOG_IMPORT_FORBIDDEN';
  end if;
  perform private.lock_catalog_codes(p_restaurant_id);
  -- The original receipt checks the hash of the entire request, including versions.
  -- Recover it before checking mutable rows, which might have changed since commit.
  if batch_id_value is not null and exists(select 1 from private.catalog_import_batches b
      where b.restaurant_id=p_restaurant_id and b.batch_id=batch_id_value) then
    return private.import_products_batch(p_restaurant_id,p_rows,p_mode);
  end if;
  if pg_column_size(p_rows) > 2097152 then
    raise exception using errcode='22023', message='IMPORT_PAYLOAD_TOO_LARGE';
  end if;
  -- Older SQL integrations could attach options to an existing SKU outside the reviewed rows.
  if batch_id_value is null and exists (
    select 1 from jsonb_array_elements(coalesce(p_rows->'optionGroups','[]') || coalesce(p_rows->'options','[]')) child
    join public.products p on p.restaurant_id=p_restaurant_id and p.deleted_at is null
      and lower(p.code)=lower(btrim(child->>'productCode'))
    where not exists(select 1 from jsonb_array_elements(items) parent
      where lower(btrim(parent->>'code'))=lower(p.code) or parent->>'id'=p.id::text)
  ) then
    raise exception using errcode='PT409', message='IMPORT_REVIEW_CHANGED';
  end if;
  if p_mode in ('update','upsert') and jsonb_typeof(items)='array' then
    if jsonb_array_length(items)>500 then
      raise exception using errcode='22023', message='IMPORT_LIMIT_EXCEEDED';
    end if;
    for item in select value from jsonb_array_elements(items) loop
      select p.* into matched from public.products p
      where p.restaurant_id=p_restaurant_id and p.deleted_at is null and
        (case when nullif(item->>'id','') is not null then p.id=(item->>'id')::uuid
          else lower(p.code)=lower(nullif(btrim(item->>'code'),'')) end)
      for update;
      expected:=item->'expectedProduct';
      if matched.id is not null and expected is distinct from jsonb_build_object('id',matched.id,'revision',matched.edit_revision)
        or matched.id is null and expected is not null and expected <> 'null'::jsonb then
        raise exception using errcode='PT409', message='IMPORT_REVIEW_CHANGED';
      end if;
    end loop;
  end if;
  perform set_config('app.catalog_price_operation',coalesce(batch_id_value::text,''),true);
  result := private.import_products_batch(p_restaurant_id,p_rows,p_mode);
  perform set_config('app.catalog_price_operation',coalesce(previous_operation,''),true);
  return result;
end;
$$;
revoke all on function public.import_products_batch(uuid,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.import_products_batch(uuid,jsonb,text) to authenticated;
