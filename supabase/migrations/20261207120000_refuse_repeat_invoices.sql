-- ============================================================
-- The database refuses the same invoice saved twice.
--
-- Until now nothing stopped one vendor invoice being saved as two
-- documents (read twice, or filed twice under Admin, Documents).
-- Both would carry its set-up fees, so department 10 was charged
-- twice, and each could get a coding report, so the invoice total
-- went to accounting twice.
--
-- Now no two invoices on the same side of test mode may have the
-- same vendor and invoice number. It is checked whenever an invoice
-- is saved: filed (Admin, Documents, or Receive one item with a new
-- document), applied after reading (apparel.apply_invoice_costs,
-- which is refused whole, so no cost changes either), or edited so
-- that it would match another (a new number or vendor, or a
-- document changed to an invoice). Always refused, never asked: a
-- corrected invoice from the vendor replaces the first one, so
-- delete the earlier one first (that puts back the costs it set).
--
-- Vendors are compared with apparel.norm_vendor ("Acme, Inc." is
-- "Acme"), and invoice numbers by their letters and digits only, in
-- any case ("#1001" and "1001" agree, as do "INV 1001" and
-- "inv-1001"; apparel.invoice_no_key, with a copy as invNoKey in
-- index.html).
-- Invoices with no number can't be compared and are never refused.
-- Packing slips and other documents aren't affected.
--
-- An invoice saved before this file whose vendor and number already
-- match another is left alone until its vendor, number, type or
-- test flag changes; the check query at the bottom lists any.
--
-- Order: run this, then push the page. Safe to re-run.
-- ============================================================

begin;

-- An invoice number's letters and digits, lower case.
create or replace function apparel.invoice_no_key(p text)
returns text
language sql
immutable
set search_path = apparel, pg_temp
as $$ select regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '', 'g') $$;

revoke all on function apparel.invoice_no_key(text) from public, anon;
grant execute on function apparel.invoice_no_key(text) to authenticated, service_role;

create or replace function apparel.invoice_no_repeat()
returns trigger
language plpgsql
set search_path = apparel, pg_temp
as $$
declare
  v_key    text := apparel.invoice_no_key(new.invoice_no);
  v_vendor text := apparel.norm_vendor(new.vendor);
  v_other  apparel.invoices%rowtype;
begin
  if new.doc_type <> 'invoice' or v_key = '' then
    return new;
  end if;
  -- Unchanged as far as this rule goes: leave it (and anything saved before this file) alone.
  if tg_op = 'UPDATE' and old.doc_type = 'invoice' and old.is_test = new.is_test
     and apparel.invoice_no_key(old.invoice_no) = v_key and apparel.norm_vendor(old.vendor) = v_vendor then
    return new;
  end if;
  -- One at a time per vendor and number, so two screens saving the same invoice at once can't both get in.
  perform pg_advisory_xact_lock(hashtext('apparel.invoice_no_repeat|' || v_vendor || '|' || v_key));
  select * into v_other
    from apparel.invoices i
   where i.id <> new.id and i.doc_type = 'invoice' and i.is_test = new.is_test
     and apparel.invoice_no_key(i.invoice_no) = v_key and apparel.norm_vendor(i.vendor) = v_vendor
   order by i.created_at
   limit 1;
  if found then
    raise exception 'Invoice #% from % is already saved (%). The same invoice can''t be saved twice. If this is a corrected invoice, delete the earlier one under Admin, Documents first (that puts back the costs it set), then save this one.',
      ltrim(btrim(v_other.invoice_no), '#'), v_other.vendor,
      case when v_other.processed_at is not null
           then 'applied ' || to_char(v_other.processed_at at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY')
           else 'filed ' || to_char(v_other.created_at at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY') end
      using errcode = '23505', hint = 'repeat_invoice';
  end if;
  return new;
end;
$$;

revoke all on function apparel.invoice_no_repeat() from public, anon;

drop trigger if exists invoice_no_repeat on apparel.invoices;
create trigger invoice_no_repeat
  before insert or update of vendor, invoice_no, doc_type, is_test on apparel.invoices
  for each row execute function apparel.invoice_no_repeat();

commit;

-- Check (run separately after commit): invoices saved before this file that already repeat another.
-- Any listed: open both under Admin, Documents and delete the one that shouldn't be there.
-- select v.is_test, v.vendor, v.invoice_no, v.created_at, v.processed_at, v.setup_fees, v.total
--   from apparel.invoices v
--  where v.doc_type = 'invoice' and apparel.invoice_no_key(v.invoice_no) <> ''
--    and exists (select 1 from apparel.invoices o
--                 where o.id <> v.id and o.doc_type = 'invoice' and o.is_test = v.is_test
--                   and apparel.invoice_no_key(o.invoice_no) = apparel.invoice_no_key(v.invoice_no)
--                   and apparel.norm_vendor(o.vendor) = apparel.norm_vendor(v.vendor))
--  order by v.vendor, v.invoice_no, v.created_at;
--   -> no rows
