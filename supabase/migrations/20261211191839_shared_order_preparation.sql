-- Tenant opt-in. An absent row and an explicitly disabled row both leave the local checklist in use.
create table private.shared_order_preparation_flags (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  enabled boolean not null default false
);

create table private.shared_order_preparation_items (
  order_item_id uuid primary key,
  restaurant_id uuid not null,
  state text not null check (state in ('pending', 'prepared', 'shortage')),
  revision integer not null check (revision > 0),
  updated_at timestamptz not null,
  updated_by uuid references auth.users(id) on delete set null,
  foreign key (order_item_id, restaurant_id) references public.order_items(id, restaurant_id) on delete cascade
);

create index shared_order_preparation_current_shortage_idx
  on private.shared_order_preparation_items (restaurant_id, order_item_id)
  where state = 'shortage';
create index shared_order_preparation_actor_idx
  on private.shared_order_preparation_items (updated_by);

alter table private.shared_order_preparation_flags enable row level security;
alter table private.shared_order_preparation_items enable row level security;
revoke all on private.shared_order_preparation_flags, private.shared_order_preparation_items
  from public, anon, authenticated, service_role;

create function private.check_shared_order_preparation_access(p_restaurant_id uuid)
returns void
language plpgsql stable security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null or private.can_manage_orders(p_restaurant_id) is not true then
    raise exception using errcode = '42501', message = 'SHARED_PREPARATION_FORBIDDEN';
  end if;
end;
$$;

create function private.shared_order_preparation_item_json(
  p_order_item_id uuid, p_state text, p_revision integer, p_updated_at timestamptz, p_updated_by uuid
)
returns jsonb
language sql stable security invoker
set search_path = ''
begin atomic
  select jsonb_build_object(
    'orderItemId', p_order_item_id,
    'state', coalesce(p_state, 'pending'),
    'revision', coalesce(p_revision, 0),
    'updatedAt', p_updated_at,
    'updatedBy', p_updated_by
  );
end;

