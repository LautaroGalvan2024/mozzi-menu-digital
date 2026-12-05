-- Compare Spanish search text in its canonical Unicode form. Only the acute
-- accent on a vowel is optional. Product labels, SKUs and sort keys stay intact.
create function private.catalog_search_text(p_text text)
returns text
language sql immutable strict parallel safe security invoker
return translate(lower(normalize(p_text)), 'ÁÉÍÓÚáéíóúÑ', 'aeiouaeiouñ');

revoke all on function private.catalog_search_text(text) from public, anon, authenticated, service_role;
grant execute on function private.catalog_search_text(text) to authenticated, service_role;

-- Each field has its own trigram operator class so a phrase matches within one
-- field. The original lower(...) indexes still serve other catalog queries.
create index products_search_text_trgm_idx on public.products using gin (
  private.catalog_search_text(name) extensions.gin_trgm_ops,
  private.catalog_search_text(code) extensions.gin_trgm_ops,
  private.catalog_search_text(description) extensions.gin_trgm_ops,
  private.catalog_search_text(variant_attributes::text) extensions.gin_trgm_ops
) where deleted_at is null;

create index product_families_search_text_trgm_idx on public.product_families using gin (
  private.catalog_search_text(name) extensions.gin_trgm_ops,
  private.catalog_search_text(code) extensions.gin_trgm_ops,
  private.catalog_search_text(description) extensions.gin_trgm_ops
) where active;

-- A table-valued invoker RPC keeps the same RLS, projections, embedding, exact
-- count and pagination as the product table. The parsed SQL body binds the
-- private helper without granting authenticated users access to its schema.
create function public.search_admin_products(p_restaurant_id uuid, p_search text)
returns setof public.products
language sql stable security invoker
begin atomic
  select p.*
  from public.products p
  cross join (values ('%' || private.catalog_search_text(nullif(btrim(p_search), '')) || '%')) s(pattern)
  where p.restaurant_id = p_restaurant_id and p.deleted_at is null
    and (s.pattern is null
      or private.catalog_search_text(p.name) like s.pattern
      or private.catalog_search_text(p.code) like s.pattern
      or private.catalog_search_text(p.description) like s.pattern);
end;

