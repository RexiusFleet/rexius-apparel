-- ============================================================
-- Employee Apparel Program, stage 1: its own inventory.
--
-- The yearly program's leftover stock (polos, fleeces, jackets,
-- rain gear) is counted box by box and given out one piece at a
-- time. It lives in its own tables, so the high-vis items,
-- transactions, chargeback reports, coding reports, invoice costs
-- and low-stock emails never see it.
--
--   * apparel.program_boxes: one row per box. box_no is the number
--     its printed label's scan code carries.
--   * apparel.program_items: one row per vendor style number,
--     colour and size, with two prices: employee_price (the
--     rounded price an employee pays) and unit_cost (what a
--     department is charged). Either can be blank until known.
--   * apparel.program_moves: every stock change, per item and box.
--     What is in a box is the sum of its rows.
--   * apparel.program_give_outs: who received what, from which
--     box, and how it was charged: to the employee, to a
--     department, or no charge (with a reason).
--   * apparel.program_stock: the view the page reads, how many of
--     each item are in each box.
--
-- Only active admins can read any of it. Items and boxes can have
-- their details edited from the page; everything else is written
-- only by the functions below, which are admin-only:
--
--   * apparel.program_count_box(): sets how many of each listed
--     item are in a box, creating the box and any new items as it
--     goes. It sets counts and never adds to them, so saving the
--     same count twice changes nothing the second time.
--   * apparel.program_give_out(): records a give-out and takes the
--     pieces out of their boxes. It refuses to take more than a
--     box holds, and a second save of the same give-out (the same
--     request id) records nothing and returns the first.
--   * apparel.program_undo_give_out(): deletes a give-out and puts
--     its pieces back in the box.
--   * apparel.program_clear_test(): deletes every test box, item
--     and give-out.
--
-- Each function waits its turn on every item it touches, so two
-- saves on the same item go one at a time.
--
-- Run before pushing the page that goes with it.
--
-- SUPERSEDED IN PART, the same day: stock is no longer kept by box.
-- 20261210180000_employee_apparel_no_boxes.sql deletes
-- program_boxes and program_count_box() and replaces the stock
-- view and the give-out function. Once that file has run, this one
-- stops with an error if run again and changes nothing.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------
create table if not exists apparel.program_boxes (
  id               uuid primary key default gen_random_uuid(),
  box_no           bigint generated always as identity,   -- carried by the label's scan code
  name             text not null check (trim(name) <> ''),
  location         text,                                  -- where the box is kept
  active           boolean not null default true,
  is_test          boolean not null default false,
  last_counted_at  timestamptz,
  last_counted_by  uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  created_by       uuid references auth.users(id) on delete set null
);
create unique index if not exists program_boxes_name_key on apparel.program_boxes (is_test, lower(trim(name)));
create unique index if not exists program_boxes_no_key on apparel.program_boxes (box_no);

create table if not exists apparel.program_items (
  id              uuid primary key default gen_random_uuid(),
  style_no        text not null check (trim(style_no) <> ''),   -- the vendor's style number
  name            text not null check (trim(name) <> ''),
  color           text,
  size            text,
  program_year    integer check (program_year between 2000 and 2100),
  employee_price  numeric(10,2) check (employee_price >= 0),    -- what an employee pays
  unit_cost       numeric(10,2) check (unit_cost >= 0),         -- what a department is charged
  active          boolean not null default true,
  is_test         boolean not null default false,
  created_at      timestamptz not null default now(),
  created_by      uuid references auth.users(id) on delete set null
);
-- One item per style number, colour and size, on each side of test mode.
create unique index if not exists program_items_identity_key on apparel.program_items
  (is_test, upper(trim(style_no)), lower(trim(coalesce(color, ''))), lower(trim(coalesce(size, ''))));

create table if not exists apparel.program_give_outs (
  id                       uuid primary key default gen_random_uuid(),
  request_id               uuid not null,      -- one per save from the page, so a second tap can't record it twice
  line_no                  integer not null,
  item_id                  uuid not null references apparel.program_items(id),
  box_id                   uuid not null references apparel.program_boxes(id),
  qty                      integer not null check (qty > 0),
  recipient_name           text not null check (trim(recipient_name) <> ''),
  recipient_department_id  uuid not null references apparel.departments(id),
  charge_type              text not null check (charge_type in ('employee', 'department', 'none')),
  charge_department_id     uuid references apparel.departments(id),
  unit_price               numeric(10,2) not null check (unit_price >= 0),
  notes                    text,
  is_test                  boolean not null default false,
  given_at                 timestamptz not null default now(),
  entered_by               uuid references auth.users(id) on delete set null,
  constraint program_give_outs_request_key unique (request_id, line_no),
  constraint program_give_outs_charge_dept check ((charge_type = 'department') = (charge_department_id is not null)),
  constraint program_give_outs_no_charge check (charge_type <> 'none' or unit_price = 0)
);
create index if not exists program_give_outs_given_idx on apparel.program_give_outs (given_at);

