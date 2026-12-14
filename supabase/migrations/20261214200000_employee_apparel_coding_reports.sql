-- ============================================================
-- Employee Apparel Program: invoice coding reports.
--
-- Accounting codes a program invoice the way it codes a high-vis
-- one: by department, with what is left over as Stock Up. Every
-- piece is charged to the department it was given out to, whether
-- or not the employee paid for part of their order (accounting
-- credits that payment to the department itself), so the report
-- only needs the give-outs charged to a department.
--
-- It works like apparel.coding_report() does for high-vis, on the
-- program's own tables, so neither report ever sees the other's
-- invoices or charges:
--
--   * Set-up fees come off the invoice total first (the page shows
--     them under department 10, as it does for high-vis).
--   * What is still to charge on department give-outs fills the
--     rest, oldest first. The give-out at the edge is split, and the
--     rest of it goes first on the next invoice's report.
--   * Whatever the give-outs don't fill is Stock Up: the extras kept
--     for new hires and events.
--
--   * apparel.program_coding_reports: one per invoice, with the
--     figures it was made from.
--   * apparel.program_coding_report_lines: how much of each give-out
--     each report charged.
--   * apparel.program_coding_report(document, save): the report as a
--     preview, or saved. A saved one is returned as it was saved.
--   * apparel.program_delete_coding_report(): deletes one, so what it
--     charged goes back in line.
--   * apparel.program_undo_give_out() now explains why a give-out on
--     a saved report can't be undone, and apparel.program_clear_test()
--     clears test reports first.
--
-- Run before pushing the page. Safe to re-run. If
-- 20261214120000_employee_apparel_paperwork.sql is ever run again,
-- run this file again after it: that file holds the older
-- program_clear_test().
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------
create table if not exists apparel.program_coding_reports (
  id            uuid primary key default gen_random_uuid(),
  document_id   uuid not null unique references apparel.program_documents(id) on delete cascade,
  invoice_total numeric(12,2) not null,
  setup_fees    numeric(12,2) not null default 0,   -- shown under department 10
  charges_total numeric(12,2) not null default 0,   -- give-outs on this report
  stock_up      numeric(12,2) not null default 0,
  carried_count integer       not null default 0,   -- give-outs left for the next invoice
  carried_total numeric(12,2) not null default 0,
  is_test       boolean       not null default false,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz   not null default now()
);

-- A give-out on a saved report can't be deleted until the report is (on delete restrict).
create table if not exists apparel.program_coding_report_lines (
  report_id   uuid          not null references apparel.program_coding_reports(id) on delete cascade,
  give_out_id uuid          not null references apparel.program_give_outs(id) on delete restrict,
  amount      numeric(12,2) not null check (amount >= 0),
  primary key (report_id, give_out_id)
);
create index if not exists program_coding_report_lines_give_out_idx on apparel.program_coding_report_lines (give_out_id);

alter table apparel.program_coding_reports      enable row level security;
alter table apparel.program_coding_report_lines enable row level security;

drop policy if exists "admins_select" on apparel.program_coding_reports;
drop policy if exists "admins_select" on apparel.program_coding_report_lines;
create policy "admins_select" on apparel.program_coding_reports      for select to authenticated using (apparel.is_admin());
create policy "admins_select" on apparel.program_coding_report_lines for select to authenticated using (apparel.is_admin());

-- Read-only from the page: reports are made and deleted through the functions below.
revoke all on apparel.program_coding_reports, apparel.program_coding_report_lines from public, anon, authenticated;
grant select on apparel.program_coding_reports, apparel.program_coding_report_lines to authenticated;
grant all on apparel.program_coding_reports, apparel.program_coding_report_lines to service_role;

