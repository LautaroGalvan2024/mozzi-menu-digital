begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.fixture_id(n integer) returns uuid
language sql immutable as $$
  select ('39390000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

insert into restaurants(id, name, trade_name, slug, status, whatsapp_phone_e164,
                        order_prefix, store_enabled, public_menu_enabled)
values
  (pg_temp.fixture_id(1), 'Almacén', 'Almacén', 'store-token-search', 'active',
   '+5491111111111', 'STS', true, true),
  (pg_temp.fixture_id(2), 'Otro', 'Otro', 'store-token-other', 'active',
   '+5491111111112', 'STO', true, true);
insert into categories(id, restaurant_id, name, slug, sort_order)
values
  (pg_temp.fixture_id(10), pg_temp.fixture_id(1), 'Almacén', 'almacen', 1),
  (pg_temp.fixture_id(11), pg_temp.fixture_id(1), 'Conservas', 'conservas', 8),
  (pg_temp.fixture_id(12), pg_temp.fixture_id(2), 'Conservas', 'conservas', 1);
insert into product_families(id, restaurant_id, category_id, code, name, description, axes)
values (pg_temp.fixture_id(13), pg_temp.fixture_id(1), pg_temp.fixture_id(10),
        'CAFE', 'Café de los Andes', 'Cápsulas de café', array['Sabor']);

insert into products(id, restaurant_id, category_id, code, name, description, base_price_cents,
                     sort_order, promotional_price_cents, active, family_id, variant_attributes)
select pg_temp.fixture_id(n), pg_temp.fixture_id(restaurant), pg_temp.fixture_id(category),
       code, name, description, 1000, n, promo, active, family_id, attributes::jsonb
from (values
  (20, 1, 11, '7798079670059', 'Puré de tomate Don Francisco Botella 950g', '', 900, true, null::uuid, '{}'),
  (21, 1, 10, 'PACK-7798079670059', 'Pack mixto', '', null::integer, true, null::uuid, '{}'),
  (22, 1, 10, 'VAR-VERDE', 'Clásico', '', null::integer, true, pg_temp.fixture_id(13), '{"Sabor":"Limón"}'),
  (23, 1, 11, 'SIN-VERDURA', 'Puré Don Francisco Botella 950g', '', null::integer, true, null::uuid, '{}'),
  (24, 1, 11, 'OCULTO', 'Puré de tomate Don Francisco Botella 950g', '', null::integer, false, null::uuid, '{}'),
  (25, 2, 12, 'OTRO', 'Puré de tomate Don Francisco Botella 950g', '', null::integer, true, null::uuid, '{}'),
  (26, 1, 10, 'CANA', 'Caña de azúcar', '', null::integer, true, null::uuid, '{}')
) fixtures(n, restaurant, category, code, name, description, promo, active, family_id, attributes);

insert into products(id, restaurant_id, category_id, code, name, base_price_cents, sort_order)
select pg_temp.fixture_id(n), pg_temp.fixture_id(1), pg_temp.fixture_id(10),
       'RB-' || n, 'Pack de cereal Río Bravo ' || n, 1000, n
from generate_series(1000, 1519) n;

grant execute on function pg_temp.fixture_id(integer) to anon;
set local role anon;

select is(
  public.get_public_store_catalog_page('store-token-search', 'all', null, 'FRANCISCO   950g tomáte PURE') #>> '{items,0,variants,0,code}',
  '7798079670059',
  'noncontiguous terms match without word order or accents'
);
select is(
  jsonb_array_length(public.get_public_store_catalog_page('store-token-search', 'all', null, 'FRANCISCO 950g tomate PURE')->'items'),
  1, 'all terms are required and unpublished/other-tenant products do not leak'
);
select is(
  public.get_public_store_catalog_page('store-token-search', 'all', null, 'limon cápsulas CLASICO') #>> '{items,0,variants,0,code}',
  'VAR-VERDE', 'terms can span a variant name, its value and the family description'
);
select is(
  public.get_public_store_catalog_page('store-token-search', 'all', null, 'azucar CAÑA') #>> '{items,0,variants,0,code}',
  'CANA', 'tokenization preserves Spanish ñ'
);

with first as (
  select public.get_public_store_catalog_page('store-token-search', 'all', null, '7798079670059', null, 1) as data
), second as (
  select public.get_public_store_catalog_page('store-token-search', 'all', null, '7798079670059', data->'nextCursor', 1) as data from first
)
select is(
  array[first.data #>> '{items,0,variants,0,code}', second.data #>> '{items,0,variants,0,code}'],
  array['7798079670059', 'PACK-7798079670059'],
  'an exact barcode precedes earlier-category partial matches and continues normally'
) from first cross join second;
select is(
  public.get_public_store_catalog_page('store-token-search', 'all', pg_temp.fixture_id(10), '7798079670059') #>> '{items,0,variants,0,code}',
  'PACK-7798079670059', 'an exact match outside the selected category cannot bypass the filter'
);
select is(
  public.get_public_store_catalog_page('store-token-search', 'offers', null, 'francisco tomate') #>> '{items,0,variants,0,code}',
  '7798079670059', 'search continues to respect the offers filter'
);
select is(
  jsonb_array_length(public.get_public_catalog_page('store-token-search', 'menu', null, 'francisco 950g tomate pure')->'items'),
  0, 'menu uses its unchanged phrase search rather than store token matching'
);
reset role;
select ok(
  not has_function_privilege('anon','private.store_catalog_search_ids(uuid,text)','execute'),
  'store search helper remains private'
);
set local role anon;

with recursive pages as (
  select public.get_public_store_catalog_page('store-token-search', 'all', null, 'bravo pack RIO', null, 48) as data
  union all
  select public.get_public_store_catalog_page('store-token-search', 'all', null, 'bravo pack RIO', data->'nextCursor', 48)
  from pages where data->'nextCursor' <> 'null'::jsonb
), products_found as (
  select item->>'id' as id from pages cross join lateral jsonb_array_elements(data->'items') item
)
select is(
  array[count(*), count(distinct id)], array[520::bigint, 520::bigint],
  'more than 500 matching products are paginated with neither omissions nor duplicates'
) from products_found;

select * from finish();
rollback;
