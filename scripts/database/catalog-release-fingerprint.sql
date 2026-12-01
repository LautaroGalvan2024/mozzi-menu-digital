-- Read-only comparison across releases. Output contains row counts and SHA-256 only.
-- The editor revision is schema metadata added by the December 2026 release.
with catalog_rows(source, value) as (
  select 'products', to_jsonb(p) - 'edit_revision' from public.products p
  union all select 'categories', to_jsonb(t) from public.categories t
  union all select 'families', to_jsonb(t) from public.product_families t
  union all select 'packs', to_jsonb(t) from public.product_quantity_prices t
  union all select 'option_groups', to_jsonb(t) from public.product_option_groups t
  union all select 'options', to_jsonb(t) from public.product_options t
  union all select 'offer_positions', to_jsonb(t) from private.store_offer_positions t
  union all select 'inventory_balances', to_jsonb(t) from public.inventory_balances t
  union all select 'order_items', to_jsonb(t) from public.order_items t
  union all select 'order_item_options', to_jsonb(t) from public.order_item_options t
), row_hashes as (
  select source, encode(sha256(convert_to(value::text, 'UTF8')), 'hex') as row_hash from catalog_rows
), sources(source) as (
  values ('products'), ('categories'), ('families'), ('packs'), ('option_groups'),
    ('options'), ('offer_positions'), ('inventory_balances'), ('order_items'), ('order_item_options')
)
select s.source, count(r.row_hash) as row_count,
  encode(sha256(convert_to(coalesce(string_agg(r.row_hash, '' order by r.row_hash collate "C"), ''), 'UTF8')), 'hex') as sha256
from sources s left join row_hashes r using (source)
group by s.source order by s.source collate "C";
