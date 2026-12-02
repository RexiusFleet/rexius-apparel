-- ============================================================
-- Taking back a receive can't take an item below zero.
--
-- Until now, removing a receive (Undo in Inventory, Recent
-- activity) or deleting the packing slip it came from (Admin,
-- Documents, Delete) took its stock back even when some of it had
-- already been checked out, so on hand went below zero. Now, when
-- a signed-in person removes stock that way, the database refuses
-- if any item would end up below zero, and nothing is removed.
-- The message names the item, how many are on hand and how many
-- it would take back.
--
--   * Covers anything that removes stock: a receive, or an
--     adjustment that added stock.
--   * Removing a check out (which puts stock back) is never
--     refused.
--   * Clearing test activity removes an item's whole history at
--     once, which leaves it at zero, so it still works.
--   * Rows removed in the SQL Editor (no login) are not checked.
--   * A check out of the same item at the same moment takes its
--     turn, so the two can't together leave less than zero.
--
-- Push the page after running this, so it explains before asking.
-- Nothing to deploy. Safe to re-run.
-- ============================================================

begin;

create or replace function apparel.tx_delete_stock()
returns trigger language plpgsql security definer
set search_path = apparel, pg_temp
as $$
declare
  r       record;
  v_label text;
begin
  if auth.uid() is null then
    return null;   -- the SQL Editor keeps doing what it is told
  end if;

  -- Items that lost stock in this statement, one at a time in a fixed order,
  -- the same turn a check out of that item waits for (apparel.tx_checkout_stock).
  for r in select item_id from gone group by item_id having bool_or(qty_change > 0) order by item_id loop
    perform pg_advisory_xact_lock(hashtextextended('apparel.checkout:' || r.item_id::text, 0));
  end loop;

  for r in select g.item_id, sum(g.qty_change)::integer removed,
                  (select coalesce(sum(t.qty_change), 0) from apparel.transactions t where t.item_id = g.item_id)::integer left_after
             from gone g
            group by g.item_id
           having bool_or(g.qty_change > 0)
            order by g.item_id loop
    if r.left_after < 0 then
      select concat_ws(' – ', name, nullif(trim(color), ''), nullif(trim(size), '')) into v_label
        from apparel.items where id = r.item_id;
      raise exception '% would go below zero: % on hand, and this takes back %. Some of it has already gone out, so nothing was removed. If the count is wrong, set the real count with Adjust count on Inventory instead.',
        coalesce(v_label, 'An item'), greatest(r.left_after + r.removed, 0), r.removed
        using errcode = '23514';
    end if;
  end loop;
  return null;
end;
$$;

revoke all on function apparel.tx_delete_stock() from public, anon, authenticated;

drop trigger if exists tx_delete_stock on apparel.transactions;
create trigger tx_delete_stock
  after delete on apparel.transactions
  referencing old table as gone
  for each statement execute function apparel.tx_delete_stock();

commit;

-- Check (optional, run separately). Should give one row: 1.
-- select count(*) from pg_trigger where tgname = 'tx_delete_stock';
