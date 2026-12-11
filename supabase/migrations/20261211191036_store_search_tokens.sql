-- Store-only terms may match any indexed product or family field. Use the
-- longest term to seed the existing trigram search, then check the remaining
-- terms against only those products, including their active family.
create function private.store_catalog_search_ids(p_restaurant_id uuid, p_search text)
returns table(product_id uuid)
language sql stable security invoker
begin atomic
  with terms as materialized (
    select distinct token
    from regexp_split_to_table(private.catalog_search_text(p_search), '[[:space:][:punct:]·’‘“”–—]+') as split(token)
    where token <> ''
  ), seed as (
    select token from terms order by char_length(token) desc, token limit 1
  ), matches as (
    select distinct hit.product_id
    from seed
    cross join lateral private.public_catalog_search_ids(p_restaurant_id, seed.token) hit
  ), documents as materialized (
    select p.id,
      private.catalog_search_text(concat_ws(' ', p.name, p.code, p.description,
        p.variant_attributes::text, f.name, f.code, f.description)) as searchable
    from matches
    join public.products p on p.id = matches.product_id and p.restaurant_id = p_restaurant_id
    left join public.product_families f
      on f.id = p.family_id and f.restaurant_id = p_restaurant_id and f.active
  )
  select documents.id
  from documents
  where not exists (select 1 from terms where strpos(documents.searchable, terms.token) = 0);
end;

revoke all on function private.store_catalog_search_ids(uuid,text) from public, anon, authenticated, service_role;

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
      and (p_search is null or lower(btrim(p.code)) = p_search or p.id in (
        select product_id from private.store_catalog_search_ids(p_restaurant_id, p_search)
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
      bool_or(p_search is not null and lower(btrim(p.code)) = p_search) as exact_code,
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

  select g.group_id,
    -- Search scopes have no manual offer positions. Use the existing leading
    -- cursor sort key to put an exact product SKU/EAN ahead of text matches.
    case when g.exact_code then 0 else coalesce(pos.position, 2147483647) end,
    g.category_sort_order,
    g.category_name, g.category_id, g.featured_rank, g.group_sort_order,
    lower(g.display_name), g.display_name, g.image_path, g.price
  from candidates g
  left join private.store_offer_positions pos
    on p_section = 'offers' and p_category_id is null and p_search is null
   and pos.restaurant_id = p_restaurant_id and pos.group_id = g.group_id
$$;

-- Existing store clients revisit search results when the catalog revision changes.
update private.catalog_revisions cr
set revision = cr.revision + 1, updated_at = clock_timestamp()
from public.restaurants r
where r.id = cr.restaurant_id and r.store_enabled;
