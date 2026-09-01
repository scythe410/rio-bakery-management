-- Authorization hardening ---------------------------------------------------
-- RLS is the boundary for the Data API as well as the web UI.  An inactive
-- profile must therefore have no business/role context at all.
create or replace function public.current_business_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select business_id from public.profiles where id = auth.uid() and active
$$;

create or replace function public.current_counter_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select counter_id from public.profiles where id = auth.uid() and active
$$;

create or replace function public."current_role"()
returns public.user_role language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'owner' from public.profiles where id = auth.uid() and active), false)
$$;

create or replace function public.is_owner_or_manager()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select role in ('owner', 'manager') from public.profiles where id = auth.uid() and active), false)
$$;

create or replace function public.current_counter_kind()
returns public.counter_kind language sql stable security definer set search_path = '' as $$
  select c.kind
  from public.profiles p
  join public.counters c on c.id = p.counter_id
  where p.id = auth.uid() and p.active
$$;

-- Only an owner may alter identities.  A manager-wide UPDATE policy allowed
-- a manager to promote themselves to owner through the exposed Data API.
drop policy profiles_insert on public.profiles;
drop policy profiles_update on public.profiles;
drop policy profiles_delete on public.profiles;
create policy profiles_insert on public.profiles for insert to authenticated
  with check ((select public.is_owner()) and business_id = (select public.current_business_id()));
create policy profiles_update on public.profiles for update to authenticated
  using ((select public.is_owner()) and business_id = (select public.current_business_id()))
  with check ((select public.is_owner()) and business_id = (select public.current_business_id()));
create policy profiles_delete on public.profiles for delete to authenticated
  using ((select public.is_owner()) and business_id = (select public.current_business_id()));

-- Loyalty rates are financial controls.  Keep general settings owner-only,
-- matching the product's stated owner-sign-off requirement.
drop policy settings_insert on public.settings;
drop policy settings_update on public.settings;
drop policy settings_delete on public.settings;
create policy settings_insert on public.settings for insert to authenticated
  with check ((select public.is_owner()) and business_id = (select public.current_business_id()));
create policy settings_update on public.settings for update to authenticated
  using ((select public.is_owner()) and business_id = (select public.current_business_id()))
  with check ((select public.is_owner()) and business_id = (select public.current_business_id()));
create policy settings_delete on public.settings for delete to authenticated
  using ((select public.is_owner()) and business_id = (select public.current_business_id()));

-- Add an active-profile check and a per-business transaction lock around each
-- stock-changing RPC.  This serializes conflicting order/inventory edits and
-- prevents the deadlock observed in the integration suite.
alter function public.create_order(jsonb) rename to create_order_validated;
revoke all on function public.create_order_validated(jsonb) from public, anon, authenticated;
create function public.create_order(payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_business_id uuid;
begin
  select business_id into v_business_id from public.profiles where id = auth.uid() and active;
  if v_business_id is null then raise exception 'no active profile for user %', auth.uid(); end if;
  perform pg_advisory_xact_lock(hashtextextended(v_business_id::text, 0));
  return public.create_order_validated(payload);
end;
$$;
revoke all on function public.create_order(jsonb) from public, anon;
grant execute on function public.create_order(jsonb) to authenticated;

alter function public.update_order(uuid, jsonb) rename to update_order_locked;
revoke all on function public.update_order_locked(uuid, jsonb) from public, anon, authenticated;
create function public.update_order(p_order_id uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_business_id uuid;
begin
  select o.business_id into v_business_id from public.orders o where o.id = p_order_id;
  if v_business_id is null then raise exception 'order % not found', p_order_id; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then
    raise exception 'no active profile for user %', auth.uid();
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_business_id::text, 0));
  return public.update_order_locked(p_order_id, payload);
end;
$$;
revoke all on function public.update_order(uuid, jsonb) from public, anon;
grant execute on function public.update_order(uuid, jsonb) to authenticated;

alter function public.void_order(uuid, text) rename to void_order_locked;
revoke all on function public.void_order_locked(uuid, text) from public, anon, authenticated;
create function public.void_order(p_order_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_business_id uuid;
begin
  select o.business_id into v_business_id from public.orders o where o.id = p_order_id;
  if v_business_id is null then raise exception 'order % not found', p_order_id; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then
    raise exception 'no active profile for user %', auth.uid();
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_business_id::text, 0));
  return public.void_order_locked(p_order_id, p_reason);
end;
$$;
revoke all on function public.void_order(uuid, text) from public, anon;
grant execute on function public.void_order(uuid, text) to authenticated;

alter function public.record_stock_movement(jsonb) rename to record_stock_movement_checked;
revoke all on function public.record_stock_movement_checked(jsonb) from public, anon, authenticated;
create function public.record_stock_movement(payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_business_id uuid;
begin
  select business_id into v_business_id from public.profiles where id = auth.uid() and active;
  if v_business_id is null then raise exception 'no active profile for user %', auth.uid(); end if;
  perform pg_advisory_xact_lock(hashtextextended(v_business_id::text, 0));
  return public.record_stock_movement_checked(payload);
end;
$$;
revoke all on function public.record_stock_movement(jsonb) from public, anon;
grant execute on function public.record_stock_movement(jsonb) to authenticated;

alter function public.find_or_create_customer(jsonb) rename to find_or_create_customer_checked;
revoke all on function public.find_or_create_customer_checked(jsonb) from public, anon, authenticated;
create function public.find_or_create_customer(payload jsonb)
returns public.customers language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then
    raise exception 'no active profile for user %', auth.uid();
  end if;
  return public.find_or_create_customer_checked(payload);
end;
$$;
revoke all on function public.find_or_create_customer(jsonb) from public, anon;
grant execute on function public.find_or_create_customer(jsonb) to authenticated;

-- The three rows pre-date the canonical Sunday import.  They are visible in
-- the live POS at price zero and have no schedule sort order, so remove only
-- those exact legacy records; historical line snapshots remain intact.
delete from public.menu_items
where business_id = '11111111-1111-1111-1111-111111111111'
  and main_category = 'bakery'
  and availability_schedule = 'sunday'
  and sort_order = 0
  and (name = 'Omlet bun' or (name = 'Cream bun' and price = 75.00));
