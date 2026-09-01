-- CEO accounts are owner-equivalent everywhere except for the amount shown in
-- net-profit UI. Keeping the existing owner role preserves every established
-- RLS policy and SECURITY DEFINER authorization check.
alter table public.profiles
  add column if not exists profit_display_ratio numeric(3, 2) not null default 1.00
  check (profit_display_ratio >= 0 and profit_display_ratio <= 1);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_role        public.user_role;
  v_counter_id  uuid;
  v_profit_display_ratio numeric(3, 2);
begin
  v_business_id := coalesce(
    nullif(new.raw_user_meta_data ->> 'business_id', '')::uuid,
    (select id from public.businesses order by created_at limit 1)
  );
  v_role := coalesce(
    nullif(new.raw_user_meta_data ->> 'role', '')::public.user_role,
    'staff'
  );
  v_counter_id := nullif(new.raw_user_meta_data ->> 'counter_id', '')::uuid;
  v_profit_display_ratio := coalesce(
    nullif(new.raw_user_meta_data ->> 'profit_display_ratio', '')::numeric,
    1.00
  );

  if v_profit_display_ratio < 0 or v_profit_display_ratio > 1 then
    raise exception 'profit_display_ratio must be between 0 and 1';
  end if;

  insert into public.profiles (
    id, business_id, name, role, counter_id, language_pref, profit_display_ratio
  )
  values (
    new.id,
    v_business_id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'name', ''),
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      split_part(new.email, '@', 1)
    ),
    v_role,
    v_counter_id,
    coalesce(nullif(new.raw_user_meta_data ->> 'language_pref', ''), 'en'),
    v_profit_display_ratio
  );
  return new;
end;
$$;
