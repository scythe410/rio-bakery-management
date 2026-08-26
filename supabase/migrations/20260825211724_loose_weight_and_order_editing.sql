-- Loose-weight bakery sales and auditable same-day order corrections.

alter table public.menu_items
  add column sold_by_weight boolean not null default false,
  add column price_unit_grams numeric(12, 3);

alter table public.menu_items
  add constraint menu_items_weight_pricing_check check (
    (not sold_by_weight and price_unit_grams is null)
    or (sold_by_weight and price_unit_grams > 0)
  );

alter table public.order_items
  add column quantity_label_snapshot text;

alter table public.orders
  add column updated_at timestamptz,
  add column edit_count integer not null default 0 check (edit_count >= 0);

create table public.order_edits (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid not null references public.orders (id) on delete cascade,
  edited_by uuid references auth.users (id),
  before_snapshot jsonb not null,
  after_snapshot jsonb not null,
  created_at timestamptz not null default now()
);

create index order_edits_order_id_idx on public.order_edits (order_id, created_at);
create index order_edits_business_id_idx on public.order_edits (business_id);
alter table public.order_edits enable row level security;

create policy order_edits_read on public.order_edits for select to authenticated
using (
  business_id = (select public.current_business_id())
  and exists (
    select 1
    from public.orders o
    where o.id = order_edits.order_id
      and (
        (select public.is_owner_or_manager())
        or o.counter_id = (select public.current_counter_id())
        or o.created_by = (select auth.uid())
      )
  )
);

grant select on public.order_edits to authenticated;

-- The supplied menu contained these products with blank prices. They are the
-- loose-weight cakes requested by the bakery, priced per kilogram.
update public.menu_items m
set price = case m.name
      when 'Butter Cake' then 1200.00
      when 'Chocolate Cake' then 1500.00
      when 'Ribbon Cake' then 1300.00
    end,
    sold_by_weight = true,
    price_unit_grams = 1000,
    available = true
from public.businesses b
where b.id = m.business_id
  and b.name = 'Rio Bakers Hut'
  and m.main_category = 'bakery'
  and m.name in ('Butter Cake', 'Chocolate Cake', 'Ribbon Cake');