create function private.read_shared_order_preparation(p_restaurant_id uuid, p_order_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform private.check_shared_order_preparation_access(p_restaurant_id);

  if not exists (
    select 1
    from private.shared_order_preparation_flags f
    join public.orders o on o.restaurant_id = f.restaurant_id
    where f.restaurant_id = p_restaurant_id and f.enabled
      and o.id = p_order_id and o.channel = 'store' and o.status = 'accepted'
  ) then
    return jsonb_build_object('enabled', false, 'items', '[]'::jsonb);
  end if;

  return (
    select jsonb_build_object('enabled', true, 'items', coalesce(jsonb_agg(
      private.shared_order_preparation_item_json(i.id, s.state, s.revision, s.updated_at, s.updated_by)
      order by i.created_at, i.id
    ), '[]'::jsonb))
    from public.order_items i
    left join private.shared_order_preparation_items s
      on s.order_item_id = i.id and s.restaurant_id = i.restaurant_id
    where i.restaurant_id = p_restaurant_id and i.order_id = p_order_id
  );
end;
$$;

create function private.write_shared_order_preparation_item(
  p_restaurant_id uuid, p_order_id uuid, p_order_item_id uuid, p_state text, p_expected_revision integer
)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_item private.shared_order_preparation_items%rowtype;
begin
  perform private.check_shared_order_preparation_access(p_restaurant_id);
  if p_state is null or p_state not in ('pending', 'prepared', 'shortage')
    or p_expected_revision is null or p_expected_revision < 0 then
    raise exception using errcode = '22023', message = 'SHARED_PREPARATION_INVALID';
  end if;

  -- Share locks keep eligibility stable during the write, and still allow two
  -- operators to prepare different items of the same order concurrently.
  perform 1 from private.shared_order_preparation_flags f
    where f.restaurant_id = p_restaurant_id and f.enabled
    for share;
  if not found then
    raise exception using errcode = '42501', message = 'SHARED_PREPARATION_DISABLED';
  end if;

  perform 1 from public.orders o
    where o.restaurant_id = p_restaurant_id and o.id = p_order_id
      and o.channel = 'store' and o.status = 'accepted'
    for share;
  if not found then
    raise exception using errcode = '22023', message = 'SHARED_PREPARATION_ORDER_UNAVAILABLE';
  end if;

  perform 1 from public.order_items i
    where i.restaurant_id = p_restaurant_id and i.order_id = p_order_id and i.id = p_order_item_id
    for share;
  if not found then
    raise exception using errcode = '22023', message = 'SHARED_PREPARATION_ITEM_NOT_FOUND';
  end if;

  if p_expected_revision = 0 then
    insert into private.shared_order_preparation_items (
      order_item_id, restaurant_id, state, revision, updated_at, updated_by
    ) values (p_order_item_id, p_restaurant_id, p_state, 1, clock_timestamp(), v_actor)
    on conflict (order_item_id) do nothing
    returning * into v_item;
  else
    update private.shared_order_preparation_items s
    set state = p_state, revision = s.revision + 1, updated_at = clock_timestamp(), updated_by = v_actor
    where s.order_item_id = p_order_item_id and s.restaurant_id = p_restaurant_id
      and s.revision = p_expected_revision
    returning s.* into v_item;
  end if;

  if found then
    return jsonb_build_object('outcome', 'saved', 'item',
      private.shared_order_preparation_item_json(
        p_order_item_id, v_item.state, v_item.revision, v_item.updated_at, v_item.updated_by
      ));
  end if;

  select s.* into v_item
  from private.shared_order_preparation_items s
  where s.order_item_id = p_order_item_id and s.restaurant_id = p_restaurant_id;
  return jsonb_build_object('outcome', 'conflict', 'item',
    private.shared_order_preparation_item_json(
      p_order_item_id, v_item.state, v_item.revision, v_item.updated_at, v_item.updated_by
    ));
end;
$$;

create function private.read_shared_order_preparation_queue(p_restaurant_id uuid, p_order_ids uuid[])
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform private.check_shared_order_preparation_access(p_restaurant_id);
  if p_order_ids is null or cardinality(p_order_ids) > 100 then
    raise exception using errcode = '22023', message = 'SHARED_PREPARATION_QUEUE_INVALID';
  end if;

  if not exists (
    select 1 from private.shared_order_preparation_flags f where f.restaurant_id = p_restaurant_id and f.enabled
  ) then
    return jsonb_build_object('enabled', false, 'orders', '[]'::jsonb);
  end if;

  return (
    with counts as (
      select o.id, count(i.id) as total,
        count(*) filter (where s.state = 'prepared') as prepared,
        count(*) filter (where s.state = 'shortage') as shortages
      from public.orders o
      left join public.order_items i on i.order_id = o.id and i.restaurant_id = o.restaurant_id
      left join private.shared_order_preparation_items s
        on s.order_item_id = i.id and s.restaurant_id = i.restaurant_id
      where o.restaurant_id = p_restaurant_id and o.id = any(p_order_ids)
        and o.channel = 'store' and o.status = 'accepted'
      group by o.id
    )
    select jsonb_build_object('enabled', true, 'orders', coalesce(jsonb_agg(jsonb_build_object(
      'orderId', counts.id, 'total', counts.total, 'prepared', counts.prepared, 'shortages', counts.shortages
    ) order by counts.id), '[]'::jsonb))
    from counts
  );
end;
$$;

-- Parsed invoker wrappers bind the authorized private functions at creation time.
-- The private schema remains unavailable through the Data API or direct role access.
create function public.get_shared_order_preparation(p_restaurant_id uuid, p_order_id uuid)
returns jsonb language sql stable security invoker set search_path = ''
begin atomic
  select private.read_shared_order_preparation(p_restaurant_id, p_order_id);
end;

create function public.set_shared_order_preparation_item(
  p_restaurant_id uuid, p_order_id uuid, p_order_item_id uuid, p_state text, p_expected_revision integer
)
returns jsonb language sql volatile security invoker set search_path = ''
begin atomic
  select private.write_shared_order_preparation_item(
    p_restaurant_id, p_order_id, p_order_item_id, p_state, p_expected_revision
  );
end;

create function public.get_shared_order_preparation_queue(p_restaurant_id uuid, p_order_ids uuid[])
returns jsonb language sql stable security invoker set search_path = ''
begin atomic
  select private.read_shared_order_preparation_queue(p_restaurant_id, p_order_ids);
end;

revoke all on function private.check_shared_order_preparation_access(uuid),
  private.shared_order_preparation_item_json(uuid, text, integer, timestamptz, uuid),
  private.read_shared_order_preparation(uuid, uuid),
  private.write_shared_order_preparation_item(uuid, uuid, uuid, text, integer),
  private.read_shared_order_preparation_queue(uuid, uuid[]),
  public.get_shared_order_preparation(uuid, uuid),
  public.set_shared_order_preparation_item(uuid, uuid, uuid, text, integer),
  public.get_shared_order_preparation_queue(uuid, uuid[])
  from public, anon, authenticated, service_role;

grant execute on function private.read_shared_order_preparation(uuid, uuid),
  private.write_shared_order_preparation_item(uuid, uuid, uuid, text, integer),
  private.read_shared_order_preparation_queue(uuid, uuid[]),
  public.get_shared_order_preparation(uuid, uuid),
  public.set_shared_order_preparation_item(uuid, uuid, uuid, text, integer),
  public.get_shared_order_preparation_queue(uuid, uuid[])
  to authenticated;
