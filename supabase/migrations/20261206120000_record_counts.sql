-- ============================================================
-- Last counted: every count is recorded, and saved in one step.
--
--   * apparel.items gains last_counted_at and last_counted_by.
--     The first time this runs, each item's last_counted_at is
--     filled in from its newest count adjustment, if it has one.
--   * apparel.record_count(): what Adjust count calls. Admins
--     only. It takes the count on the rack, works out the change
--     from the stock at that moment, records an adjustment only
--     when the count differs, and always stamps last_counted_at.
--     A count that matches the app is now recorded too (before,
--     it saved nothing). It takes the same per-item lock as a
--     check out (20261203120000_no_checkout_below_zero.sql), so a
--     check out on another device can't land between reading the
--     stock and saving the change.
--   * apparel.inventory gains last_counted_at and last_counted_by
--     on the end.
--
-- This file holds the current version of apparel.inventory. After
-- it has run, 20261205120000_on_order.sql stops with an error if
-- run again and changes nothing.
--
-- Run before pushing the page that goes with it. Safe to re-run.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. When each item was last counted (filled in on the first run)
-- ------------------------------------------------------------
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'apparel' and table_name = 'items' and column_name = 'last_counted_at') then
    alter table apparel.items add column last_counted_at timestamptz;
    alter table apparel.items add column last_counted_by uuid references auth.users(id) on delete set null;

    update apparel.items i
    set last_counted_at = t.created_at, last_counted_by = t.performed_by
    from (select distinct on (item_id) item_id, created_at, performed_by
          from apparel.transactions where type = 'adjust'
          order by item_id, created_at desc, id desc) t
    where t.item_id = i.id;
  end if;
end;
$$;

-- ------------------------------------------------------------
-- 2. Record a count (admins only)
--
--    p_rack_count is what's on the rack; overflow is left as it
--    is (an item with nothing in overflow has it all on the rack).
-- ------------------------------------------------------------
create or replace function apparel.record_count(p_item_id uuid, p_rack_count integer, p_notes text default null)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_on_hand  integer;
  v_overflow integer;
  v_rack     integer;
  v_delta    integer;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can record a count.';
  end if;
  if p_rack_count is null or p_rack_count < 0 then
    raise exception 'Enter the actual count.';
  end if;
  if not exists (select 1 from apparel.items where id = p_item_id) then
    raise exception 'That item no longer exists.';
  end if;

  -- The same lock a check out takes, so the stock can't change between here and the insert below.
  perform pg_advisory_xact_lock(hashtextextended('apparel.checkout:' || p_item_id::text, 0));

  select coalesce(sum(qty_change), 0)::integer into v_on_hand from apparel.transactions where item_id = p_item_id;
  select greatest(least(coalesce(sum(qty), 0), v_on_hand), 0)::integer into v_overflow from apparel.overflow_moves where item_id = p_item_id;
  v_rack := v_on_hand - v_overflow;
  v_delta := p_rack_count - v_rack;

  if v_delta <> 0 then
    insert into apparel.transactions (type, item_id, qty_change, performed_by, notes)
    values ('adjust', p_item_id, v_delta, auth.uid(), nullif(trim(p_notes), ''));
  end if;

  update apparel.items set last_counted_at = now(), last_counted_by = auth.uid() where id = p_item_id;

  return jsonb_build_object('rack_before', v_rack, 'change', v_delta, 'on_hand', v_on_hand + v_delta);
end;
$$;

revoke all on function apparel.record_count(uuid, integer, text) from public, anon;
grant execute on function apparel.record_count(uuid, integer, text) to authenticated;

-- ------------------------------------------------------------
-- 3. The view the page reads: as in 20261205120000_on_order.sql,
--    with last counted added on the end.
-- ------------------------------------------------------------
create or replace view apparel.inventory as
  select a.*,
         greatest(least(coalesce(m.qty, 0), a.on_hand), 0)::integer                as overflow,
         (a.on_hand - greatest(least(coalesce(m.qty, 0), a.on_hand), 0))::integer  as on_rack,
         coalesce(greatest(least(coalesce(m.qty, 0), a.on_hand), 0) > 0
           and a.on_hand - greatest(least(coalesce(m.qty, 0), a.on_hand), 0) <= a.reorder_threshold, false) as refill,
         i.overflow_location,
         i.side,
         i.on_order_at,
         i.on_order_note,
         i.on_order_by,
         i.last_counted_at,
         i.last_counted_by
  from apparel.inventory_all a
  join apparel.items i on i.id = a.id
  left join (select item_id, sum(qty) as qty from apparel.overflow_moves group by item_id) m on m.item_id = a.id
  where apparel.is_member();
revoke all on apparel.inventory from public, anon, authenticated;
grant select on apparel.inventory to authenticated;

commit;

notify pgrst, 'reload schema';

-- Shown under Results: how many items have been counted, and how
-- many never have.
select count(*) filter (where last_counted_at is not null) as counted,
       count(*) filter (where last_counted_at is null)     as never_counted
from apparel.items where active and not is_test;
