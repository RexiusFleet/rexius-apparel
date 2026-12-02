-- ============================================================
-- The database refuses to receive the same packing slip twice.
--
-- Until now only the page warned, so a stale screen or a second
-- tab could still count a box twice. apparel.receive_packing_slip
-- now refuses:
--   1. A document that has already been used: received as a
--      packing slip, applied as an invoice, or with stock already
--      received against it on Receive one item. Always refused.
--   2. A packing slip whose vendor and order number match one
--      already received (same side of test mode). Refused unless
--      the page sends allow_repeat_order: true in p_header, which
--      it does only after the person answers "Receive it again?",
--      because one order can really ship in two boxes, each with
--      its own slip carrying the same order number.
-- Vendor names are compared with apparel.norm_vendor(), the same
-- rules as normVendor in index.html and
-- supabase/functions/invoice-extract/spread.ts, so "Acme, Inc."
-- and "Acme" are one vendor.
--
-- The function keeps its name and arguments, so the page needs no
-- new call. The old page sends no allow_repeat_order, so until the
-- new page is pushed a real second box for the same order is
-- refused even after "Receive it again?"; Receive one item still
-- works for it.
--
-- Safe to re-run: functions are replaced.
-- ============================================================

begin;

-- Same rules as normVendor() in index.html and spread.ts: lower case,
-- "&" as "and", punctuation as spaces, single spaces, and company
-- endings (Inc, LLC, Co, ...) taken off the end.
create or replace function apparel.norm_vendor(p text)
returns text
language plpgsql
immutable
set search_path = apparel, pg_temp
as $$
declare
  t    text;
  prev text := null;
begin
  t := btrim(regexp_replace(lower(coalesce(p, '')), '\s+', ' ', 'g'));
  t := replace(t, '&', ' and ');
  t := regexp_replace(t, '[^a-z0-9 ]+', ' ', 'g');
  t := btrim(regexp_replace(t, '\s+', ' ', 'g'));
  while prev is distinct from t loop
    prev := t;
    t := btrim(regexp_replace(t, ' (inc|incorporated|llc|ltd|limited|co|corp|corporation|company)$', ''));
  end loop;
  return t;
end;
$$;

-- ------------------------------------------------------------
-- Receive a packing slip
--   p_header: { vendor, order_no, date, allow_repeat_order }
--             date is YYYY-MM-DD or ""
--   p_lines:  [{ item_id, qty, notes }]
-- Adds one receive transaction per line, with no cost, linked to
-- the document, and marks the document as a processed packing slip.
-- Returns the number of lines received.
-- ------------------------------------------------------------
create or replace function apparel.receive_packing_slip(p_document_id uuid, p_header jsonb, p_lines jsonb)
returns integer
language plpgsql
security invoker
set search_path = apparel, pg_temp
as $$
declare
  v_doc    apparel.invoices%rowtype;
  v_vendor text;
  v_order  text;
  v_dup    apparel.invoices%rowtype;
  v_count  integer;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can receive stock.' using errcode = '42501';
  end if;
  select * into v_doc from apparel.invoices where id = p_document_id for update;
  if not found then
    raise exception 'That document doesn''t exist.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'There is nothing to receive.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) l
    where nullif(l->>'item_id', '') is null
       or coalesce(l->>'qty', '') !~ '^[0-9]+$'
       or (l->>'qty')::integer < 1
  ) then
    raise exception 'Every line needs an item and a whole quantity of 1 or more.';
  end if;

  -- 1. This document was already used.
  if v_doc.processed_at is not null then
    raise exception '%', case when v_doc.doc_type = 'packing_slip'
        then format('This packing slip was already received on %s. It can''t be received again.', to_char(v_doc.processed_at at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'))
        else format('This document was already used as %s on %s, so it can''t be received as a packing slip.',
                    case v_doc.doc_type when 'invoice' then 'an invoice' else 'a document' end,
                    to_char(v_doc.processed_at at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'))
      end
      using hint = 'already_used';
  end if;
  if exists (select 1 from apparel.transactions where invoice_id = p_document_id and type = 'receive') then
    raise exception 'Stock has already been received against this document. It can''t be received again.'
      using hint = 'already_used';
  end if;

  -- 2. The same vendor order was already received from another slip.
  v_vendor := coalesce(nullif(trim(p_header->>'vendor'), ''), v_doc.vendor);
  v_order  := nullif(trim(p_header->>'order_no'), '');
  if v_order is not null then
    -- One at a time per vendor order, so two screens can't both get past this check.
    perform pg_advisory_xact_lock(hashtext('apparel.receive_packing_slip ' || apparel.norm_vendor(v_vendor) || ' ' || lower(v_order)));
    select * into v_dup from apparel.invoices i
     where i.id <> p_document_id
       and i.doc_type = 'packing_slip'
       and i.processed_at is not null
       and i.is_test = v_doc.is_test
       and lower(trim(i.order_no)) = lower(v_order)
       and apparel.norm_vendor(i.vendor) = apparel.norm_vendor(v_vendor)
     order by i.processed_at desc
     limit 1;
    if found and coalesce((p_header->>'allow_repeat_order')::boolean, false) is not true then
      raise exception '%', format('Order %s from %s was already received on %s. The stock would be counted twice.',
          v_order, v_dup.vendor, to_char(v_dup.processed_at at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'))
        using hint = 'repeat_order';
    end if;
  end if;

  insert into apparel.transactions (type, item_id, qty_change, unit_cost, performed_by, invoice_id, notes)
  select 'receive', (l->>'item_id')::uuid, (l->>'qty')::integer, null, auth.uid(), p_document_id,
         left(nullif(trim(l->>'notes'), ''), 200)
  from jsonb_array_elements(p_lines) l;
  get diagnostics v_count = row_count;

  update apparel.invoices set
    doc_type     = 'packing_slip',
    vendor       = v_vendor,
    order_no     = v_order,
    invoice_date = nullif(trim(p_header->>'date'), '')::date,
    processed_at = now(),
    processed_by = auth.uid()
  where id = p_document_id;

  return v_count;
end;
$$;

revoke all on function apparel.norm_vendor(text) from public, anon;
grant execute on function apparel.norm_vendor(text) to authenticated, service_role;
revoke all on function apparel.receive_packing_slip(uuid, jsonb, jsonb) from public, anon;
grant execute on function apparel.receive_packing_slip(uuid, jsonb, jsonb) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';

-- Check (run separately after commit):
-- select apparel.norm_vendor('Sample Screen Printing, Inc.');   -> sample screen printing
