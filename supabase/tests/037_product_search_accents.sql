begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.fixture_id(n integer) returns uuid
language sql immutable as $$
  select ('37370000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data)
values (pg_temp.fixture_id(1), 'accent-search@example.test', now(), '{}');
insert into restaurants(id, name, trade_name, slug, status, whatsapp_phone_e164,
                        order_prefix, store_enabled, public_menu_enabled)
values (pg_temp.fixture_id(2), 'Almacén', 'Almacén', 'accent-search', 'active',
        '+5491111111111', 'ACS', true, true);
insert into restaurant_members(restaurant_id, user_id, role, status)
values (pg_temp.fixture_id(2), pg_temp.fixture_id(1), 'restaurant_admin', 'active');
insert into categories(id, restaurant_id, name, slug)
values (pg_temp.fixture_id(3), pg_temp.fixture_id(2), 'Almacén', 'almacen');
insert into product_families(id, restaurant_id, category_id, code, name, description, axes)
values (pg_temp.fixture_id(4), pg_temp.fixture_id(2), pg_temp.fixture_id(3),
        'FAM', 'Café', 'Café en cápsulas', array['Sabor']);
insert into products(id, restaurant_id, category_id, code, name, description, base_price_cents,
                     sort_order, family_id, variant_attributes)
select pg_temp.fixture_id(n), pg_temp.fixture_id(2), pg_temp.fixture_id(3), code, name,
       description, 1000, n, family_id, attributes::jsonb
from (values
  (10, 'AGUA', 'Agua', '', null::uuid, '{}'),
  (11, 'LATA', 'Puré de tomates', '', null, '{}'),
  (12, 'CAJA', 'Pure de tomates en caja', '', null, '{}'),
  (13, 'VAR', 'Clásico', 'Con azúcar', pg_temp.fixture_id(4), '{"Sabor":"Limón"}')
) items(n, code, name, description, family_id, attributes);

-- Exercise the actual public functions, including their different cursor formats.
create function pg_temp.catalog_page(channel text, phrase text, page_size integer, cursor_value jsonb default null)
returns jsonb language sql stable as $$
  select case channel
    when 'menu' then public.get_public_catalog_page(
      'accent-search', 'menu', null, phrase, (cursor_value #>> '{}')::uuid, page_size)
    when 'store' then public.get_public_store_catalog_page(
      'accent-search', 'all', null, phrase, cursor_value, page_size)
  end
$$;
grant execute on function pg_temp.fixture_id(integer) to anon, authenticated;
grant execute on function pg_temp.catalog_page(text, text, integer, jsonb) to anon;
set local role anon;

with first_pages as (
  select channel, phrase, pg_temp.catalog_page(channel, phrase, 1) as first_page
  from unnest(array['menu', 'store']) channel
  cross join unnest(array['pure', 'puré', 'PURÉ', 'pure de tomates']) phrase
), pages as (
  select *, pg_temp.catalog_page(channel, phrase, 1, nullif(first_page->'nextCursor', 'null'::jsonb)) as second_page
  from first_pages
)
select is(
  array[first_page #>> '{items,0,variants,0,name}', second_page #>> '{items,0,variants,0,name}'],
  array['Puré de tomates', 'Pure de tomates en caja'],
  format('%s search for "%s" pages both matching products with their original names', channel, phrase)
) from pages;

select is(
  pg_temp.catalog_page(channel, phrase, 24) #>> '{items,0,id}',
  pg_temp.fixture_id(4)::text,
  format('%s matches "%s" in family, variant and description fields', channel, phrase)
)
from unnest(array['menu', 'store']) channel
cross join unnest(array['cafe', 'capsulas', 'limon', 'azucar']) phrase;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.fixture_id(1)::text, true);
select is(
  (select array_agg(p.name order by p.sort_order)
   from public.search_admin_products(pg_temp.fixture_id(2), phrase) p),
  array['Puré de tomates', 'Pure de tomates en caja'],
  format('admin search for "%s" returns the same matching products', phrase)
)
from unnest(array['pure', 'puré', 'PURÉ', 'pure de tomates']) phrase;

select is(
  (select count(*) from public.search_admin_products(pg_temp.fixture_id(2), 'azucar')),
  1::bigint, 'admin search also matches unaccented text in a product description'
);
select set_config('request.jwt.claim.sub', pg_temp.fixture_id(99)::text, true);
select is(
  (select count(*) from public.search_admin_products(pg_temp.fixture_id(2), 'pure')),
  0::bigint, 'an unrelated authenticated user cannot read another catalog through search'
);

select * from finish();
rollback;