create table if not exists apparel.program_moves (
  id           bigint generated always as identity primary key,
  item_id      uuid not null references apparel.program_items(id) on delete cascade,
  box_id       uuid not null references apparel.program_boxes(id) on delete cascade,
  qty_change   integer not null check (qty_change <> 0),
  kind         text not null check (kind in ('count', 'give_out', 'receive')),   -- 'receive' is for stage 2
  give_out_id  uuid references apparel.program_give_outs(id) on delete cascade,
  notes        text,
  created_at   timestamptz not null default now(),
  created_by   uuid references auth.users(id) on delete set null
);
create index if not exists program_moves_item_box_idx on apparel.program_moves (item_id, box_id);
create index if not exists program_moves_box_idx on apparel.program_moves (box_id);
create index if not exists program_moves_give_out_idx on apparel.program_moves (give_out_id);

-- ------------------------------------------------------------
-- 2. Who can do what: admins read everything, and edit the
--    details of items and boxes. Nothing else is written from the
--    page. (The schema's default privileges hand authenticated
--    insert, update and delete on every new table; take them back.)
-- ------------------------------------------------------------
alter table apparel.program_boxes     enable row level security;
alter table apparel.program_items     enable row level security;
alter table apparel.program_give_outs enable row level security;
alter table apparel.program_moves     enable row level security;

drop policy if exists "admins_select" on apparel.program_boxes;
drop policy if exists "admins_update" on apparel.program_boxes;
drop policy if exists "admins_select" on apparel.program_items;
drop policy if exists "admins_update" on apparel.program_items;
drop policy if exists "admins_select" on apparel.program_give_outs;
drop policy if exists "admins_select" on apparel.program_moves;
create policy "admins_select" on apparel.program_boxes     for select to authenticated using (apparel.is_admin());
create policy "admins_update" on apparel.program_boxes     for update to authenticated using (apparel.is_admin()) with check (apparel.is_admin());
create policy "admins_select" on apparel.program_items     for select to authenticated using (apparel.is_admin());
create policy "admins_update" on apparel.program_items     for update to authenticated using (apparel.is_admin()) with check (apparel.is_admin());
create policy "admins_select" on apparel.program_give_outs for select to authenticated using (apparel.is_admin());
create policy "admins_select" on apparel.program_moves     for select to authenticated using (apparel.is_admin());

revoke all on apparel.program_boxes, apparel.program_items, apparel.program_give_outs, apparel.program_moves from public, anon, authenticated;
grant select on apparel.program_boxes, apparel.program_items, apparel.program_give_outs, apparel.program_moves to authenticated;
-- Only these columns can be changed from the page: never the test flag, the box number or who made it.
grant update (name, location, active) on apparel.program_boxes to authenticated;
grant update (style_no, name, color, size, program_year, employee_price, unit_cost, active) on apparel.program_items to authenticated;
grant all on apparel.program_boxes, apparel.program_items, apparel.program_give_outs, apparel.program_moves to service_role;

-- ------------------------------------------------------------
-- 3. The view the page reads: how many of each item in each box
-- ------------------------------------------------------------
create or replace view apparel.program_stock as
  select m.item_id, m.box_id, sum(m.qty_change)::integer as qty
  from apparel.program_moves m
  where apparel.is_admin()
  group by m.item_id, m.box_id
  having sum(m.qty_change) <> 0;
revoke all on apparel.program_stock from public, anon, authenticated;
grant select on apparel.program_stock to authenticated;

