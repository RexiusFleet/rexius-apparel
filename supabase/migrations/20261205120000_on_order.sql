-- ============================================================
-- On order: pause low-stock reminders for items already reordered.
--
--   * apparel.items gains on_order_at (when it was marked; null
--     means not on order), on_order_note (optional, e.g. "due
--     Dec 10") and on_order_by.
--   * apparel.set_on_order(): the only way the page sets or clears
--     the mark. Admins only. Marking an item already on order keeps
--     its date and only changes the note.
--   * A receive that takes an item above its reorder point (no
--     longer Low) takes the mark off. A partial delivery that
--     leaves it Low keeps it. An item with no reorder point loses
--     the mark on any receive.
--   * Reminders (apparel.queue_low_stock_reminders) skip an item
--     while it's on order, for up to 3 weeks by Pacific calendar
--     day. After that they come back weekly, saying "on order
--     since ...", in case the order went astray. The first email
--     when an item drops to Low isn't affected.
--   * apparel.inventory gains on_order_at, on_order_note and
--     on_order_by; apparel.low_stock_items() and
--     apparel.claim_low_stock_alerts() gain on_order_at and
--     on_order_note, so the page and the emails can show it.
--
-- This file holds the current versions of low_stock_items(),
-- queue_low_stock_reminders() and claim_low_stock_alerts(). After
-- it has run, 20261204120000_low_stock_reminders.sql stops with an
-- error if run again and changes nothing.
--
-- Run before deploying low-stock-alert and pushing the page that
-- go with it. Safe to re-run until 20261206120000_record_counts.sql
-- has run. After that, running this file again stops with an error
-- ("cannot drop columns from view") and changes nothing: the record
-- counts file holds the current version of apparel.inventory. The
-- functions above are still current here.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. The mark
-- ------------------------------------------------------------
alter table apparel.items add column if not exists on_order_at timestamptz;
alter table apparel.items add column if not exists on_order_note text;
alter table apparel.items add column if not exists on_order_by uuid references auth.users(id) on delete set null;

create or replace function apparel.set_on_order(p_item_ids uuid[], p_on boolean, p_note text default null)
returns integer
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_n integer;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can mark items on order.';
  end if;
  update apparel.items
  set on_order_at   = case when p_on then coalesce(on_order_at, now()) end,
      on_order_by   = case when p_on then case when on_order_at is null then auth.uid() else on_order_by end end,
      on_order_note = case when p_on then nullif(trim(p_note), '') end
  where id = any(p_item_ids);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function apparel.set_on_order(uuid[], boolean, text) from public, anon;
grant execute on function apparel.set_on_order(uuid[], boolean, text) to authenticated;

-- ------------------------------------------------------------
-- 2. A receive that ends Low takes the mark off
-- ------------------------------------------------------------
create or replace function apparel.tx_clear_on_order()
returns trigger
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
begin
  update apparel.items i
  set on_order_at = null, on_order_by = null, on_order_note = null
  where i.id in (select distinct n.item_id from new_rows n where n.type = 'receive' and n.qty_change > 0)
    and i.on_order_at is not null
    and (i.reorder_threshold is null
         or (select coalesce(sum(t.qty_change), 0) from apparel.transactions t where t.item_id = i.id) > i.reorder_threshold);
  return null;
end;
$$;

revoke all on function apparel.tx_clear_on_order() from public, anon, authenticated;

drop trigger if exists tx_clear_on_order on apparel.transactions;
create trigger tx_clear_on_order
  after insert on apparel.transactions
  referencing new table as new_rows
  for each statement execute function apparel.tx_clear_on_order();

-- ------------------------------------------------------------
-- 3. The view the page reads: as in 20261124120000_side_inventory.sql,
--    with the on order columns added on the end.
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
         i.on_order_by
  from apparel.inventory_all a
  join apparel.items i on i.id = a.id
  left join (select item_id, sum(qty) as qty from apparel.overflow_moves group by item_id) m on m.item_id = a.id
  where apparel.is_member();
revoke all on apparel.inventory from public, anon, authenticated;
grant select on apparel.inventory to authenticated;

-- ------------------------------------------------------------
-- 4. What is Low right now: as in 20261204120000, plus on order.
--    Dropped first because its list of returned columns changes
--    (which drops the reminder function that uses it; it's made
--    again below).
-- ------------------------------------------------------------
drop function if exists apparel.queue_low_stock_reminders(boolean, timestamptz);
drop function if exists apparel.low_stock_items();
create function apparel.low_stock_items()
returns table (
  item_id uuid, name text, size text, sku text,
  on_hand integer, reorder_threshold integer, overflow integer,
  is_test boolean, kind text, last_emailed timestamptz,
  on_order_at timestamptz, on_order_note text
)
language sql
stable
security definer
set search_path = apparel, pg_temp
as $$
  select x.id,
         x.name || coalesce(' – ' || nullif(trim(x.color), ''), ''),
         x.size, x.sku, x.on_hand, x.reorder_threshold, x.overflow, x.is_test,
         case when x.on_hand <= x.reorder_threshold then 'low' else 'refill' end,
         (select max(a.sent_at) from apparel.low_stock_alerts a where a.item_id = x.id and a.status = 'sent'),
         x.on_order_at, x.on_order_note
  from (
    select i.id, i.name, i.color, i.size, i.sku, i.reorder_threshold, i.is_test, i.on_order_at, i.on_order_note, s.on_hand,
           greatest(least(o.raw, s.on_hand), 0) as overflow
    from apparel.items i
    cross join lateral (
      select coalesce(sum(t.qty_change), 0)::integer as on_hand from apparel.transactions t where t.item_id = i.id
    ) s
    cross join lateral (
      select coalesce(sum(m.qty), 0)::integer as raw from apparel.overflow_moves m where m.item_id = i.id
    ) o
    where i.active and i.reorder_threshold is not null
  ) x
  where x.on_hand <= x.reorder_threshold
     or (x.overflow > 0 and x.on_hand - x.overflow <= x.reorder_threshold)
  order by x.name, x.color nulls first, x.size;
$$;

revoke all on function apparel.low_stock_items() from public, anon, authenticated;
grant execute on function apparel.low_stock_items() to service_role;

-- ------------------------------------------------------------
-- 5. Reminders: as in 20261204120000, skipping items on order for
--    less than 3 weeks.
-- ------------------------------------------------------------
create function apparel.queue_low_stock_reminders(p_test boolean default false, p_at timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_local  timestamp := p_at at time zone 'America/Los_Angeles';
  v_queued integer := 0;
begin
  if not p_test and (extract(hour from v_local) <> 7 or extract(isodow from v_local) > 5) then
    return 0;
  end if;

  insert into apparel.low_stock_alerts (item_id, on_hand, reorder_threshold, is_test, triggered_by, kind, overflow, reminder, created_at)
  select l.item_id, l.on_hand, l.reorder_threshold, l.is_test, w.triggered_by, l.kind, l.overflow, true, p_at
  from apparel.low_stock_items() l
  -- Who made the latest change that alerted: test reminders go to them.
  left join lateral (
    select a.triggered_by from apparel.low_stock_alerts a
    where a.item_id = l.item_id and a.triggered_by is not null
    order by a.id desc limit 1
  ) w on true
  where l.is_test = p_test
    and (not p_test or w.triggered_by is not null)
    -- On order: no reminders for 3 weeks from the day it was marked.
    and (l.on_order_at is null
         or (l.on_order_at at time zone 'America/Los_Angeles')::date <= v_local::date - 21)
    -- Nothing emailed (or still on its way) in the last 7 days, by Pacific calendar day.
    and (p_test or not exists (
      select 1 from apparel.low_stock_alerts a
      where a.item_id = l.item_id
        and (a.status in ('pending', 'sending', 'sent')
             or (a.status = 'failed' and a.attempts < 5 and a.created_at > p_at - interval '1 day'))
        and (a.created_at at time zone 'America/Los_Angeles')::date > v_local::date - 7
    ));
  get diagnostics v_queued = row_count;

  if v_queued > 0 then
    begin
      perform net.http_post(
        url := 'https://hibjqcgitqtgmkurghlw.supabase.co/functions/v1/low-stock-alert',
        body := '{}'::jsonb,
        timeout_milliseconds := 30000
      );
    exception when others then
      raise warning 'Low-stock reminders queued, but the email function could not be called: %', sqlerrm;
    end;
  end if;
  return v_queued;
end;
$$;

revoke all on function apparel.queue_low_stock_reminders(boolean, timestamptz) from public, anon, authenticated;

-- ------------------------------------------------------------
-- 6. The Edge Function's claim: as in 20261204120000, plus on order.
-- ------------------------------------------------------------
drop function if exists apparel.claim_low_stock_alerts();
create function apparel.claim_low_stock_alerts()
returns table (
  id bigint, item_id uuid, name text, size text, sku text,
  on_hand integer, reorder_threshold integer, is_test boolean,
  triggered_by uuid, created_at timestamptz, kind text, overflow integer,
  reminder boolean, last_emailed timestamptz,
  on_order_at timestamptz, on_order_note text
)
language sql
security definer
set search_path = apparel, pg_temp
as $$
  with due as (
    select a.id
    from apparel.low_stock_alerts a
    where a.attempts < 5
      and a.created_at > now() - interval '1 day'
      and (a.status in ('pending', 'failed')
           or (a.status = 'sending' and a.last_attempt_at < now() - interval '10 minutes'))
    order by a.id
    for update skip locked
  ), claimed as (
    update apparel.low_stock_alerts a
    set status = 'sending', attempts = a.attempts + 1, last_attempt_at = now()
    from due
    where a.id = due.id
    returning a.id, a.item_id, a.on_hand, a.reorder_threshold, a.is_test, a.triggered_by, a.created_at, a.kind, a.overflow, a.reminder
  )
  select c.id, c.item_id,
         i.name || coalesce(' – ' || nullif(trim(i.color), ''), ''),
         i.size, i.sku, c.on_hand, c.reorder_threshold, c.is_test, c.triggered_by, c.created_at, c.kind, c.overflow,
         c.reminder,
         (select max(b.sent_at) from apparel.low_stock_alerts b where b.item_id = c.item_id and b.status = 'sent'),
         i.on_order_at, i.on_order_note
  from claimed c
  join apparel.items i on i.id = c.item_id
  order by i.name, i.color nulls first, i.size;
$$;

revoke all on function apparel.claim_low_stock_alerts() from public, anon, authenticated;
grant execute on function apparel.claim_low_stock_alerts() to service_role;

commit;

notify pgrst, 'reload schema';

-- Shown under Results: should say true.
select exists (select 1 from information_schema.columns
               where table_schema = 'apparel' and table_name = 'inventory' and column_name = 'on_order_at') as on_order_ready;
