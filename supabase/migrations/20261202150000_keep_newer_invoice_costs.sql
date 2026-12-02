-- ============================================================
-- An older invoice no longer overwrites a cost a newer one set.
--
-- Invoices can be read in any order, so an October invoice read
-- after a November one used to put October's price back on the
-- item. apparel.apply_invoice_costs now leaves an item's cost
-- alone when another invoice with a later date has already set it,
-- and doesn't log that line in cost_updates. Everything else about
-- the invoice is saved as before: its number, date, total and
-- set-up fees, so its coding report and set-up fees still work.
--
-- Dates compared: the invoice date, or for an invoice without one,
-- the day it was applied. An invoice with no date of its own is
-- treated as the newest and always sets cost (as before). Same day
-- means the one applied last wins. Costs changed by hand (Admin,
-- Items, or Receive one item) aren't invoices, so they never stop
-- an invoice; nor does an invoice that has since been deleted.
--
-- The function keeps its name, arguments and return: the number
-- of item costs actually changed. The page works out how many
-- were kept from that.
--
-- Safe to re-run: the function is replaced.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- Apply an invoice's costs
--   p_header: { vendor, invoice_no, date, total, setup_fees }
--   p_lines:  [{ item_id, qty, invoice_price, decoration, new_cost, description }]
-- Sets each item's unit_cost to new_cost, unless a newer invoice
-- already set it, records each change in cost_updates, and marks
-- the document as a processed invoice with its set-up fees. An item
-- may appear only once (the page combines repeated items first). No
-- lines is allowed, for an invoice that only carries set-up fees.
-- Returns the number of item costs changed.
-- ------------------------------------------------------------
create or replace function apparel.apply_invoice_costs(p_document_id uuid, p_header jsonb, p_lines jsonb)
returns integer
language plpgsql
security invoker
set search_path = apparel, pg_temp
as $$
declare
  v_line  jsonb;
  v_item  uuid;
  v_old   numeric(10,2);
  v_date  date;
  v_newer date;
  v_count integer := 0;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can update costs.' using errcode = '42501';
  end if;
  perform 1 from apparel.invoices where id = p_document_id for update;
  if not found then
    raise exception 'That document doesn''t exist.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'Lines must be a list.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) l
    where nullif(l->>'item_id', '') is null
       or coalesce(l->>'new_cost', '') !~ '^[0-9]+(\.[0-9]+)?$'
  ) then
    raise exception 'Every line needs an item and a cost of 0 or more.';
  end if;
  if (select count(*) from jsonb_array_elements(p_lines)) <> (select count(distinct l->>'item_id') from jsonb_array_elements(p_lines) l) then
    raise exception 'An item appears on more than one line. Combine them first.';
  end if;
  if coalesce(nullif(trim(p_header->>'setup_fees'), ''), '0') !~ '^[0-9]+(\.[0-9]+)?$' then
    raise exception 'Set-up fees must be 0 or more.';
  end if;
  v_date := nullif(trim(p_header->>'date'), '')::date;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_item := (v_line->>'item_id')::uuid;
    -- Locked first, so two invoices for the same item take turns and the second sees the first.
    select unit_cost into v_old from apparel.items where id = v_item for update;
    if not found then
      raise exception 'One of the items no longer exists. Reload the page and try again.';
    end if;
    if v_date is not null then
      select max(coalesce(i.invoice_date, (i.processed_at at time zone 'America/Los_Angeles')::date)) into v_newer
        from apparel.cost_updates cu
        join apparel.invoices i on i.id = cu.invoice_id
       where cu.item_id = v_item
         and cu.invoice_id <> p_document_id;
      if v_newer > v_date then
        continue;   -- a newer invoice's cost stays
      end if;
    end if;
    update apparel.items set unit_cost = (v_line->>'new_cost')::numeric where id = v_item;
    insert into apparel.cost_updates (invoice_id, item_id, qty, invoice_price, decoration, old_cost, new_cost, description, created_by)
    values (
      p_document_id, v_item,
      nullif(v_line->>'qty', '')::numeric::integer,
      nullif(v_line->>'invoice_price', '')::numeric,
      nullif(v_line->>'decoration', '')::numeric,
      v_old,
      (v_line->>'new_cost')::numeric,
      left(nullif(trim(v_line->>'description'), ''), 200),
      auth.uid()
    );
    v_count := v_count + 1;
  end loop;

  update apparel.invoices set
    doc_type     = 'invoice',
    vendor       = coalesce(nullif(trim(p_header->>'vendor'), ''), vendor),
    invoice_no   = nullif(trim(p_header->>'invoice_no'), ''),
    invoice_date = v_date,
    total        = nullif(trim(p_header->>'total'), '')::numeric,
    setup_fees   = coalesce(nullif(trim(p_header->>'setup_fees'), '')::numeric, 0),
    processed_at = now(),
    processed_by = auth.uid()
  where id = p_document_id;

  return v_count;
end;
$$;

revoke all on function apparel.apply_invoice_costs(uuid, jsonb, jsonb) from public, anon;
grant execute on function apparel.apply_invoice_costs(uuid, jsonb, jsonb) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';

-- Check (run separately after commit):
-- select prosrc like '%newer invoice%' from pg_proc where proname = 'apply_invoice_costs';   -> true
