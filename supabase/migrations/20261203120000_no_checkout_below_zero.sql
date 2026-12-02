-- ============================================================
-- A check out can't take an item below zero.
--
-- Until now the page only showed an orange "more than on hand"
-- note, and the database recorded whatever it was sent, so stock
-- could go negative. Now, for every check out recorded by a
-- signed-in person (checkout users and admins alike), the
-- database refuses it when there aren't enough on hand. Overflow
-- counts, since it is part of on hand.
--
--   * A check out of several items is one save: if any line is
--     short, nothing is recorded, and the message names the item,
--     how many are left and how many were asked for.
--   * Two lines of the same item (charged to two departments)
--     count together.
--   * Two people checking out the same item at the same moment
--     take turns, so they can't both take the last one.
--   * Rows added in the SQL Editor (no login) are not checked, so
--     one-off corrections work as before.
--   * Receives, adjustments and undoing a receive are not
--     checked. If the count is wrong, an admin fixes it with
--     Adjust count, and check outs work again.
--
-- Nothing to deploy. Push the page after running this, so the
-- cart explains it before Confirm is tapped. Safe to re-run.
-- ============================================================

begin;

create or replace function apparel.tx_checkout_stock()
returns trigger language plpgsql security definer
set search_path = apparel, pg_temp
as $$
declare
  v_on_hand integer;
  v_label   text;
begin
  if new.type <> 'checkout' or auth.uid() is null then
    return new;   -- only check outs, and only from a login; the SQL Editor keeps what it is given
  end if;
  if not apparel.is_member() then
    return new;   -- row-level security refuses it anyway, without saying how many are on hand
  end if;

  -- One check out of an item at a time, so two people can't both take the last one.
  perform pg_advisory_xact_lock(hashtextextended('apparel.checkout:' || new.item_id::text, 0));

  -- Counts earlier lines of the same save too.
  select coalesce(sum(qty_change), 0) into v_on_hand
    from apparel.transactions where item_id = new.item_id;

  if v_on_hand + new.qty_change < 0 then
    select concat_ws(' – ', name, nullif(trim(color), ''), nullif(trim(size), '')) into v_label
      from apparel.items where id = new.item_id;
    raise exception 'Not enough % on hand: % left, % asked for. Nothing was checked out. If you have them in hand, the count is off: an admin can fix it with Adjust count.',
      coalesce(v_label, 'of that item'), greatest(v_on_hand, 0), -new.qty_change
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function apparel.tx_checkout_stock() from public, anon, authenticated;

drop trigger if exists tx_checkout_stock on apparel.transactions;
create trigger tx_checkout_stock
  before insert on apparel.transactions
  for each row execute function apparel.tx_checkout_stock();

commit;

-- Check (optional, run separately). Should give one row: 1.
-- select count(*) from pg_trigger where tgname = 'tx_checkout_stock';
--
-- Items already below zero (optional). Each one needs Adjust count
-- before it can be checked out again.
-- select name, color, size, sku, on_hand from apparel.inventory_all where on_hand < 0 order by name;