revoke all on function public.search_admin_products(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.search_admin_products(uuid,text) to authenticated;

-- Search products and families independently so each branch can use its own
-- trigram index. Callers use these IDs only for membership before grouping.
create function private.public_catalog_search_ids(p_restaurant_id uuid, p_search text)
returns table(product_id uuid)
language sql stable security invoker
begin atomic
  with search as not materialized (
    select '%' || private.catalog_search_text(p_search) || '%' as pattern
  )
  select p.id
  from public.products p cross join search s
  where p.restaurant_id = p_restaurant_id and p.deleted_at is null and p.active
    and (private.catalog_search_text(p.name) like s.pattern
      or private.catalog_search_text(p.code) like s.pattern
      or private.catalog_search_text(p.description) like s.pattern
      or private.catalog_search_text(p.variant_attributes::text) like s.pattern)
  union all
  select p.id
  from public.product_families f
  join public.products p on p.restaurant_id = f.restaurant_id and p.family_id = f.id
  cross join search s
  where f.restaurant_id = p_restaurant_id and f.active and p.deleted_at is null and p.active
    and (private.catalog_search_text(f.name) like s.pattern
      or private.catalog_search_text(f.code) like s.pattern
      or private.catalog_search_text(f.description) like s.pattern);
end;

revoke all on function private.public_catalog_search_ids(uuid,text) from public, anon, authenticated, service_role;

create or replace function public.get_public_catalog_page(
  p_restaurant_slug text,
  p_channel text default 'menu',
  p_category_id uuid default null,
  p_search text default null,
  p_after_group_id uuid default null,
  p_limit integer default 24
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid;
  v_revision bigint;
  v_group_ids uuid[] := '{}'::uuid[];
  v_page_ids uuid[] := '{}'::uuid[];
  v_search text := nullif(btrim(p_search), '');
  v_cursor_found boolean;
  v_has_more boolean := false;
  v_next_cursor uuid;
begin
  if p_channel is null or p_channel not in ('menu', 'store') then
    return null;
  end if;
  if p_limit is null or p_limit not between 1 and 48 then
    raise exception using errcode = '22023', message = 'CATALOG_LIMIT_INVALID';
  end if;
  if p_search is not null and char_length(btrim(p_search)) > 120 then
    raise exception using errcode = '22023', message = 'CATALOG_SEARCH_INVALID';
  end if;

  select r.id, cr.revision
  into v_restaurant_id, v_revision
  from public.restaurants r
  join private.catalog_revisions cr on cr.restaurant_id = r.id
  where r.slug = lower(btrim(p_restaurant_slug))
    and private.commerce_channel_published(r.id, p_channel);

  if not found then return null; end if;

  if p_category_id is not null and not exists (
    select 1 from public.categories c
    where c.id = p_category_id
      and c.restaurant_id = v_restaurant_id
      and c.deleted_at is null
      and c.active
  ) then
    raise exception using errcode = '22023', message = 'CATALOG_CATEGORY_INVALID';
  end if;

  if p_after_group_id is not null then
    select exists(
      select 1
      from public.products p
      join public.categories c
        on c.id = p.category_id
       and c.restaurant_id = p.restaurant_id
       and c.deleted_at is null
       and c.active
      left join public.product_families f
        on f.id = p.family_id and f.restaurant_id = p.restaurant_id
      where p.restaurant_id = v_restaurant_id
        and p.deleted_at is null
        and p.active
        and (f.id is null or f.active)
        and coalesce(p.family_id, p.id) = p_after_group_id
        and (p_category_id is null or p.category_id = p_category_id)
        and (v_search is null or p.id in (
          select product_id from private.public_catalog_search_ids(v_restaurant_id, v_search)
        ))
    ) into v_cursor_found;
    if not v_cursor_found then
      raise exception using errcode = '22023', message = 'CATALOG_CURSOR_INVALID';
    end if;
  end if;

  with candidates as (
    select
      coalesce(p.family_id, p.id) as group_id,
      c.sort_order as category_sort_order,
      lower(c.name) as category_name,
      c.id as category_id,
      case when bool_or(p.featured) then 0 else 1 end as featured_rank,
      min(p.sort_order) as group_sort_order,
      lower(coalesce(max(f.name), min(p.name))) as group_name
    from public.products p
    join public.categories c
      on c.id = p.category_id
     and c.restaurant_id = p.restaurant_id
     and c.deleted_at is null
     and c.active
    left join public.product_families f
      on f.id = p.family_id and f.restaurant_id = p.restaurant_id
    where p.restaurant_id = v_restaurant_id
      and p.deleted_at is null
      and p.active
      and (f.id is null or f.active)
      and (p_category_id is null or p.category_id = p_category_id)
      and (v_search is null or p.id in (
        select product_id from private.public_catalog_search_ids(v_restaurant_id, v_search)
      ))
    group by coalesce(p.family_id, p.id), c.sort_order, lower(c.name), c.id
  ),
  anchor as (
    select * from candidates where group_id = p_after_group_id
  ),
  selected as (
    select candidates.*
    from candidates
    where p_after_group_id is null
       or (
        candidates.category_sort_order,
        candidates.category_name,
        candidates.category_id,
        candidates.featured_rank,
        candidates.group_sort_order,
        candidates.group_name,
        candidates.group_id
      ) > (
        select
          anchor.category_sort_order,
          anchor.category_name,
          anchor.category_id,
          anchor.featured_rank,
          anchor.group_sort_order,
          anchor.group_name,
          anchor.group_id
        from anchor
      )
    order by category_sort_order, category_name, category_id, featured_rank,
      group_sort_order, group_name, group_id
    limit p_limit + 1
  )
  select coalesce(array_agg(group_id order by category_sort_order, category_name,
    category_id, featured_rank, group_sort_order, group_name, group_id), '{}'::uuid[])
  into v_group_ids
  from selected;

  v_has_more := cardinality(v_group_ids) > p_limit;
  v_page_ids := coalesce(v_group_ids[1:p_limit], '{}'::uuid[]);
  if v_has_more then
    v_next_cursor := v_page_ids[cardinality(v_page_ids)];
  end if;

  return jsonb_build_object(
    'revision', v_revision,
    'items', private.public_catalog_groups(v_restaurant_id, v_page_ids),
    'nextCursor', v_next_cursor
  );
end;
$$;

create or replace function private.store_catalog_candidates(
  p_restaurant_id uuid, p_section text, p_category_id uuid, p_search text,
  p_now timestamptz, p_details boolean
)
returns table (
  group_id uuid, offer_position integer, category_sort_order integer, category_name text,
  category_id uuid, featured_rank integer, group_sort_order integer, group_name text,
  display_name text, image_path text, price bigint
)
language sql stable security invoker
as $$
  with scoped_products as (
    select
      p.id,
      p.family_id,
      p.category_id,
      p.name,
      p.code,
      p.description,
      p.variant_attributes,
      p.base_price_cents,
      p.promotional_price_cents,
      p.promotion_starts_at,
      p.promotion_ends_at,
      p.quantity_threshold_minimum,
      p.quantity_threshold_unit_price_cents,
      p.featured,
      p.sort_order,
      coalesce(f.image_path, p.image_path) as image_path,
      c.sort_order as category_sort_order,
      lower(c.name) as category_name,
      f.name as family_name,
      f.code as family_code,
      f.description as family_description,
      case
        when r.inventory_mode = 'never_enabled' and r.inventory_cutover_id is null
          then p.available
        else p.available
          and r.inventory_mode = 'enforced'
          and r.inventory_cutover_id is null
          and (b.on_hand is null or b.on_hand > b.reserved)
      end as purchasable,
      case
        when p.promotional_price_cents is not null
          and (p.promotion_starts_at is null or p.promotion_starts_at <= p_now)
          and (p.promotion_ends_at is null or p.promotion_ends_at > p_now)
          then p.promotional_price_cents
        else p.base_price_cents
      end as current_price_cents
    from public.products p
    join public.categories c
      on c.id = p.category_id
     and c.restaurant_id = p.restaurant_id
     and c.deleted_at is null
     and c.active
    join public.restaurants r on r.id = p.restaurant_id
    left join public.product_families f
      on f.id = p.family_id
     and f.restaurant_id = p.restaurant_id
    left join public.inventory_balances b
      on b.restaurant_id = p.restaurant_id
     and b.product_id = p.id
    where p.restaurant_id = p_restaurant_id
      and p.deleted_at is null
      and p.active
      and (f.id is null or f.active)
      and (p_category_id is null or p.category_id = p_category_id)
      and (p_search is null or p.id in (
        select product_id from private.public_catalog_search_ids(p_restaurant_id, p_search)
      ))
  ),
  flagged_products as (
    select
      p.*,
      (
        (p.promotional_price_cents is not null
          and p.promotional_price_cents < p.base_price_cents
          and (p.promotion_starts_at is null or p.promotion_starts_at <= p_now)
          and (p.promotion_ends_at is null or p.promotion_ends_at > p_now))
        or (p.quantity_threshold_minimum is not null
          and p.quantity_threshold_unit_price_cents < p.current_price_cents)
        or (p.quantity_threshold_minimum is null and exists (
          select 1
          from public.product_quantity_prices q
          where q.restaurant_id = p_restaurant_id
            and q.product_id = p.id
            and q.active
            and q.total_price_cents < q.quantity::bigint * p.current_price_cents
        ))
      ) as has_offer
    from scoped_products p
  ),
  candidates as (
    select
      coalesce(p.family_id, p.id) as group_id,
      p.category_sort_order,
      p.category_name,
      p.category_id,
      case when bool_or(p.featured) then 0 else 1 end as featured_rank,
      min(p.sort_order) as group_sort_order,
      coalesce(max(p.family_name), min(p.name)) as display_name,
      (array_agg(p.image_path order by p.current_price_cents, p.featured desc, p.sort_order, p.name, p.id)
        filter (where p_details and p.purchasable and p.has_offer))[1] as image_path,
      min(p.current_price_cents) filter (where p_details and p.purchasable and p.has_offer) as price
    from flagged_products p
    group by coalesce(p.family_id, p.id), p.category_sort_order,
      p.category_name, p.category_id
    having p_section = 'all'
      or (p_section = 'featured'
        and bool_or(p.featured)
        and bool_or(p.purchasable))
      or (p_section = 'offers'
        and bool_or(p.purchasable and p.has_offer))
  )

  select g.group_id, coalesce(pos.position, 2147483647), g.category_sort_order,
    g.category_name, g.category_id, g.featured_rank, g.group_sort_order,
    lower(g.display_name), g.display_name, g.image_path, g.price
  from candidates g
  left join private.store_offer_positions pos
    on p_section = 'offers' and p_category_id is null and p_search is null
   and pos.restaurant_id = p_restaurant_id and pos.group_id = g.group_id
$$;

-- Open clients cache search pages until their catalog revision changes.
update private.catalog_revisions
set revision = revision + 1, updated_at = clock_timestamp();
