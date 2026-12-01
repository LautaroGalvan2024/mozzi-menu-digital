-- Keep the original import transaction and its request hash. Only an existing
-- option's UPDATE changes behaviour, and only for an explicitly protected row.
do $$
declare
  definition text := pg_get_functiondef('private.import_products_without_families(uuid,jsonb,text)'::regprocedure);
  original text := 'price_delta_cents=excluded.price_delta_cents,sort_order=excluded.sort_order';
  replacement text := 'price_delta_cents=case when v_row->>''preserveExistingPrice''=''true'' then product_options.price_delta_cents else excluded.price_delta_cents end,sort_order=excluded.sort_order';
begin
  if (length(definition)-length(replace(definition,original,''))) <> length(original) then
    raise exception 'Unexpected import option writer definition';
  end if;
  execute replace(definition,original,replacement);
end;
$$;

-- Keep successful legacy replays available to their original actor. The older
-- writer must enforce the same actor check as the new submission and lookup.
do $$
declare
  definition text := pg_get_functiondef('public.import_products_batch(uuid,jsonb,text)'::regprocedure);
  original text := 'perform private.lock_catalog_codes(p_restaurant_id);';
  replacement text := original || $body$
  if batch_id_value is not null and exists (select 1 from private.catalog_import_batches b
      where b.restaurant_id=p_restaurant_id and b.batch_id=batch_id_value and b.created_by is distinct from auth.uid()) then
    raise exception using errcode='42501',message='CATALOG_IMPORT_FORBIDDEN';
  end if;$body$;
begin
  if (length(definition)-length(replace(definition,original,''))) <> length(original) then
    raise exception 'Unexpected import receipt reader definition';
  end if;
  execute replace(definition,original,replacement);
end;
$$;

-- The actor-scoped receipt is durable even if the client loses the response
-- containing a definitive business rejection. A delayed older request cannot
-- use this batch after the catalog lock is released.
create function public.submit_catalog_import(p_restaurant_id uuid,p_rows jsonb,p_mode text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  batch uuid := nullif(p_rows->>'batchId','')::uuid;
  prior private.catalog_import_batches%rowtype;
  fingerprint text;
  rejection jsonb;
begin
  if auth.uid() is null or not private.can_manage_catalog(p_restaurant_id) then
    raise exception using errcode='42501',message='CATALOG_IMPORT_FORBIDDEN';
  end if;
  if batch is null then return public.import_products_batch(p_restaurant_id,p_rows,p_mode); end if;
  if pg_column_size(p_rows)>2097152 then raise exception using errcode='22023',message='IMPORT_PAYLOAD_TOO_LARGE'; end if;
  perform private.lock_catalog_codes(p_restaurant_id);
  select * into prior from private.catalog_import_batches where restaurant_id=p_restaurant_id and batch_id=batch;
  fingerprint := 'rejected:' || encode(extensions.digest(convert_to(jsonb_build_object(
    'mode',p_mode,'rows',p_rows-'batchId')::text,'UTF8'),'sha256'),'hex');
  if found then
    if prior.created_by is distinct from auth.uid() then
      raise exception using errcode='42501',message='CATALOG_IMPORT_FORBIDDEN';
    end if;
    if prior.result->>'status'='rejected' then
      if prior.request_hash<>fingerprint then raise exception using errcode='22023',message='IMPORT_IDEMPOTENCY_CONFLICT'; end if;
      return prior.result;
    end if;
    return public.import_products_batch(p_restaurant_id,p_rows,p_mode);
  end if;
  begin
    return public.import_products_batch(p_restaurant_id,p_rows,p_mode);
  exception when others then
    if sqlerrm not in ('IMPORT_PRODUCT_CODE_EXISTS','IMPORT_PRODUCT_NOT_FOUND','IMPORT_VALUE_INVALID',
      'CATALOG_PROMO_ABOVE_BASE','IMPORT_REVIEW_CHANGED','IMPORT_PRODUCT_IDENTITY_CONFLICT',
      'IMPORT_DUPLICATE_PRODUCT','IMPORT_ROW_REFERENCE_INVALID','IMPORT_PRODUCT_REFERENCE_INVALID',
      'IMPORT_LIMIT_EXCEEDED','IMPORT_MODE_INVALID','IMPORT_CATEGORY_INVALID','IMPORT_OPTION_GROUP_INVALID',
      'IMPORT_OPTION_INVALID','IMPORT_PRODUCT_INVALID','PRODUCT_CODE_INVALID') then raise; end if;
    rejection := jsonb_build_object('status','rejected','batchId',batch,'replacementBatchId',gen_random_uuid(),'code',sqlerrm);
  end;
  insert into private.catalog_import_batches(restaurant_id,batch_id,request_hash,result,created_by)
    values(p_restaurant_id,batch,fingerprint,rejection,auth.uid());
  return rejection;
end;
$$;
revoke all on function public.submit_catalog_import(uuid,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.submit_catalog_import(uuid,jsonb,text) to authenticated;

create or replace function public.get_catalog_import_result(p_restaurant_id uuid,p_batch_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not private.can_manage_catalog(p_restaurant_id) then
    raise exception using errcode='42501',message='CATALOG_IMPORT_FORBIDDEN';
  end if;
  return (select result from private.catalog_import_batches
    where restaurant_id=p_restaurant_id and batch_id=p_batch_id and created_by=auth.uid());
end;
$$;
