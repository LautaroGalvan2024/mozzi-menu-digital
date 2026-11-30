-- Publishing a store grants its merchant access to the magazine and banner editor.
create function private.enable_campaigns_on_store_publication()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.store_enabled and old.status = 'active' then
    return null;
  end if;

  insert into private.stage_one_features as features (restaurant_id, campaigns)
  values (new.id, true)
  on conflict (restaurant_id) do update set campaigns = true
  where not features.campaigns;
  return null;
end;
$$;

revoke all on function private.enable_campaigns_on_store_publication()
  from public, anon, authenticated, service_role;

create trigger enable_campaigns_on_store_publication
after insert or update of store_enabled, status on public.restaurants
for each row when (new.store_enabled and new.status = 'active')
execute function private.enable_campaigns_on_store_publication();

insert into private.stage_one_features as features (restaurant_id, campaigns)
select id, true from public.restaurants
where store_enabled and status = 'active'
on conflict (restaurant_id) do update set campaigns = true
where not features.campaigns;
