-- ============================================================
-- An invoice with a saved coding report keeps its figures.
--
-- A coding report is saved with the invoice's total and set-up
-- fees as they were then. Until now the invoice could still be
-- changed afterwards (Admin, Documents, Edit, or applying the
-- invoice again), and the saved report quietly kept the old
-- figures, so it no longer matched the invoice. Changing the type
-- left an invoice report on a packing slip.
--
-- Now the database refuses to change an invoice's total, set-up
-- fees or type while it has a saved coding report. Delete the
-- report first, make the change, then make the report again; the
-- page offers to do all of that in one go. Vendor, invoice number,
-- date and notes can still change, since the report always shows
-- the invoice's current ones.
--
-- Applying an invoice again with the same total and set-up fees
-- still works (a blank set-up fee counts as 0).
--
-- Order: run this, then push the page. Safe to re-run.
-- ============================================================

begin;

create or replace function apparel.invoice_keep_coded_figures()
returns trigger
language plpgsql
set search_path = apparel, pg_temp
as $$
begin
  if (new.total is distinct from old.total
      or coalesce(new.setup_fees, 0) <> coalesce(old.setup_fees, 0)
      or new.doc_type is distinct from old.doc_type)
     and exists (select 1 from apparel.coding_reports where invoice_id = old.id) then
    raise exception 'This invoice has a saved coding report made with its current total and set-up fees. Delete the report first (Admin, Documents, Report), then change it and make the report again.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function apparel.invoice_keep_coded_figures() from public, anon;

drop trigger if exists invoice_keep_coded_figures on apparel.invoices;
create trigger invoice_keep_coded_figures
  before update on apparel.invoices
  for each row execute function apparel.invoice_keep_coded_figures();

commit;

-- Check (run separately after commit): invoices whose saved report already differs from them.
-- Any listed were changed before this file; delete each one's report and make it again.
-- select v.vendor, v.invoice_no, v.total, v.setup_fees, v.doc_type, r.invoice_total as report_total, r.setup_fees as report_setup
--   from apparel.invoices v join apparel.coding_reports r on r.invoice_id = v.id
--  where v.total is distinct from r.invoice_total
--     or least(coalesce(v.setup_fees, 0), v.total) is distinct from r.setup_fees
--     or v.doc_type <> 'invoice';
--   -> no rows