-- Validate and normalize client lines once. Weighted lines accept grams and
-- are converted to the fraction of the catalog price unit used by the legacy
-- create_order implementation. Unit items continue to require whole counts.
create function public.normalize_order_items(p_items jsonb, p_business_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
  v_matched integer;
  v_result jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'order has no items';
  end if;

  select count(*) into v_count
  from jsonb_to_recordset(p_items)
    as li(menu_item_id uuid, qty numeric, weight_grams numeric, notes text);

  if v_count <> (
    select count(distinct li.menu_item_id)
    from jsonb_to_recordset(p_items)
      as li(menu_item_id uuid, qty numeric, weight_grams numeric, notes text)
  ) then
    raise exception 'each menu item may appear only once';
  end if;

  select count(*), jsonb_agg(
    jsonb_build_object(
      'menu_item_id', mi.id,
      'qty', case
        when mi.sold_by_weight then round(li.weight_grams / mi.price_unit_grams, 3)
        else li.qty
      end,
      'notes', li.notes,
      'quantity_label', case
        when mi.sold_by_weight then trim(to_char(li.weight_grams, 'FM999999990.###')) || ' g'
        else null
      end
    ) order by mi.id
  )
  into v_matched, v_result
  from jsonb_to_recordset(p_items)
    as li(menu_item_id uuid, qty numeric, weight_grams numeric, notes text)
  join public.menu_items mi
    on mi.id = li.menu_item_id
   and mi.business_id = p_business_id
   and mi.available
  where (
    mi.sold_by_weight
    and li.weight_grams is not null
    and li.weight_grams > 0
    and li.weight_grams <= 100000
  ) or (
    not mi.sold_by_weight
    and li.qty is not null
    and li.qty > 0
    and li.qty <= 999
    and li.qty = trunc(li.qty)
  );

  if v_matched <> v_count then
    raise exception 'one or more menu items have an invalid quantity or weight';
  end if;

  return v_result;
end;
$$;

revoke all on function public.normalize_order_items(jsonb, uuid) from public, anon, authenticated;

-- Preserve the mature order implementation and put a validating adapter in
-- front of it. Prices still come exclusively from menu_items inside the
-- legacy function; the adapter only turns grams into a server-verified qty.
alter function public.create_order(jsonb) rename to create_order_legacy;
revoke all on function public.create_order_legacy(jsonb) from public, anon, authenticated;

create function public.create_order(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_business_id uuid;
  v_lines jsonb;
  v_result jsonb;
  v_order_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;

  select business_id into v_business_id
  from public.profiles
  where id = v_uid and active;
  if v_business_id is null then
    raise exception 'no active profile for user %', v_uid;
  end if;

  v_lines := public.normalize_order_items(payload -> 'items', v_business_id);
  v_result := public.create_order_legacy(
    jsonb_set(payload, '{items}', v_lines, true)
  );
  v_order_id := (v_result ->> 'order_id')::uuid;

  update public.order_items oi
  set quantity_label_snapshot = li.quantity_label
  from jsonb_to_recordset(v_lines)
    as li(menu_item_id uuid, qty numeric, notes text, quantity_label text)
  where oi.order_id = v_order_id and oi.menu_item_id = li.menu_item_id;

  update public.print_jobs pj
  set payload = jsonb_set(
    pj.payload,
    '{items}',
    case pj.target
      when 'customer_receipt' then (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', oi.name_snapshot,
          'qty', oi.qty,
          'quantity_label', oi.quantity_label_snapshot,
          'price_unit_grams', mi.price_unit_grams,
          'unit_price', oi.unit_price,
          'line_total', oi.line_total,
          'notes', oi.notes
        ) order by oi.name_snapshot), '[]'::jsonb)
        from public.order_items oi
        left join public.menu_items mi on mi.id = oi.menu_item_id
        where oi.order_id = v_order_id
      )
      else (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', oi.name_snapshot,
          'qty', oi.qty,
          'quantity_label', oi.quantity_label_snapshot,
          'notes', oi.notes
        ) order by oi.name_snapshot), '[]'::jsonb)
        from public.order_items oi
        where oi.order_id = v_order_id and oi.requires_kitchen_prep
      )
    end
  )
  where pj.order_id = v_order_id;

  return v_result;
end;
$$;

revoke all on function public.create_order(jsonb) from public, anon;
grant execute on function public.create_order(jsonb) to authenticated;