-- ------------------------------------------------------------
-- 2. The report. p_save false is a preview and changes nothing.
-- ------------------------------------------------------------
create or replace function apparel.program_coding_report(p_document_id uuid, p_save boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_doc     apparel.program_documents;
  v_rep     apparel.program_coding_reports;
  v_saved   boolean := false;
  v_setup   numeric(12,2);
  v_avail   numeric(12,2);
  v_parts   jsonb;
  v_charges numeric(12,2);
  v_ccount  integer;
  v_ctotal  numeric(12,2);
  v_lines   jsonb;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can see Employee Apparel coding reports.' using errcode = '42501';
  end if;
  select * into v_doc from apparel.program_documents where id = p_document_id;
  if not found then
    raise exception 'That document no longer exists.';
  end if;

  select * into v_rep from apparel.program_coding_reports where document_id = p_document_id;
  if found then
    -- Already saved: return it as it was saved, whatever has been given out since.
    v_saved := true;
    select coalesce(jsonb_agg(jsonb_build_object('id', l.give_out_id, 'amount', l.amount)), '[]'::jsonb)
      into v_parts from apparel.program_coding_report_lines l where l.report_id = v_rep.id;
  else
    if v_doc.doc_type <> 'invoice' or v_doc.processed_at is null then
      raise exception 'Only a saved invoice gets a coding report.';
    end if;
    if v_doc.total is null then
      raise exception 'This invoice was saved without its total, so it can''t be coded. Delete it under Paperwork and read it again with the total filled in.'
        using hint = 'no_total';
    end if;
    if p_save then
      -- One save at a time, so two reports can't charge the same give-outs.
      perform pg_advisory_xact_lock(hashtextextended('apparel.program_coding_reports', 0));
      if exists (select 1 from apparel.program_coding_reports where document_id = p_document_id) then
        raise exception 'This invoice already has a coding report.';
      end if;
    end if;

    v_setup := least(coalesce(v_doc.setup_fees, 0), v_doc.total);
    v_avail := v_doc.total - v_setup;

    -- Still to charge on each department give-out, filled into the invoice oldest first. The one at the
    -- edge takes what room is left, and the rest of it stays owed for the next invoice.
    with c as (
      select g.id, g.given_at,
             round(g.qty * g.unit_price, 2) - coalesce((select sum(l.amount) from apparel.program_coding_report_lines l where l.give_out_id = g.id), 0) as owed,
             (select count(*) from apparel.program_coding_report_lines l where l.give_out_id = g.id) as parts
        from apparel.program_give_outs g
       where g.charge_type = 'department' and g.is_test = v_doc.is_test
    ), w as (
      select c.id, c.given_at, c.owed,
             coalesce(sum(c.owed) over (order by c.given_at, c.id rows between unbounded preceding and 1 preceding), 0) as before
        from c
       where c.owed > 0 or c.parts = 0
    ), x as (
      select w.id, w.given_at, w.owed,
             case when w.before < v_avail or (w.owed = 0 and w.before <= v_avail) then least(w.owed, v_avail - w.before) end as take
        from w
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.take) order by x.given_at, x.id) filter (where x.take is not null), '[]'::jsonb),
           coalesce(sum(x.take), 0),
           count(*) filter (where x.owed - coalesce(x.take, 0) > 0),
           coalesce(sum(x.owed - coalesce(x.take, 0)), 0)
      into v_parts, v_charges, v_ccount, v_ctotal
      from x;

    v_rep.document_id   := v_doc.id;
    v_rep.invoice_total := v_doc.total;
    v_rep.setup_fees    := v_setup;
    v_rep.charges_total := v_charges;
    v_rep.stock_up      := v_avail - v_charges;
    v_rep.carried_count := v_ccount;
    v_rep.carried_total := v_ctotal;
    v_rep.is_test       := v_doc.is_test;

    if p_save then
      insert into apparel.program_coding_reports (document_id, invoice_total, setup_fees, charges_total, stock_up, carried_count, carried_total, is_test, created_by)
      values (v_doc.id, v_rep.invoice_total, v_rep.setup_fees, v_rep.charges_total, v_rep.stock_up, v_rep.carried_count, v_rep.carried_total, v_rep.is_test, auth.uid())
      returning * into v_rep;
      insert into apparel.program_coding_report_lines (report_id, give_out_id, amount)
      select v_rep.id, p.id, p.amount from jsonb_to_recordset(v_parts) as p(id uuid, amount numeric);
      v_saved := true;
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', g.id, 'date', g.given_at,
           'dept_code', nullif(trim(coalesce(d.code, '')), ''), 'dept_name', d.name,
           'recipient', g.recipient_name,
           'item', i.name, 'color', i.color, 'size', i.size, 'style_no', i.style_no,
           'qty', g.qty, 'unit_cost', g.unit_price,
           'amount', p.amount, 'full_amount', round(g.qty * g.unit_price, 2)
         ) order by g.given_at, g.id), '[]'::jsonb)
    into v_lines
    from jsonb_to_recordset(v_parts) as p(id uuid, amount numeric)
    join apparel.program_give_outs g on g.id = p.id
    join apparel.program_items i on i.id = g.item_id
    left join apparel.departments d on d.id = g.charge_department_id;

  return jsonb_build_object(
    'saved', v_saved,
    'report', jsonb_build_object('id', v_rep.id, 'created_at', v_rep.created_at, 'invoice_total', v_rep.invoice_total, 'setup_fees', v_rep.setup_fees,
      'charges_total', v_rep.charges_total, 'stock_up', v_rep.stock_up, 'carried_count', v_rep.carried_count, 'carried_total', v_rep.carried_total, 'is_test', v_rep.is_test),
    'invoice', jsonb_build_object('id', v_doc.id, 'vendor', v_doc.vendor, 'invoice_no', v_doc.invoice_no, 'invoice_date', v_doc.doc_date),
    'lines', v_lines);
