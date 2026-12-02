-- ============================================================
-- Invoice coding reports split a check out across invoices.
--
-- Until now a coding report took whole check outs only, oldest
-- first, and stopped at the first one that didn't fit. What was left
-- of the invoice went to department 10 as "balance to invoice
-- total". One big check out at the front of the queue (say $300 of
-- vests, with $100 invoices coming in) then held everything up: no
-- department was charged and each whole invoice went to department
-- 10, until an invoice big enough came along.
--
-- Now the check out at the edge is split. Each report still takes
-- what's waiting oldest first, and the one that doesn't fit is
-- charged for as much as the invoice has room for. The rest of it
-- waits, first in line, for the next invoice. So:
--   1. The invoice's set-up fees go to department 10 (as before).
--   2. Check outs (or what's left of one) fill the rest, oldest first.
--   3. If they don't fill it, what is left is Stock Up (as before).
--   4. There is no "balance to invoice total" any more: department 10
--      gets only set-up fees. Reports saved before this keep theirs.
-- The lines still add up to the invoice total exactly.
--
-- Changes:
--   * apparel.coding_report_lines: which reports each check out is
--     on, and how much of it each one charged. A check out is
--     waiting until its lines add up to its whole amount. A $0 check
--     out goes on the next report once, as a $0 line. Deleting a
--     report (or its invoice) deletes its lines, so what they
--     charged waits for the next report again. A check out on a
--     report can't be deleted (undone) until the report is.
--   * Check outs already on a saved report get one line for their
--     whole amount, from transactions.report_id.
--   * transactions.report_id is no longer used, and is emptied. It
--     stays only so a page that is still open on the old version
--     doesn't fail; a later file can drop it.
--   * apparel.coding_report(): the new rules. Each line also
--     returns full_amount (the whole check out), so the page can
--     mark a part.
--   * apparel.delete_document(): counts a report's check outs from
--     the new lines. Otherwise as in
--     20261202190000_delete_document_undoes_it.sql.
--
-- Order: run this first, then push the page. Safe to re-run.
-- ============================================================

begin;

create table if not exists apparel.coding_report_lines (
  report_id      uuid          not null references apparel.coding_reports(id) on delete cascade,
  transaction_id uuid          not null references apparel.transactions(id) on delete restrict,
  amount         numeric(10,2) not null check (amount >= 0),
  primary key (report_id, transaction_id)
);
create index if not exists coding_report_lines_transaction_idx on apparel.coding_report_lines (transaction_id);

alter table apparel.coding_report_lines enable row level security;

drop policy if exists "admins_select" on apparel.coding_report_lines;
drop policy if exists "admins_insert" on apparel.coding_report_lines;
drop policy if exists "admins_delete" on apparel.coding_report_lines;
create policy "admins_select" on apparel.coding_report_lines for select to authenticated using (apparel.is_admin());
create policy "admins_insert" on apparel.coding_report_lines for insert to authenticated with check (apparel.is_admin());
create policy "admins_delete" on apparel.coding_report_lines for delete to authenticated using (apparel.is_admin());

revoke all on apparel.coding_report_lines from anon;
grant select, insert, delete on apparel.coding_report_lines to authenticated;
grant all on apparel.coding_report_lines to service_role;

-- Check outs already on a saved report: one line each, for the whole amount.
insert into apparel.coding_report_lines (report_id, transaction_id, amount)
select t.report_id, t.id, round(-t.qty_change * coalesce(t.unit_cost, 0), 2)
  from apparel.transactions t
 where t.report_id is not null and t.type = 'checkout'
on conflict do nothing;

update apparel.transactions set report_id = null where report_id is not null;

create or replace function apparel.coding_report(p_invoice_id uuid, p_save boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = apparel, pg_temp
as $$
declare
  v_inv     apparel.invoices;
  v_rep     apparel.coding_reports;
  v_saved   boolean := false;
  v_avail   numeric(10,2);
  v_parts   jsonb;    -- [{ id, amount }]: what this report charges each check out
  v_lines   jsonb;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can see coding reports.' using errcode = '42501';
  end if;
  select * into v_inv from apparel.invoices where id = p_invoice_id;
  if not found then
    raise exception 'That document doesn''t exist.';
  end if;

  select * into v_rep from apparel.coding_reports where invoice_id = p_invoice_id;
  if found then
    v_saved := true;
    select coalesce(jsonb_agg(jsonb_build_object('id', l.transaction_id, 'amount', l.amount)), '[]'::jsonb)
      into v_parts from apparel.coding_report_lines l where l.report_id = v_rep.id;
  else
    if v_inv.doc_type <> 'invoice' then
      raise exception 'Only invoices get a coding report.';
    end if;
    if v_inv.total is null then
      raise exception 'Enter the invoice total first.';
    end if;
    if p_save then
      -- One report at a time, so two can't charge the same check outs.
      perform pg_advisory_xact_lock(hashtext('apparel.coding_reports'));
      select * into v_rep from apparel.coding_reports where invoice_id = p_invoice_id;
      if found then
        raise exception 'This invoice already has a coding report.';
      end if;
    end if;

    v_rep.invoice_id    := p_invoice_id;
    v_rep.invoice_total := v_inv.total;
    v_rep.setup_fees    := least(coalesce(v_inv.setup_fees, 0), v_inv.total);
    v_rep.is_test       := v_inv.is_test;
    v_avail             := v_rep.invoice_total - v_rep.setup_fees;

    -- What's still to charge on each waiting check out, oldest first. Each takes as much
    -- as the invoice has room for after the ones before it, so the one at the edge is split.
    -- Test invoices take test items' check outs only, and real ones never do.
    with c as (
      select t.id, t.created_at,
             round(-t.qty_change * coalesce(t.unit_cost, 0), 2) - coalesce(sum(l.amount), 0) as owed,
             count(l.transaction_id) as parts
        from apparel.transactions t
        join apparel.items i on i.id = t.item_id
        left join apparel.coding_report_lines l on l.transaction_id = t.id
       where t.type = 'checkout' and i.is_test = v_inv.is_test
       group by t.id
    ), w as (
      select id, created_at, owed,
             coalesce(sum(owed) over (order by created_at, id rows between unbounded preceding and 1 preceding), 0) as before
        from c
       where owed > 0 or parts = 0
    ), x as (
      select id, created_at, owed,
             case when before < v_avail or (owed = 0 and before <= v_avail)
                  then least(owed, v_avail - before) end as take
        from w
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'amount', take) order by created_at, id) filter (where take is not null), '[]'::jsonb),
           coalesce(sum(take), 0),
           count(*) filter (where owed - coalesce(take, 0) > 0),
           coalesce(sum(owed - coalesce(take, 0)), 0)
      into v_parts, v_rep.charges_total, v_rep.carried_count, v_rep.carried_total
      from x;

    v_rep.gap      := 0;
    v_rep.stock_up := v_avail - v_rep.charges_total;

    if p_save then
      insert into apparel.coding_reports (invoice_id, invoice_total, setup_fees, charges_total, gap, stock_up, carried_count, carried_total, is_test, created_by)
      values (p_invoice_id, v_rep.invoice_total, v_rep.setup_fees, v_rep.charges_total, v_rep.gap, v_rep.stock_up, v_rep.carried_count, v_rep.carried_total, v_rep.is_test, auth.uid())
      returning * into v_rep;
      insert into apparel.coding_report_lines (report_id, transaction_id, amount)
      select v_rep.id, (p->>'id')::uuid, (p->>'amount')::numeric from jsonb_array_elements(v_parts) p;
      v_saved := true;
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'date', t.created_at, 'dept_code', nullif(trim(d.code), ''), 'dept_name', d.name,
           'checked_out_by', u.display_name, 'item', i.name, 'size', i.size, 'sku', i.sku,
           'qty', -t.qty_change, 'unit_cost', coalesce(t.unit_cost, 0),
           'amount', p.amount,
           'full_amount', round(-t.qty_change * coalesce(t.unit_cost, 0), 2)
         ) order by t.created_at, t.id), '[]'::jsonb)
    into v_lines
  from jsonb_to_recordset(v_parts) as p(id uuid, amount numeric)
  join apparel.transactions t on t.id = p.id
  join apparel.items i on i.id = t.item_id
  left join apparel.departments d on d.id = t.department_id
  left join apparel.app_users u on u.user_id = t.performed_by;

  return jsonb_build_object(
    'saved', v_saved,
    'report', jsonb_build_object(
      'id', v_rep.id, 'created_at', v_rep.created_at,
      'invoice_total', v_rep.invoice_total, 'setup_fees', v_rep.setup_fees, 'charges_total', v_rep.charges_total,
      'gap', v_rep.gap, 'stock_up', v_rep.stock_up, 'carried_count', v_rep.carried_count, 'carried_total', v_rep.carried_total,
      'is_test', v_rep.is_test),
    'invoice', jsonb_build_object('id', v_inv.id, 'vendor', v_inv.vendor, 'invoice_no', v_inv.invoice_no, 'invoice_date', v_inv.invoice_date),
    'lines', v_lines);