-- Correct an order in place so its number and audit trail remain stable.
-- Only same-day, completed orders may be edited. Owners/managers may edit any
-- order in their business; counter staff may edit orders from their counter.
create function public.update_order(p_order_id uuid, payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_actor public.profiles%rowtype;
  v_order public.orders%rowtype;
  v_lines jsonb;
  v_before jsonb;
  v_after jsonb;
  v_subtotal numeric(12, 2);
  v_total numeric(12, 2);
  v_allow_negative boolean;
  v_earn_rate numeric;
  v_old_earned integer;
  v_new_earned integer;
  v_bonus_points integer;
  v_new_balance integer;
  v_loyalty_tx_id uuid;
  v_loyalty_tx_created_at timestamptz;
  v_points_delta integer;
  v_has_prep boolean;
  v_warnings jsonb;
  v_cash_given numeric(12, 2);
  v_change_to_points_lkr numeric(12, 2);
begin
  if v_uid is null then raise exception 'not authenticated'; end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;

  select * into v_actor
  from public.profiles
  where id = v_uid and business_id = v_order.business_id and active;

  if not found or not (
    v_actor.role in ('owner', 'manager')
    or (v_actor.role = 'staff' and v_actor.counter_id = v_order.counter_id)
  ) then
    raise exception 'not authorized to edit this order';
  end if;
  if v_order.status <> 'completed' then
    raise exception 'only completed orders can be edited';
  end if;
  if v_order.order_day <> (now() at time zone 'Asia/Colombo')::date then
    raise exception 'only today''s orders can be edited';
  end if;

  v_lines := public.normalize_order_items(payload -> 'items', v_order.business_id);

  select jsonb_build_object(
    'subtotal', v_order.subtotal,
    'discount_amount', v_order.discount_amount,
    'total', v_order.total,
    'items', coalesce(jsonb_agg(jsonb_build_object(
      'menu_item_id', oi.menu_item_id,
      'name', oi.name_snapshot,
      'qty', oi.qty,
      'quantity_label', oi.quantity_label_snapshot,
      'unit_price', oi.unit_price,
      'line_total', oi.line_total,
      'notes', oi.notes
    ) order by oi.name_snapshot), '[]'::jsonb)
  ) into v_before
  from public.order_items oi where oi.order_id = p_order_id;

  -- Lock every affected stock row in one stable order.
  perform i.id
  from public.inventory_items i
  where i.id in (
    select sm.inventory_item_id from public.stock_movements sm where sm.ref_order_id = p_order_id
    union
    select r.inventory_item_id
    from jsonb_to_recordset(v_lines)
      as li(menu_item_id uuid, qty numeric, notes text, quantity_label text)
    join public.recipe_items r
      on r.menu_item_id = li.menu_item_id and r.business_id = v_order.business_id
  )
  order by i.id for update;

  -- Reverse the current net stock effect, including any previous edits.
  with net as (
    select inventory_item_id, sum(delta) as delta
    from public.stock_movements
    where ref_order_id = p_order_id and reason <> 'order_void'
    group by inventory_item_id
    having sum(delta) <> 0
  ), rev as (
    insert into public.stock_movements
      (business_id, inventory_item_id, delta, reason, ref_order_id, ref_user_id, note)
    select v_order.business_id, inventory_item_id, -delta, 'manual_adjustment',
           p_order_id, v_uid, 'Order edit reversal'
    from net
    returning inventory_item_id, delta
  )
  update public.inventory_items i
  set qty_on_hand = i.qty_on_hand + rev.delta
  from rev where i.id = rev.inventory_item_id;

  delete from public.order_items where order_id = p_order_id;
  insert into public.order_items (
    order_id, menu_item_id, name_snapshot, qty, unit_price, line_total,
    requires_kitchen_prep, tax_category, notes, quantity_label_snapshot
  )
  select p_order_id, mi.id, mi.name, li.qty, mi.price, round(mi.price * li.qty, 2),
         mi.requires_kitchen_prep, mi.tax_category, li.notes, li.quantity_label
  from jsonb_to_recordset(v_lines)
    as li(menu_item_id uuid, qty numeric, notes text, quantity_label text)
  join public.menu_items mi
    on mi.id = li.menu_item_id and mi.business_id = v_order.business_id;

  select coalesce(sum(line_total), 0) into v_subtotal
  from public.order_items where order_id = p_order_id;
  if v_subtotal < v_order.discount_amount then
    raise exception 'edited subtotal cannot be less than the existing discount';
  end if;
  v_total := v_subtotal - v_order.discount_amount;

  select
    nullif(pj.payload ->> 'cash_given', '')::numeric,
    coalesce(nullif(pj.payload ->> 'change_to_points', '')::numeric, 0)
  into v_cash_given, v_change_to_points_lkr
  from public.print_jobs pj
  where pj.order_id = p_order_id and pj.target = 'customer_receipt'
  order by pj.created_at desc limit 1;

  select coalesce((nullif(value, 'false'::jsonb) is not null), true)
  into v_allow_negative
  from public.settings
  where business_id = v_order.business_id and key = 'inventory.allow_negative_stock';
  v_allow_negative := coalesce(v_allow_negative, true);

  if not v_allow_negative and exists (
    select 1
    from (
      select r.inventory_item_id, sum(r.qty * li.qty) as need
      from jsonb_to_recordset(v_lines)
        as li(menu_item_id uuid, qty numeric, notes text, quantity_label text)
      join public.recipe_items r
        on r.menu_item_id = li.menu_item_id and r.business_id = v_order.business_id
      group by r.inventory_item_id
    ) needed
    join public.inventory_items i on i.id = needed.inventory_item_id
    where i.qty_on_hand - needed.need < 0
  ) then
    raise exception 'insufficient stock (negative stock disabled for this business)';
  end if;

  with needed as (
    select r.inventory_item_id, sum(r.qty * li.qty) as qty
    from jsonb_to_recordset(v_lines)
      as li(menu_item_id uuid, qty numeric, notes text, quantity_label text)
    join public.recipe_items r
      on r.menu_item_id = li.menu_item_id and r.business_id = v_order.business_id
    group by r.inventory_item_id
  ), movement as (
    insert into public.stock_movements
      (business_id, inventory_item_id, delta, reason, ref_order_id, ref_user_id, note)
    select v_order.business_id, inventory_item_id, -qty, 'manual_adjustment',
           p_order_id, v_uid, 'Order edit deduction'
    from needed
    returning inventory_item_id, delta
  ), updated as (
    update public.inventory_items i
    set qty_on_hand = i.qty_on_hand + movement.delta
    from movement where i.id = movement.inventory_item_id
    returning i.id, i.name, i.qty_on_hand, i.low_stock_threshold
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'inventory_item_id', id,
    'name', name,
    'qty_on_hand', qty_on_hand,
    'low_stock_threshold', low_stock_threshold,
    'negative', qty_on_hand < 0
  )) filter (where qty_on_hand <= low_stock_threshold), '[]'::jsonb)
  into v_warnings from updated;

  update public.orders
  set subtotal = v_subtotal,
      total = v_total,
      updated_at = now(),
      edit_count = edit_count + 1
  where id = p_order_id;

  -- Preserve the original redemption and change-to-points bonus, but adjust
  -- spend and ordinarily-earned points to the corrected total.
  if v_order.customer_id is not null then
    select coalesce((value #>> '{}')::numeric, 1) into v_earn_rate
    from public.settings
    where business_id = v_order.business_id and key = 'loyalty.earn_points_per_lkr';
    v_earn_rate := coalesce(v_earn_rate, 1);

    select id, created_at, points_earned
    into v_loyalty_tx_id, v_loyalty_tx_created_at, v_old_earned
    from public.loyalty_transactions
    where order_id = p_order_id
    order by created_at desc limit 1 for update;

    if found then
      v_bonus_points := greatest(v_old_earned - floor(v_order.total * v_earn_rate)::integer, 0);
      if v_cash_given is not null then
        v_change_to_points_lkr := least(
          v_change_to_points_lkr,
          greatest(v_cash_given - v_total, 0)
        );
        v_bonus_points := floor(v_change_to_points_lkr * v_earn_rate)::integer;
      end if;
      v_new_earned := floor(v_total * v_earn_rate)::integer + v_bonus_points;
      update public.customers
      set total_spend = total_spend - v_order.total + v_total,
          loyalty_points = loyalty_points - v_old_earned + v_new_earned
      where id = v_order.customer_id
        and loyalty_points - v_old_earned + v_new_earned >= 0
      returning loyalty_points into v_new_balance;
      if not found then
        raise exception 'customer has already spent points affected by this edit';
      end if;

      v_points_delta := v_new_earned - v_old_earned;
      update public.loyalty_transactions
      set points_earned = v_new_earned
      where id = v_loyalty_tx_id;

      -- Keep the ledger's running balances chronological. If a reduction
      -- would make any later balance negative, its CHECK constraint rejects
      -- the edit and the entire correction rolls back.
      update public.loyalty_transactions
      set balance_after = balance_after + v_points_delta
      where customer_id = v_order.customer_id
        and created_at >= v_loyalty_tx_created_at;
    end if;
  end if;

  v_has_prep := exists (
    select 1 from public.order_items
    where order_id = p_order_id and requires_kitchen_prep
  );

  -- A correction creates fresh jobs; completed historical prints remain an
  -- honest record of what was printed before the edit.
  insert into public.print_jobs (business_id, order_id, target, payload)
  values (v_order.business_id, p_order_id, 'customer_receipt', jsonb_build_object(
    'order_number', v_order.order_number,
    'counter_id', v_order.counter_id,
    'created_at', now(),
    'source', v_order.source,
    'subtotal', v_subtotal,
    'discount_amount', v_order.discount_amount,
    'total', v_total,
    'payment_method', v_order.payment_method,
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', name_snapshot,
        'qty', qty,
        'quantity_label', quantity_label_snapshot,
        'price_unit_grams', mi.price_unit_grams,
        'unit_price', unit_price,
        'line_total', line_total,
        'notes', notes
      ) order by name_snapshot), '[]'::jsonb)
      from public.order_items oi
      left join public.menu_items mi on mi.id = oi.menu_item_id
      where oi.order_id = p_order_id
    )
  ) || case
    when v_order.payment_method = 'cash' and v_cash_given is not null then
      jsonb_build_object(
        'cash_given', v_cash_given,
        'change_due', greatest(v_cash_given - v_total, 0),
        'change_to_points', v_change_to_points_lkr
      )
    else '{}'::jsonb
  end);

  if v_has_prep then
    insert into public.print_jobs (business_id, order_id, target, payload)
    values (v_order.business_id, p_order_id, 'kitchen_ticket', jsonb_build_object(
      'order_number', v_order.order_number,
      'counter_id', v_order.counter_id,
      'created_at', now(),
      'source', v_order.source,
      'items', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', name_snapshot,
          'qty', qty,
          'quantity_label', quantity_label_snapshot,
          'notes', notes
        ) order by name_snapshot), '[]'::jsonb)
        from public.order_items
        where order_id = p_order_id and requires_kitchen_prep
      )
    ));
  end if;

  select jsonb_build_object(
    'subtotal', v_subtotal,
    'discount_amount', v_order.discount_amount,
    'total', v_total,
    'items', coalesce(jsonb_agg(jsonb_build_object(
      'menu_item_id', oi.menu_item_id,
      'name', oi.name_snapshot,
      'qty', oi.qty,
      'quantity_label', oi.quantity_label_snapshot,
      'unit_price', oi.unit_price,
      'line_total', oi.line_total,
      'notes', oi.notes
    ) order by oi.name_snapshot), '[]'::jsonb)
  ) into v_after
  from public.order_items oi where oi.order_id = p_order_id;

  insert into public.order_edits
    (business_id, order_id, edited_by, before_snapshot, after_snapshot)
  values (v_order.business_id, p_order_id, v_uid, v_before, v_after);

  return jsonb_build_object(
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'subtotal', v_subtotal,
    'total', v_total,
    'kitchen_ticket', v_has_prep,
    'low_stock_warnings', v_warnings
  );