end;
$$;

revoke all on function apparel.program_coding_report(uuid, boolean) from public, anon;
grant execute on function apparel.program_coding_report(uuid, boolean) to authenticated;

-- ------------------------------------------------------------
-- 3. Delete a report: what it charged goes back in line for the
--    next invoice's report.
-- ------------------------------------------------------------
create or replace function apparel.program_delete_coding_report(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_rep   apparel.program_coding_reports;
  v_lines integer;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can delete an Employee Apparel coding report.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('apparel.program_coding_reports', 0));
  select * into v_rep from apparel.program_coding_reports where id = p_id;
  if not found then
    raise exception 'That coding report no longer exists. It may already have been deleted.';
  end if;
  select count(*) into v_lines from apparel.program_coding_report_lines where report_id = p_id;
  delete from apparel.program_coding_reports where id = p_id;   -- its lines go with it
  return jsonb_build_object('document_id', v_rep.document_id, 'give_outs', v_lines);
end;
$$;

revoke all on function apparel.program_delete_coding_report(uuid) from public, anon;
grant execute on function apparel.program_delete_coding_report(uuid) to authenticated;

-- ------------------------------------------------------------
-- 4. Undo a give-out: one on a saved report says so, in place of
--    the database's own foreign key message.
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
  if exists (select 1 from apparel.program_coding_report_lines where give_out_id = p_id) then
    raise exception 'This give-out is on a saved invoice coding report, so it can''t be undone. Delete the report first (Employee Apparel, Paperwork, Report), then undo it.'
      using hint = 'coded';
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
-- 5. Clear the test side: test reports go first, since a give-out
--    on a saved report can't be deleted.
-- ------------------------------------------------------------
create or replace function apparel.program_clear_test()
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_give   integer;
  v_items  integer;
  v_paths  text[];
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can clear Employee Apparel test data.';
  end if;
  delete from apparel.program_coding_reports where is_test;   -- their lines go with them
  delete from apparel.program_give_outs where is_test;
  get diagnostics v_give = row_count;
  delete from apparel.program_items where is_test;    -- their stock moves and cost records go with them
  get diagnostics v_items = row_count;
  with gone as (delete from apparel.program_documents where is_test returning file_path)
  select coalesce(array_agg(file_path), '{}') into v_paths from gone;
  return jsonb_build_object('give_outs', v_give, 'items', v_items, 'documents', coalesce(array_length(v_paths, 1), 0), 'file_paths', to_jsonb(v_paths));
end;
$$;

revoke all on function apparel.program_clear_test() from public, anon;
grant execute on function apparel.program_clear_test() to authenticated;

commit;

notify pgrst, 'reload schema';

-- Shown under Results: both new tables exist (true, true), with no reports the first time.
select to_regclass('apparel.program_coding_reports') is not null      as reports_table,
       to_regclass('apparel.program_coding_report_lines') is not null as report_lines_table,
       (select count(*) from apparel.program_coding_reports)          as reports;