-- ------------------------------------------------------------
-- 4. Count a box
--
--    p_box:   {"id": …} for a box that exists, or {"name": …} to
--             find it by name or make it. "location", when sent,
--             is saved on the box.
--    p_lines: one per item, each {"item_id": …, "count": n} for an
--             item that exists, or {"style_no", "name", "color",
--             "size", "count"} (and optionally "program_year",
--             "employee_price", "unit_cost") to find it by style
--             number, colour and size or make it.
--
--    Each line SETS how many of that item are in the box. Items
--    in the box that aren't listed are left as they are.
-- ------------------------------------------------------------
create or replace function apparel.program_count_box(p_box jsonb, p_lines jsonb, p_test boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_test     boolean := coalesce(p_test, false);
  v_box      apparel.program_boxes;
  v_item     apparel.program_items;
  v_line     jsonb;
  v_n        integer := 0;
  v_text     text;
  v_style    text;
  v_color    text;
  v_size     text;
  v_ids      uuid[] := '{}';
  v_counts   integer[] := '{}';
  v_created  integer := 0;
  v_changed  integer := 0;
  v_before   integer;
  r          record;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can count Employee Apparel stock.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'There is nothing to save.';
  end if;

  -- One count is saved at a time, so two saves can't both make the same box or item.
  perform pg_advisory_xact_lock(hashtextextended('apparel.program_count', 0));

  -- The box
  if nullif(p_box->>'id', '') is not null then
    select * into v_box from apparel.program_boxes where id = (p_box->>'id')::uuid;
    if not found then
      raise exception 'That box no longer exists.';
    end if;
    if v_box.is_test <> v_test then
      raise exception '% is a % box, so it can''t be counted % test mode.', v_box.name,
        case when v_box.is_test then 'test' else 'real' end, case when v_test then 'in' else 'outside' end;
    end if;
  else
    v_text := trim(coalesce(p_box->>'name', ''));
    if v_text = '' then
      raise exception 'Give the box a name.';
    end if;
    select * into v_box from apparel.program_boxes where is_test = v_test and lower(trim(name)) = lower(v_text);
    if not found then
      insert into apparel.program_boxes (name, is_test, created_by) values (v_text, v_test, auth.uid()) returning * into v_box;
    end if;
  end if;

  -- The items, found or made
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_n := v_n + 1;
    v_text := coalesce(v_line->>'count', '');
    if v_text !~ '^\d{1,6}$' then
      raise exception 'Line % needs a count of 0 or more.', v_n;
    end if;

    if nullif(v_line->>'item_id', '') is not null then
      select * into v_item from apparel.program_items where id = (v_line->>'item_id')::uuid and is_test = v_test;
      if not found then
        raise exception 'The item on line % no longer exists.', v_n;
      end if;
    else
      v_style := upper(trim(coalesce(v_line->>'style_no', '')));
      v_color := nullif(trim(coalesce(v_line->>'color', '')), '');
      v_size  := nullif(trim(coalesce(v_line->>'size', '')), '');
      if v_style = '' then
        raise exception 'Line % needs a style number.', v_n;
      end if;
      select * into v_item from apparel.program_items
      where is_test = v_test and upper(trim(style_no)) = v_style
        and lower(trim(coalesce(color, ''))) = lower(coalesce(v_color, ''))
        and lower(trim(coalesce(size, ''))) = lower(coalesce(v_size, ''));
      if not found then
        if trim(coalesce(v_line->>'name', '')) = '' then
          raise exception 'Line % (style %) needs a product name.', v_n, v_style;
        end if;
        insert into apparel.program_items (style_no, name, color, size, program_year, employee_price, unit_cost, is_test, created_by)
        values (v_style, trim(v_line->>'name'), v_color, v_size, nullif(v_line->>'program_year', '')::integer,
                nullif(v_line->>'employee_price', '')::numeric, nullif(v_line->>'unit_cost', '')::numeric, v_test, auth.uid())
        returning * into v_item;
        v_created := v_created + 1;
      end if;
    end if;

    if v_item.id = any (v_ids) then
      raise exception '% is listed twice. Put it on one line.',
        v_item.name || coalesce(' – ' || v_item.color, '') || coalesce(' – ' || v_item.size, '');
    end if;
    v_ids := v_ids || v_item.id;
    v_counts := v_counts || v_text::integer;
  end loop;

  -- Each item in turn, always in the same order, so two saves can never wait on each other.
  for r in select t.id, t.cnt from unnest(v_ids, v_counts) as t(id, cnt) order by t.id loop
    perform pg_advisory_xact_lock(hashtextextended('apparel.program:' || r.id::text, 0));
    select coalesce(sum(qty_change), 0)::integer into v_before
    from apparel.program_moves where item_id = r.id and box_id = v_box.id;
    if r.cnt <> v_before then
      insert into apparel.program_moves (item_id, box_id, qty_change, kind, created_by)
      values (r.id, v_box.id, r.cnt - v_before, 'count', auth.uid());
      v_changed := v_changed + 1;
    end if;
    -- An item that had been set aside comes back when some are counted.
    if r.cnt > 0 then
      update apparel.program_items set active = true where id = r.id and not active;
    end if;
  end loop;

  update apparel.program_boxes
  set last_counted_at = now(), last_counted_by = auth.uid(), active = true,
      location = case when p_box ? 'location' then nullif(trim(p_box->>'location'), '') else location end
  where id = v_box.id;

  return jsonb_build_object('box_id', v_box.id, 'box_name', v_box.name, 'box_no', v_box.box_no,
    'items_created', v_created, 'lines_changed', v_changed,
    'pieces', (select coalesce(sum(qty_change), 0)::integer from apparel.program_moves where box_id = v_box.id));
end;
$$;

revoke all on function apparel.program_count_box(jsonb, jsonb, boolean) from public, anon;
grant execute on function apparel.program_count_box(jsonb, jsonb, boolean) to authenticated;

-- ------------------------------------------------------------
-- 5. Record a give-out
--
--    p_request_id: made by the page once per give-out. A second
--             save with the same id records nothing and returns
--             what the first one saved.
--    p_give:  {"recipient_name", "recipient_department_id",
--             "charge_type": employee | department | none,
--             "charge_department_id" (department charges only),
--             "notes" (the reason, needed for no charge)}
--    p_lines: [{"item_id", "box_id", "qty", "unit_price"}]. With
--             no unit_price, an employee is charged the item's
--             employee price and a department its cost. No charge
--             is always 0.
-- ------------------------------------------------------------
create or replace function apparel.program_give_out(p_request_id uuid, p_give jsonb, p_lines jsonb, p_test boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_test     boolean := coalesce(p_test, false);
  v_name     text := trim(coalesce(p_give->>'recipient_name', ''));
  v_type     text := coalesce(p_give->>'charge_type', '');
  v_notes    text := nullif(trim(coalesce(p_give->>'notes', '')), '');
  v_dept     apparel.departments;
  v_rdept    uuid;
  v_cdept    uuid;
  v_item     apparel.program_items;
  v_box      apparel.program_boxes;
  v_label    text;
  v_line     jsonb;
  v_n        integer := 0;
  v_qty      integer;
  v_have     integer;
  v_price    numeric;
  v_id       uuid;
  r          record;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can record an Employee Apparel give-out.';
  end if;
  if p_request_id is null then
    raise exception 'This give-out is missing its request id. Reload the page and try again.';
  end if;

  -- The same give-out sent twice (a second tap, or a retry after a lost connection) is saved once.
  perform pg_advisory_xact_lock(hashtextextended('apparel.program_give:' || p_request_id::text, 0));
  if exists (select 1 from apparel.program_give_outs where request_id = p_request_id) then
    return jsonb_build_object('already_saved', true, 'give_outs',
      (select jsonb_agg(to_jsonb(g) order by g.line_no) from apparel.program_give_outs g where g.request_id = p_request_id));
  end if;

  if v_name = '' then
    raise exception 'Enter who received it.';
  end if;
  if v_type not in ('employee', 'department', 'none') then
    raise exception 'Choose how it is charged.';
  end if;
  if v_type = 'none' and v_notes is null then
    raise exception 'Give a reason for no charge.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one item.';
  end if;

  -- The recipient's department, and for a department charge the one that pays.
  for r in select * from (values ('recipient', p_give->>'recipient_department_id'), ('charge', p_give->>'charge_department_id')) as t(what, id) loop
    continue when r.what = 'charge' and v_type <> 'department';
    if nullif(r.id, '') is null then
      raise exception '%', case r.what when 'recipient' then 'Choose the recipient''s department.' else 'Choose the department to charge.' end;
    end if;
    select * into v_dept from apparel.departments where id = r.id::uuid;
    if not found then
      raise exception 'That department no longer exists.';
    end if;
    if not v_dept.active then
      raise exception '% is inactive. Choose an active department.', v_dept.name;
    end if;
    if v_dept.is_test <> v_test then
      raise exception '% is a % department, so it can''t be used % test mode.', v_dept.name,
        case when v_dept.is_test then 'test' else 'real' end, case when v_test then 'in' else 'outside' end;
    end if;
    if r.what = 'recipient' then v_rdept := v_dept.id; else v_cdept := v_dept.id; end if;
  end loop;

  -- Wait for every item, always in the same order, before reading any stock.
  for r in select distinct (l->>'item_id') as id from jsonb_array_elements(p_lines) l where nullif(l->>'item_id', '') is not null order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended('apparel.program:' || (r.id::uuid)::text, 0));
  end loop;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_n := v_n + 1;
    if nullif(v_line->>'item_id', '') is null or nullif(v_line->>'box_id', '') is null then
      raise exception 'Line % needs an item and a box.', v_n;
    end if;
    select * into v_item from apparel.program_items where id = (v_line->>'item_id')::uuid and is_test = v_test;
    if not found then
      raise exception 'The item on line % no longer exists.', v_n;
    end if;
    v_label := v_item.name || coalesce(' – ' || v_item.color, '') || coalesce(' – ' || v_item.size, '');
    select * into v_box from apparel.program_boxes where id = (v_line->>'box_id')::uuid and is_test = v_test;
    if not found then
      raise exception 'The box on line % no longer exists.', v_n;
    end if;
    if coalesce(v_line->>'qty', '') !~ '^\d{1,6}$' or (v_line->>'qty')::integer < 1 then
      raise exception 'Enter how many of % to give out.', v_label;
    end if;
    v_qty := (v_line->>'qty')::integer;

    -- Earlier lines of this save are already counted, so one item on two lines can't take more than the box holds.
    select coalesce(sum(qty_change), 0)::integer into v_have
    from apparel.program_moves where item_id = v_item.id and box_id = v_box.id;
    if v_qty > v_have then
      raise exception 'Only % of % in % (asked for %).', v_have, v_label, v_box.name, v_qty;
    end if;

    if v_type = 'none' then
      v_price := 0;
    else
      v_price := coalesce(nullif(v_line->>'unit_price', '')::numeric,
                          case v_type when 'employee' then v_item.employee_price else v_item.unit_cost end);
      if v_price is null then
        raise exception 'Enter a price for %.', v_label;
      end if;
      if v_price < 0 then
        raise exception 'The price for % can''t be below zero.', v_label;
      end if;
    end if;

    insert into apparel.program_give_outs (request_id, line_no, item_id, box_id, qty, recipient_name, recipient_department_id,
                                           charge_type, charge_department_id, unit_price, notes, is_test, entered_by)
    values (p_request_id, v_n, v_item.id, v_box.id, v_qty, v_name, v_rdept, v_type, v_cdept, round(v_price, 2), v_notes, v_test, auth.uid())
    returning id into v_id;
    insert into apparel.program_moves (item_id, box_id, qty_change, kind, give_out_id, created_by)
    values (v_item.id, v_box.id, -v_qty, 'give_out', v_id, auth.uid());
  end loop;

  return jsonb_build_object('already_saved', false, 'give_outs',
    (select jsonb_agg(to_jsonb(g) order by g.line_no) from apparel.program_give_outs g where g.request_id = p_request_id));
end;
$$;

revoke all on function apparel.program_give_out(uuid, jsonb, jsonb, boolean) from public, anon;
grant execute on function apparel.program_give_out(uuid, jsonb, jsonb, boolean) to authenticated;

-- ------------------------------------------------------------
-- 6. Undo a give-out: the row is deleted and its pieces go back
--    in the box they came from.
-- ------------------------------------------------------------
create or replace function apparel.program_undo_give_out(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_row apparel.program_give_outs;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can undo an Employee Apparel give-out.';
  end if;
  select * into v_row from apparel.program_give_outs where id = p_id;
  if not found then
    raise exception 'That give-out no longer exists. It may already have been undone.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('apparel.program:' || v_row.item_id::text, 0));
  delete from apparel.program_give_outs where id = p_id;   -- its stock move goes with it
  if not found then
    raise exception 'That give-out no longer exists. It may already have been undone.';
  end if;
  return to_jsonb(v_row);
end;
$$;

revoke all on function apparel.program_undo_give_out(uuid) from public, anon;
grant execute on function apparel.program_undo_give_out(uuid) to authenticated;

-- ------------------------------------------------------------
-- 7. Clear the test side: every test give-out, box and item
-- ------------------------------------------------------------
create or replace function apparel.program_clear_test()
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_give  integer;
  v_items integer;
  v_boxes integer;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can clear Employee Apparel test data.';
  end if;
  delete from apparel.program_give_outs where is_test;
  get diagnostics v_give = row_count;
  delete from apparel.program_items where is_test;    -- their stock moves go with them
  get diagnostics v_items = row_count;
  delete from apparel.program_boxes where is_test;
  get diagnostics v_boxes = row_count;
  return jsonb_build_object('give_outs', v_give, 'items', v_items, 'boxes', v_boxes);
end;
$$;

revoke all on function apparel.program_clear_test() from public, anon;
grant execute on function apparel.program_clear_test() to authenticated;

commit;

notify pgrst, 'reload schema';

-- Shown under Results: the new tables, empty the first time.
select (select count(*) from apparel.program_boxes)     as boxes,
       (select count(*) from apparel.program_items)     as items,
       (select count(*) from apparel.program_give_outs) as give_outs;
