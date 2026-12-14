-- ============================================================
-- Employee Apparel Program: the program year is part of what an
-- item is.
--
-- Until now an item was one vendor style number, colour and size,
-- and its program year was only a label. So the same polo ordered
-- again for a later year went into one pile with the leftovers
-- from the earlier year: one count, one cost.
--
-- From here an item is one style number, colour, size AND program
-- year (the owner, 2026-12-14). The same style, colour and size in
-- two years are two items, each with its own count and cost, so the
-- page can show one year on its own, the older ones can be given
-- out first, and a later year's invoice doesn't change what an
-- earlier year's leftovers cost. An item with no year is its own
-- item too, apart from every year.
--
--   * apparel.program_items_identity_key now includes the year.
--     Nothing already there can clash: the rule only gets looser.
--   * apparel.program_line_year(): reads a line's "program_year",
--     blank for none, and refuses anything that isn't a year.
--   * apparel.program_add_stock() and apparel.program_item_for_line()
--     (which packing slips and invoices use) find or make the item
--     in the line's year. A line that names an item by its id is
--     that item, whatever year the line carries.
--
-- No rows are changed: every item keeps the year it has, or none.
--
-- Run before pushing the page. Safe to re-run. If
-- 20261210180000_employee_apparel_no_boxes.sql or
-- 20261214120000_employee_apparel_paperwork.sql is ever run again,
-- run this file again after it: those hold the older functions,
-- which ignore the year.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. One item per style number, colour, size and program year, on
--    each side of test mode. No year counts as a year of its own.
-- ------------------------------------------------------------
drop index if exists apparel.program_items_identity_key;
create unique index program_items_identity_key on apparel.program_items
  (is_test, upper(trim(style_no)), lower(trim(coalesce(color, ''))), lower(trim(coalesce(size, ''))), coalesce(program_year, 0));

-- ------------------------------------------------------------
-- 2. A line's program year: null when it has none. Only the
--    functions below call it.
-- ------------------------------------------------------------
create or replace function apparel.program_line_year(p_line jsonb, p_n integer)
returns integer
language plpgsql
immutable
set search_path = apparel, pg_temp
as $$
declare
  v_text text := trim(coalesce(p_line->>'program_year', ''));
begin
  if v_text = '' then
    return null;
  end if;
  if v_text !~ '^\d{4}$' or v_text::integer not between 2000 and 2100 then
    raise exception 'Line % has a program year that is not a year. Use four digits, such as 2027, or leave it blank.', p_n;
  end if;
  return v_text::integer;
end;
$$;

revoke all on function apparel.program_line_year(jsonb, integer) from public, anon, authenticated;

-- ------------------------------------------------------------
-- 3. Add counted stock: a line without an item id finds or makes
--    the item in the line's program year.
--
--    p_lines: one per item found, each {"item_id": …, "qty": n}
--             for an item that exists, or {"style_no", "name",
--             "color", "size", "program_year", "qty"} (and
--             optionally "employee_price", "unit_cost") to find it
--             by style number, colour, size and year or make it.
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
  v_year     integer;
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
      v_year  := apparel.program_line_year(v_line, v_n);
      if v_style = '' then
        raise exception 'Line % needs a style number.', v_n;
      end if;
      select * into v_item from apparel.program_items
      where is_test = v_test and upper(trim(style_no)) = v_style
        and lower(trim(coalesce(color, ''))) = lower(coalesce(v_color, ''))
        and lower(trim(coalesce(size, ''))) = lower(coalesce(v_size, ''))
        and coalesce(program_year, 0) = coalesce(v_year, 0);
      if not found then
        if trim(coalesce(v_line->>'name', '')) = '' then
          raise exception 'Line % (style %) needs a product name.', v_n, v_style;
        end if;
        insert into apparel.program_items (style_no, name, color, size, program_year, employee_price, unit_cost, is_test, created_by)
        values (v_style, trim(v_line->>'name'), v_color, v_size, v_year,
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
-- 4. The item a packing slip or invoice line is for: found by its
--    id, or by style number, colour, size and program year, or
--    made in that year.
-- ------------------------------------------------------------
create or replace function apparel.program_item_for_line(p_line jsonb, p_n integer, p_test boolean, out item_id uuid, out created boolean)
language plpgsql
set search_path = apparel, pg_temp
as $$
declare
  v_item   apparel.program_items;
  v_style  text;
  v_color  text;
  v_size   text;
  v_year   integer;
begin
  created := false;
  if nullif(p_line->>'item_id', '') is not null then
    select * into v_item from apparel.program_items where id = (p_line->>'item_id')::uuid and is_test = p_test;
    if not found then
      raise exception 'The item on line % no longer exists.', p_n;
    end if;
  else
    v_style := upper(trim(coalesce(p_line->>'style_no', '')));
    v_color := nullif(trim(coalesce(p_line->>'color', '')), '');
    v_size  := nullif(trim(coalesce(p_line->>'size', '')), '');
    v_year  := apparel.program_line_year(p_line, p_n);
    if v_style = '' then
      raise exception 'Line % needs a style number.', p_n;
    end if;
    select * into v_item from apparel.program_items
    where is_test = p_test and upper(trim(style_no)) = v_style
      and lower(trim(coalesce(color, ''))) = lower(coalesce(v_color, ''))
      and lower(trim(coalesce(size, ''))) = lower(coalesce(v_size, ''))
      and coalesce(program_year, 0) = coalesce(v_year, 0);
    if not found then
      if trim(coalesce(p_line->>'name', '')) = '' then
        raise exception 'Line % (style %) needs a product name.', p_n, v_style;
      end if;
      insert into apparel.program_items (style_no, name, color, size, program_year, is_test, created_by)
      values (v_style, trim(p_line->>'name'), v_color, v_size, v_year, p_test, auth.uid())
      returning * into v_item;
      created := true;
    end if;
  end if;
  item_id := v_item.id;
end;
$$;

revoke all on function apparel.program_item_for_line(jsonb, integer, boolean) from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';

-- Shown under Results: year_in_identity is true. The two counts are how many items there are, and how many have no year yet.
select exists (select 1 from pg_indexes where schemaname = 'apparel' and indexname = 'program_items_identity_key' and indexdef like '%program_year%') as year_in_identity,
       (select count(*) from apparel.program_items where not is_test)                          as items,
       (select count(*) from apparel.program_items where not is_test and program_year is null) as items_with_no_year;
