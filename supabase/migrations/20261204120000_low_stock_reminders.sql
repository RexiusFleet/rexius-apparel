-- ============================================================
-- Low-stock reminders, and "Also low stock" on every alert.
--
--   * Reminders. An item that is still Low (or still needs a
--     Refill from overflow) a week after the last email about it
--     is emailed again, and again each week until it is restocked.
--     The check runs at 7 am Pacific time, Monday to Friday, from
--     Supabase's scheduler (pg_cron). Reminders are queued in
--     apparel.low_stock_alerts like any other alert, with
--     reminder = true, so the low-stock-alert function sends them,
--     retries them and records what happened in the same way.
--     "A week" goes by calendar day: an item emailed on a Monday is
--     reminded about the next Monday morning. An item that is Low
--     but was never emailed (its reorder point was raised, say) is
--     reminded about at the next morning check.
--   * apparel.low_stock_items(): every active item that is Low or
--     needs a Refill right now, with when it was last emailed. The
--     low-stock-alert function lists the ones not already in an
--     email under "Also low stock", so every alert shows everything
--     that needs attention.
--   * apparel.claim_low_stock_alerts() also returns reminder and
--     last_emailed.
--
-- Test items get no scheduled reminders (they sit at Low after
-- Clear test activity). To try a reminder in test mode, run
--   select apparel.queue_low_stock_reminders(p_test => true);
-- which reminds straight away about every test item that is Low
-- and has had a test alert, to whoever made that change.
--
-- Before running: turn on pg_cron (Database -> Extensions). Without
-- it this file still runs, but no reminders go out until it is run
-- again with pg_cron on (the results say so).
--
-- Run before deploying the low-stock-alert function that goes with
-- it. Safe to re-run until 20261205120000_on_order.sql has run.
-- After that, running this file again stops with an error ("cannot
-- change return type of existing function") and changes nothing:
-- the on order file holds the current versions of the functions
-- below. The morning pg_cron job is set up only here.
-- ============================================================

begin;

alter table apparel.low_stock_alerts add column if not exists reminder boolean not null default false;

-- ------------------------------------------------------------
-- 1. What is Low or needs a Refill right now
-- ------------------------------------------------------------
create or replace function apparel.low_stock_items()
returns table (
  item_id uuid, name text, size text, sku text,
  on_hand integer, reorder_threshold integer, overflow integer,
  is_test boolean, kind text, last_emailed timestamptz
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
         (select max(a.sent_at) from apparel.low_stock_alerts a where a.item_id = x.id and a.status = 'sent')
  from (
    select i.id, i.name, i.color, i.size, i.sku, i.reorder_threshold, i.is_test, s.on_hand,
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
-- 2. Queue the reminders that are due
--
--    The scheduler calls this with no arguments twice each morning
--    (14:00 and 15:00 UTC, so one of them is 7 am Pacific in summer
--    and winter alike). It does nothing unless it's 7 am on a
--    weekday in Pacific time. p_at stands in for "now" in the tests.
-- ------------------------------------------------------------
create or replace function apparel.queue_low_stock_reminders(p_test boolean default false, p_at timestamptz default now())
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
-- 3. The Edge Function's claim, now also returning reminder and
--    last_emailed. As in 20261123120000_overflow.sql otherwise.
--    Dropped first because its list of returned columns changes.
-- ------------------------------------------------------------
drop function if exists apparel.claim_low_stock_alerts();
create function apparel.claim_low_stock_alerts()
returns table (
  id bigint, item_id uuid, name text, size text, sku text,
  on_hand integer, reorder_threshold integer, is_test boolean,
  triggered_by uuid, created_at timestamptz, kind text, overflow integer,
  reminder boolean, last_emailed timestamptz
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
         (select max(b.sent_at) from apparel.low_stock_alerts b where b.item_id = c.item_id and b.status = 'sent')
  from claimed c
  join apparel.items i on i.id = c.item_id
  order by i.name, i.color nulls first, i.size;
$$;

revoke all on function apparel.claim_low_stock_alerts() from public, anon, authenticated;
grant execute on function apparel.claim_low_stock_alerts() to service_role;

-- ------------------------------------------------------------
-- 4. The morning check, when pg_cron is on. Scheduling the same
--    name again replaces the job, so re-running is safe.
-- ------------------------------------------------------------
do $$
begin
  if to_regprocedure('cron.schedule(text, text, text)') is not null then
    execute $q$select cron.schedule('apparel-low-stock-reminders', '0 14,15 * * *', 'select apparel.queue_low_stock_reminders()')$q$;
  else
    raise warning 'pg_cron is not on, so no reminders will go out. Turn it on under Database -> Extensions and run this file again.';
  end if;
end;
$$;

commit;

notify pgrst, 'reload schema';

-- Shown under Results: whether the morning check is set up.
select case when to_regprocedure('cron.schedule(text, text, text)') is null
            then 'pg_cron is off: turn it on under Database -> Extensions, then run this file again'
            else 'Morning reminder check is scheduled' end as reminders;
