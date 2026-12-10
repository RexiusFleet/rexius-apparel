-- ============================================================
-- Employee Apparel Program: one count per item, no boxes.
--
-- The first version (20261210120000_employee_apparel_program.sql)
-- kept stock by box. The boxes are going to be reorganised once
-- everything has been counted, so which box a piece is in isn't
-- worth recording. From here an item has one count.
--
--   * apparel.program_boxes is deleted, with the box on each stock
--     move and give-out. Each item's count is unchanged: it was
--     already the sum of its moves, whatever box they were in.
--   * apparel.program_stock now has one row per item.
--   * apparel.program_add_stock() replaces program_count_box().
--     It ADDS what was found to each item's count, making new
--     items as it goes, so the same item turning up in a second
--     box is simply added again. Each save carries a request id:
--     a second save with the same id adds nothing.
--   * apparel.program_set_count(): sets an item's count to what
--     is actually there (Adjust), recording the difference.
--   * apparel.program_give_out() no longer takes a box. It refuses
--     to give out more than there are.
--   * apparel.program_items gains last_counted_at and
--     last_counted_by.
--
-- After this file has run, 20261210120000_employee_apparel_program.sql
-- stops with an error if run again and changes nothing.
--
-- Run before pushing the page that goes with it. Safe to re-run.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. Take the boxes out
-- ------------------------------------------------------------
drop view if exists apparel.program_stock;
drop function if exists apparel.program_count_box(jsonb, jsonb, boolean);
alter table apparel.program_moves     drop column if exists box_id;   -- its indexes go with it
alter table apparel.program_give_outs drop column if exists box_id;
drop table if exists apparel.program_boxes;

alter table apparel.program_moves add column if not exists request_id uuid;   -- one per save of counted stock
alter table apparel.program_moves add column if not exists notes text;
create index if not exists program_moves_item_idx on apparel.program_moves (item_id);
create index if not exists program_moves_request_idx on apparel.program_moves (request_id);

-- 'count' is stock counted in, 'adjust' a count set to the actual number. 'receive' is for stage 2.
alter table apparel.program_moves drop constraint if exists program_moves_kind_check;
alter table apparel.program_moves add constraint program_moves_kind_check check (kind in ('count', 'adjust', 'give_out', 'receive'));

alter table apparel.program_items add column if not exists last_counted_at timestamptz;
alter table apparel.program_items add column if not exists last_counted_by uuid references auth.users(id) on delete set null;

-- ------------------------------------------------------------
-- 2. The view the page reads: how many of each item
-- ------------------------------------------------------------
create view apparel.program_stock as
  select m.item_id, sum(m.qty_change)::integer as qty
  from apparel.program_moves m
  where apparel.is_admin()
  group by m.item_id
  having sum(m.qty_change) <> 0;
revoke all on apparel.program_stock from public, anon, authenticated;
grant select on apparel.program_stock to authenticated;