end;
$$;

revoke all on function public.update_order(uuid, jsonb) from public, anon;
grant execute on function public.update_order(uuid, jsonb) to authenticated;

-- Voiding an edited order must reverse its current net stock effect, not all
-- historical deduction rows independently.
create or replace function public.void_order(p_order_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_actor public.profiles%rowtype;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;

  select * into v_actor from public.profiles
  where id = v_uid and business_id = v_order.business_id and active;
  if not found or not (
    v_actor.role in ('owner', 'manager')
    or (v_actor.role = 'staff' and v_actor.counter_id = v_order.counter_id)
  ) then raise exception 'not authorized to void this order'; end if;
  if v_order.status = 'voided' then raise exception 'order % already voided', p_order_id; end if;

  perform i.id from public.inventory_items i
  where i.id in (
    select inventory_item_id from public.stock_movements where ref_order_id = p_order_id
  ) order by i.id for update;

  with net as (
    select inventory_item_id, sum(delta) as delta
    from public.stock_movements
    where ref_order_id = p_order_id and reason <> 'order_void'
    group by inventory_item_id having sum(delta) <> 0
  ), rev as (
    insert into public.stock_movements
      (business_id, inventory_item_id, delta, reason, ref_order_id, ref_user_id, note)
    select v_order.business_id, inventory_item_id, -delta, 'order_void',
           p_order_id, v_uid, p_reason from net
    returning inventory_item_id, delta
  )
  update public.inventory_items i
  set qty_on_hand = i.qty_on_hand + rev.delta
  from rev where i.id = rev.inventory_item_id;

  update public.orders
  set status = 'voided', voided_at = now(), void_reason = p_reason
  where id = p_order_id;
  return jsonb_build_object('order_id', p_order_id, 'status', 'voided');
end;
$$;

revoke all on function public.void_order(uuid, text) from public, anon;
grant execute on function public.void_order(uuid, text) to authenticated;