end;
$$;

revoke all on function apparel.coding_report(uuid, boolean) from public, anon;
grant execute on function apparel.coding_report(uuid, boolean) to authenticated, service_role;

-- Deleting a document: as in 20261202190000_delete_document_undoes_it.sql, except that a
-- report's check outs are counted from coding_report_lines.
create or replace function apparel.delete_document(p_document_id uuid, p_preview boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = apparel, pg_temp
as $$
declare
  v_doc      apparel.invoices%rowtype;
  v_stock    jsonb;
  v_costs    jsonb;
  v_report   integer;
  r          record;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can delete documents.' using errcode = '42501';
  end if;
  select * into v_doc from apparel.invoices where id = p_document_id for update;
  if not found then
    raise exception 'That document doesn''t exist. Reload the page.';
  end if;

  -- Stock received against it, per item, with on hand now and after.
  select coalesce(jsonb_agg(jsonb_build_object('item_id', s.item_id, 'qty', s.qty, 'on_hand', s.on_hand, 'on_hand_after', s.on_hand - s.qty) order by s.item_id), '[]')
    into v_stock
    from (select t.item_id, sum(t.qty_change)::integer qty,
                 (select coalesce(sum(x.qty_change), 0) from apparel.transactions x where x.item_id = t.item_id)::integer on_hand
            from apparel.transactions t
           where t.invoice_id = p_document_id and t.type = 'receive'
           group by t.item_id) s;

  -- Costs it set: for each item, the cost before this invoice first set it, and whether it goes back:
  -- only when the cost is still the one this invoice set last (no later invoice, no other change).
  select coalesce(jsonb_agg(jsonb_build_object('item_id', c.item_id, 'cost_now', c.cost_now, 'cost_back', c.cost_back,
           'restore', c.unchanged and c.cost_back is not null) order by c.item_id), '[]')
    into v_costs
    from (select i.id item_id, i.unit_cost cost_now,
                 (select cu.old_cost from apparel.cost_updates cu where cu.invoice_id = p_document_id and cu.item_id = i.id order by cu.created_at, cu.id limit 1) cost_back,
                 i.unit_cost = mine.new_cost
                   and not exists (select 1 from apparel.cost_updates o
                                    where o.item_id = i.id and o.invoice_id is distinct from p_document_id and o.created_at > mine.created_at) unchanged
            from (select distinct on (cu.item_id) cu.item_id, cu.new_cost, cu.created_at
                    from apparel.cost_updates cu
                   where cu.invoice_id = p_document_id
                   order by cu.item_id, cu.created_at desc, cu.id desc) mine
            join apparel.items i on i.id = mine.item_id) c;

  select (select count(*) from apparel.coding_report_lines l where l.report_id = cr.id)::integer into v_report
    from apparel.coding_reports cr where cr.invoice_id = p_document_id;

  if not p_preview then
    for r in select (e->>'item_id')::uuid item_id, (e->>'cost_back')::numeric cost_back
               from jsonb_array_elements(v_costs) e where (e->>'restore')::boolean loop
      update apparel.items set unit_cost = r.cost_back where id = r.item_id;
    end loop;
    delete from apparel.cost_updates where invoice_id = p_document_id;
    delete from apparel.transactions where invoice_id = p_document_id and type = 'receive';
    delete from apparel.invoices where id = p_document_id;   -- its coding report goes with it
  end if;

  return jsonb_build_object(
    'deleted', not p_preview,
    'doc_type', v_doc.doc_type,
    'stock', v_stock,
    'costs_restored', coalesce((select jsonb_agg(e - 'restore') from jsonb_array_elements(v_costs) e where (e->>'restore')::boolean), '[]'),
    'costs_kept', coalesce((select jsonb_agg(e - 'restore' - 'cost_back') from jsonb_array_elements(v_costs) e where not (e->>'restore')::boolean), '[]'),
    'setup_fees', coalesce(v_doc.setup_fees, 0),
    'report_checkouts', v_report);
end;
$$;

revoke all on function apparel.delete_document(uuid, boolean) from public, anon;
grant execute on function apparel.delete_document(uuid, boolean) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';

-- Check (run separately after commit):
-- select to_regclass('apparel.coding_report_lines'),
--        (select count(*) from apparel.coding_report_lines) as lines,
--        (select count(*) from apparel.transactions where report_id is not null) as old_marks;
--   -> apparel.coding_report_lines | (one per check out already on a report) | 0