-- ------------------------------------------------------------
-- 3. Add counted stock
--
--    p_request_id: made by the page once per save. A second save
--             with the same id adds nothing.
--    p_lines: one per item found, each {"item_id": …, "qty": n}
--             for an item that exists, or {"style_no", "name",
--             "color", "size", "qty"} (and optionally
--             "program_year", "employee_price", "unit_cost") to
--             find it by style number, colour and size or make it.
--
--    Each line ADDS to the item's count. A qty of 0 makes the
--    item and adds nothing.
-- ------------------------------------------------------------
create or replace function apparel.program_add_stock(p_request_id uuid, p_lines jsonb, p_test boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_test     boolean := coalesce(p_test, false);
  v_item     apparel.program_items;
  v_line     jsonb;
  v_n        integer := 0;
  v_text     text;
  v_style    text;
  v_color    text;
  v_size     text;
  v_ids      uuid[] := '{}';
  v_qtys     integer[] := '{}';
  v_created  integer := 0;
  v_pieces   integer := 0;
  r          record;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can count Employee Apparel stock.';
  end if;
  if p_request_id is null then
    raise exception 'This count is missing its request id. Reload the page and try again.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'There is nothing to save.';
  end if;

  -- One count is saved at a time, so two saves can't both make the same item, and the same save sent
  -- twice (a second tap, or a retry after a lost connection) is added once.
  perform pg_advisory_xact_lock(hashtextextended('apparel.program_count', 0));
  if exists (select 1 from apparel.program_moves where request_id = p_request_id) then
    return jsonb_build_object('already_saved', true, 'items_created', 0,
      'pieces', (select coalesce(sum(qty_change), 0)::integer from apparel.program_moves where request_id = p_request_id));
  end if;

  -- The items, found or made
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_n := v_n + 1;
    v_text := coalesce(v_line->>'qty', '');
    if v_text !~ '^\d{1,6}$' then
      raise exception 'Line % needs a number of 0 or more.', v_n;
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

    v_ids := v_ids || v_item.id;
    v_qtys := v_qtys || v_text::integer;
  end loop;

  -- Each item in turn, always in the same order, so two saves can never wait on each other.
  -- An item listed on two lines gets both added together.
  for r in select t.id, sum(t.qty)::integer as qty from unnest(v_ids, v_qtys) as t(id, qty) group by t.id order by t.id loop
    perform pg_advisory_xact_lock(hashtextextended('apparel.program:' || r.id::text, 0));
    if r.qty > 0 then
      insert into apparel.program_moves (item_id, qty_change, kind, request_id, created_by)
      values (r.id, r.qty, 'count', p_request_id, auth.uid());
      v_pieces := v_pieces + r.qty;
    end if;
    -- An item that had been hidden comes back when some are counted.
    update apparel.program_items
    set last_counted_at = now(), last_counted_by = auth.uid(), active = active or r.qty > 0
    where id = r.id;
  end loop;

  return jsonb_build_object('already_saved', false, 'items_created', v_created, 'pieces', v_pieces);
end;
$$;

revoke all on function apparel.program_add_stock(uuid, jsonb, boolean) from public, anon;
grant execute on function apparel.program_add_stock(uuid, jsonb, boolean) to authenticated;

-- ------------------------------------------------------------
-- 4. Set an item's count to what is actually there (Adjust)
--
--    The change is worked out from the count at that moment, and
--    recorded only when it differs. Saving it twice changes
--    nothing the second time.
-- ------------------------------------------------------------
create or replace function apparel.program_set_count(p_item_id uuid, p_count integer, p_notes text default null)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_before integer;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can count Employee Apparel stock.';
  end if;
  if p_count is null or p_count < 0 then
    raise exception 'Enter the actual count.';
  end if;
  if not exists (select 1 from apparel.program_items where id = p_item_id) then
    raise exception 'That item no longer exists.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('apparel.program:' || p_item_id::text, 0));
  select coalesce(sum(qty_change), 0)::integer into v_before from apparel.program_moves where item_id = p_item_id;
  if p_count <> v_before then
    insert into apparel.program_moves (item_id, qty_change, kind, notes, created_by)
    values (p_item_id, p_count - v_before, 'adjust', nullif(trim(p_notes), ''), auth.uid());
  end if;
  update apparel.program_items
  set last_counted_at = now(), last_counted_by = auth.uid(), active = active or p_count > 0
  where id = p_item_id;

  return jsonb_build_object('before', v_before, 'change', p_count - v_before, 'on_hand', p_count);
end;
$$;

revoke all on function apparel.program_set_count(uuid, integer, text) from public, anon;
grant execute on function apparel.program_set_count(uuid, integer, text) to authenticated;

-- ------------------------------------------------------------
-- 5. Record a give-out, as before but with no box
--
--    p_lines: [{"item_id", "qty", "unit_price"}]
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
    if nullif(v_line->>'item_id', '') is null then
      raise exception 'Line % needs an item.', v_n;
    end if;
    select * into v_item from apparel.program_items where id = (v_line->>'item_id')::uuid and is_test = v_test;
    if not found then
      raise exception 'The item on line % no longer exists.', v_n;
    end if;
    v_label := v_item.name || coalesce(' – ' || v_item.color, '') || coalesce(' – ' || v_item.size, '');
    if coalesce(v_line->>'qty', '') !~ '^\d{1,6}$' or (v_line->>'qty')::integer < 1 then
      raise exception 'Enter how many of % to give out.', v_label;
    end if;
    v_qty := (v_line->>'qty')::integer;

    -- Earlier lines of this save are already counted, so one item on two lines can't take more than there are.
    select coalesce(sum(qty_change), 0)::integer into v_have from apparel.program_moves where item_id = v_item.id;
    if v_qty > v_have then
      raise exception 'Only % of % on hand (asked for %).', v_have, v_label, v_qty;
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

    insert into apparel.program_give_outs (request_id, line_no, item_id, qty, recipient_name, recipient_department_id,
                                           charge_type, charge_department_id, unit_price, notes, is_test, entered_by)
    values (p_request_id, v_n, v_item.id, v_qty, v_name, v_rdept, v_type, v_cdept, round(v_price, 2), v_notes, v_test, auth.uid())
    returning id into v_id;
    insert into apparel.program_moves (item_id, qty_change, kind, give_out_id, created_by)
    values (v_item.id, -v_qty, 'give_out', v_id, auth.uid());
  end loop;

  return jsonb_build_object('already_saved', false, 'give_outs',
    (select jsonb_agg(to_jsonb(g) order by g.line_no) from apparel.program_give_outs g where g.request_id = p_request_id));
end;
$$;

revoke all on function apparel.program_give_out(uuid, jsonb, jsonb, boolean) from public, anon;
grant execute on function apparel.program_give_out(uuid, jsonb, jsonb, boolean) to authenticated;

-- ------------------------------------------------------------
-- 6. Clear the test side: every test give-out and item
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
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can clear Employee Apparel test data.';
  end if;
  delete from apparel.program_give_outs where is_test;
  get diagnostics v_give = row_count;
  delete from apparel.program_items where is_test;    -- their stock moves go with them
  get diagnostics v_items = row_count;
  return jsonb_build_object('give_outs', v_give, 'items', v_items);
end;
$$;

revoke all on function apparel.program_clear_test() from public, anon;
grant execute on function apparel.program_clear_test() to authenticated;

commit;

notify pgrst, 'reload schema';

-- Shown under Results: the boxes are gone (false), and what is there now.
select to_regclass('apparel.program_boxes') is not null         as boxes_table_still_there,
       (select count(*) from apparel.program_items)             as items,
       (select coalesce(sum(qty_change), 0) from apparel.program_moves) as pieces_on_hand,
       (select count(*) from apparel.program_give_outs)         as give_outs;
