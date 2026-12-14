-- ============================================================
-- Employee Apparel Program, stage 2: packing slips and invoices.
--
-- When a program's stock arrives, its packing slip is read into
-- Add items and its invoice sets each item's cost. The paperwork is
-- kept in its own table, apart from apparel.invoices, so that the
-- high-vis Documents list, coding reports and the department 10
-- set-up fee charge never see it.
--
--   * apparel.program_documents: one row per packing slip or invoice
--     read on the Employee Apparel tab. The file itself is in the
--     private apparel-invoices bucket, under program/.
--   * apparel.program_cost_updates: every cost an invoice set, with
--     the cost before it, so a deleted invoice can put it back.
--   * apparel.program_moves gains document_id (the slip a receive
--     came from).
--   * apparel.program_receive_slip(): adds the pieces of a slip that
--     go into stock, making new items, and marks the slip received.
--     One packing slip covers employees' own orders and the extras
--     together, so the page sends how many of each line go into
--     stock, which can be none.
--   * apparel.program_apply_invoice(): sets items' unit_cost (what a
--     department is charged). It never touches employee_price. A cost
--     set by another invoice with a later date is left alone.
--   * apparel.program_delete_document(): deletes a document, taking
--     back the stock it added (never below zero) and putting back the
--     costs it set unless they were changed since.
--   * apparel.program_clear_test() also deletes test paperwork.
--
-- Run before deploying program-extract and pushing the page.
-- Safe to re-run.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------
create table if not exists apparel.program_documents (
  id            uuid primary key default gen_random_uuid(),
  doc_type      text not null check (doc_type in ('packing_slip', 'invoice')),
  vendor        text,
  invoice_no    text,
  order_no      text,
  doc_date      date,
  total         numeric(12,2) check (total is null or total >= 0),
  setup_fees    numeric(12,2) check (setup_fees is null or setup_fees >= 0),   -- never part of item cost
  other_charges numeric(12,2),                                                 -- freight, tax and the like
  notes         text,
  file_path     text not null unique,     -- object key inside the apparel-invoices bucket
  file_name     text,
  content_type  text,
  size_bytes    bigint,
  is_test       boolean not null default false,
  uploaded_by   uuid default auth.uid() references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  processed_at  timestamptz,              -- when it was received (slip) or applied (invoice); null until then
  processed_by  uuid references auth.users(id) on delete set null,
  request_id    uuid                      -- the save that processed it, so the same save sent twice is one save
);
create index if not exists program_documents_test_idx on apparel.program_documents (is_test, created_at desc);

create table if not exists apparel.program_cost_updates (
  id           bigint generated always as identity primary key,
  item_id      uuid not null references apparel.program_items(id) on delete cascade,
  document_id  uuid not null references apparel.program_documents(id) on delete cascade,
  old_cost     numeric(10,2),
  new_cost     numeric(10,2) not null check (new_cost >= 0),
  qty          integer,
  created_at   timestamptz not null default now(),
  created_by   uuid references auth.users(id) on delete set null
);
create index if not exists program_cost_updates_item_idx on apparel.program_cost_updates (item_id);
create index if not exists program_cost_updates_document_idx on apparel.program_cost_updates (document_id);

alter table apparel.program_moves add column if not exists document_id uuid references apparel.program_documents(id) on delete cascade;
create index if not exists program_moves_document_idx on apparel.program_moves (document_id);

-- ------------------------------------------------------------
-- 2. Who can do what: admins only. The page uploads a file and adds
--    its row; everything after that goes through the functions.
-- ------------------------------------------------------------
alter table apparel.program_documents    enable row level security;
alter table apparel.program_cost_updates enable row level security;

drop policy if exists "admins_select" on apparel.program_documents;
drop policy if exists "admins_insert" on apparel.program_documents;
drop policy if exists "admins_select" on apparel.program_cost_updates;
create policy "admins_select" on apparel.program_documents    for select to authenticated using (apparel.is_admin());
create policy "admins_insert" on apparel.program_documents    for insert to authenticated
  with check (apparel.is_admin() and uploaded_by = auth.uid() and processed_at is null);
create policy "admins_select" on apparel.program_cost_updates for select to authenticated using (apparel.is_admin());

revoke all on apparel.program_documents, apparel.program_cost_updates from public, anon, authenticated;
grant select on apparel.program_documents, apparel.program_cost_updates to authenticated;
grant insert (id, doc_type, vendor, file_path, file_name, content_type, size_bytes, is_test) on apparel.program_documents to authenticated;
grant all on apparel.program_documents, apparel.program_cost_updates to service_role;

-- ------------------------------------------------------------
-- 3. The item a line is for: found by its id, or by style number,
--    colour and size, or made. Only the functions below call it.
-- ------------------------------------------------------------
create or replace function apparel.program_item_for_line(p_line jsonb, p_n integer, p_test boolean, out item_id uuid, out created boolean)
language plpgsql
set search_path = apparel, pg_temp
as $$
declare
  v_item   apparel.program_items;
  v_style  text;
  v_color  text;
  v_size   text;
begin
  created := false;
  if nullif(p_line->>'item_id', '') is not null then
    select * into v_item from apparel.program_items where id = (p_line->>'item_id')::uuid and is_test = p_test;
    if not found then
      raise exception 'The item on line % no longer exists.', p_n;
    end if;
  else
    v_style := upper(trim(coalesce(p_line->>'style_no', '')));
    v_color := nullif(trim(coalesce(p_line->>'color', '')), '');
    v_size  := nullif(trim(coalesce(p_line->>'size', '')), '');
    if v_style = '' then
      raise exception 'Line % needs a style number.', p_n;
    end if;
    select * into v_item from apparel.program_items
    where is_test = p_test and upper(trim(style_no)) = v_style
      and lower(trim(coalesce(color, ''))) = lower(coalesce(v_color, ''))
      and lower(trim(coalesce(size, ''))) = lower(coalesce(v_size, ''));
    if not found then
      if trim(coalesce(p_line->>'name', '')) = '' then
        raise exception 'Line % (style %) needs a product name.', p_n, v_style;
      end if;
      insert into apparel.program_items (style_no, name, color, size, program_year, is_test, created_by)
      values (v_style, trim(p_line->>'name'), v_color, v_size, nullif(p_line->>'program_year', '')::integer, p_test, auth.uid())
      returning * into v_item;
      created := true;
    end if;
  end if;
  item_id := v_item.id;
end;
$$;

revoke all on function apparel.program_item_for_line(jsonb, integer, boolean) from public, anon, authenticated;

-- ------------------------------------------------------------
-- 4. Receive a packing slip
--
--    p_header: {"vendor", "order_no", "date", "allow_repeat_order"}
--    p_lines:  one per item, each {"item_id" | "style_no", "name",
--              "color", "size"} with "qty" (how many go into stock,
--              0 for none) and optionally "shipped" (how many the
--              slip listed).
--
--    A document already used is refused, and so is another slip with
--    the same vendor and order number unless allow_repeat_order is
--    sent (a real second box of one order).
-- ------------------------------------------------------------
create or replace function apparel.program_receive_slip(p_request_id uuid, p_document_id uuid, p_header jsonb, p_lines jsonb, p_test boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_test     boolean := coalesce(p_test, false);
  v_doc      apparel.program_documents;
  v_vendor   text := nullif(trim(coalesce(p_header->>'vendor', '')), '');
  v_order    text := nullif(trim(coalesce(p_header->>'order_no', '')), '');
  v_date     date := nullif(p_header->>'date', '')::date;
  v_line     jsonb;
  v_n        integer := 0;
  v_text     text;
  v_id       uuid;
  v_made     boolean;
  v_ids      uuid[] := '{}';
  v_qtys     integer[] := '{}';
  v_shipped  integer[] := '{}';
  v_created  integer := 0;
  v_pieces   integer := 0;
  r          record;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can receive Employee Apparel stock.';
  end if;
  if p_request_id is null then
    raise exception 'This save is missing its request id. Reload the page and try again.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'There is nothing to save.';
  end if;

  -- One count or receive is saved at a time, so two saves can't both make the same item.
  perform pg_advisory_xact_lock(hashtextextended('apparel.program_count', 0));
  select * into v_doc from apparel.program_documents where id = p_document_id and is_test = v_test for update;
  if not found then
    raise exception 'That document no longer exists.';
  end if;
  if v_doc.processed_at is not null then
    -- The same save sent twice (a second tap, or a retry after a lost connection) is one save.
    if v_doc.request_id = p_request_id then
      return jsonb_build_object('already_saved', true, 'items_created', 0,
        'pieces', (select coalesce(sum(qty_change), 0)::integer from apparel.program_moves where document_id = v_doc.id));
    end if;
    raise exception 'This document has already been used, so it can''t be received again.' using hint = 'already_used';
  end if;
  if v_order is not null and not coalesce((p_header->>'allow_repeat_order')::boolean, false) and exists (
    select 1 from apparel.program_documents d
    where d.id <> v_doc.id and d.is_test = v_test and d.doc_type = 'packing_slip' and d.processed_at is not null
      and apparel.norm_vendor(coalesce(d.vendor, '')) = apparel.norm_vendor(coalesce(v_vendor, ''))
      and lower(trim(d.order_no)) = lower(v_order)
  ) then
    raise exception 'A packing slip for order % from % has already been received.', v_order, coalesce(v_vendor, 'this vendor') using hint = 'repeat_order';
  end if;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_n := v_n + 1;
    v_text := coalesce(v_line->>'qty', '');
    if v_text !~ '^\d{1,6}$' then
      raise exception 'Line % needs how many go into stock (0 for none).', v_n;
    end if;
    select f.item_id, f.created into v_id, v_made from apparel.program_item_for_line(v_line, v_n, v_test) f;
    if v_made then v_created := v_created + 1; end if;
    v_ids := v_ids || v_id;
    v_qtys := v_qtys || v_text::integer;
    v_shipped := v_shipped || coalesce(nullif(v_line->>'shipped', '')::integer, v_text::integer);
  end loop;

  -- Each item in turn, always in the same order, so two saves can never wait on each other.
  for r in select t.id, sum(t.qty)::integer as qty, sum(t.shipped)::integer as shipped
           from unnest(v_ids, v_qtys, v_shipped) as t(id, qty, shipped) group by t.id order by t.id loop
    perform pg_advisory_xact_lock(hashtextextended('apparel.program:' || r.id::text, 0));
    if r.qty > 0 then
      insert into apparel.program_moves (item_id, qty_change, kind, request_id, document_id, notes, created_by)
      values (r.id, r.qty, 'receive', p_request_id, v_doc.id,
              case when r.shipped <> r.qty then format('Packing slip listed %s', r.shipped) end, auth.uid());
      v_pieces := v_pieces + r.qty;
      update apparel.program_items set last_counted_at = now(), last_counted_by = auth.uid(), active = true where id = r.id;
    end if;
  end loop;

  update apparel.program_documents
  set doc_type = 'packing_slip', vendor = v_vendor, order_no = v_order, doc_date = v_date,
      processed_at = now(), processed_by = auth.uid(), request_id = p_request_id
  where id = v_doc.id;

  return jsonb_build_object('already_saved', false, 'items_created', v_created, 'pieces', v_pieces);
end;
$$;

revoke all on function apparel.program_receive_slip(uuid, uuid, jsonb, jsonb, boolean) from public, anon;
grant execute on function apparel.program_receive_slip(uuid, uuid, jsonb, jsonb, boolean) to authenticated;

-- ------------------------------------------------------------
-- 5. Apply an invoice: it sets cost and adds no stock
--
--    p_header: {"vendor", "invoice_no", "date", "total",
--              "setup_fees", "other_charges"}
--    p_lines:  one per item, each {"item_id" | "style_no", "name",
--              "color", "size"} with "new_cost" (garment price plus
--              its share of logo charges) and optionally "qty".
--
--    An item not counted yet is made, with no stock, so its cost is
--    ready when its packing slip is read. A second invoice with the
--    same vendor and invoice number is refused.
-- ------------------------------------------------------------
create or replace function apparel.program_apply_invoice(p_request_id uuid, p_document_id uuid, p_header jsonb, p_lines jsonb, p_test boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_test     boolean := coalesce(p_test, false);
  v_doc      apparel.program_documents;
  v_vendor   text := nullif(trim(coalesce(p_header->>'vendor', '')), '');
  v_no       text := nullif(trim(coalesce(p_header->>'invoice_no', '')), '');
  v_date     date := nullif(p_header->>'date', '')::date;
  v_line     jsonb;
  v_n        integer := 0;
  v_id       uuid;
  v_made     boolean;
  v_cost     numeric;
  v_old      numeric;
  v_newer    date;
  v_ids      uuid[] := '{}';
  v_costs    numeric[] := '{}';
  v_qtys     integer[] := '{}';
  v_created  integer := 0;
  v_set      integer := 0;
  v_kept     jsonb := '[]'::jsonb;
  r          record;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can apply an Employee Apparel invoice.';
  end if;
  if p_request_id is null then
    raise exception 'This save is missing its request id. Reload the page and try again.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'There is nothing to save.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('apparel.program_count', 0));
  select * into v_doc from apparel.program_documents where id = p_document_id and is_test = v_test for update;
  if not found then
    raise exception 'That document no longer exists.';
  end if;
  if v_doc.processed_at is not null then
    if v_doc.request_id = p_request_id then
      return jsonb_build_object('already_saved', true, 'items_created', 0, 'kept', '[]'::jsonb,
        'costs_set', (select count(*)::integer from apparel.program_cost_updates where document_id = v_doc.id));
    end if;
    raise exception 'This document has already been used, so it can''t be applied again.' using hint = 'already_used';
  end if;
  if v_no is not null and exists (
    select 1 from apparel.program_documents d
    where d.id <> v_doc.id and d.is_test = v_test and d.doc_type = 'invoice' and d.processed_at is not null
      and apparel.norm_vendor(coalesce(d.vendor, '')) = apparel.norm_vendor(coalesce(v_vendor, ''))
      and apparel.invoice_no_key(d.invoice_no) = apparel.invoice_no_key(v_no) and apparel.invoice_no_key(v_no) <> ''
  ) then
    raise exception 'Invoice % from % is already saved. If this is a corrected copy, delete the earlier one under Paperwork first.', v_no, coalesce(v_vendor, 'this vendor')
      using hint = 'repeat_invoice';
  end if;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_n := v_n + 1;
    if coalesce(v_line->>'new_cost', '') !~ '^\d+(\.\d+)?$' then
      raise exception 'Line % needs a cost of 0 or more.', v_n;
    end if;
    select f.item_id, f.created into v_id, v_made from apparel.program_item_for_line(v_line, v_n, v_test) f;
    if v_made then v_created := v_created + 1; end if;
    if v_id = any (v_ids) then
      raise exception 'Line % is for an item already on another line. Put each item on one line.', v_n;
    end if;
    v_ids := v_ids || v_id;
    v_costs := v_costs || round((v_line->>'new_cost')::numeric, 2);
    v_qtys := v_qtys || coalesce(nullif(v_line->>'qty', '')::numeric::integer, 0);
  end loop;

  for r in select t.id, t.cost, t.qty from unnest(v_ids, v_costs, v_qtys) as t(id, cost, qty) order by t.id loop
    perform pg_advisory_xact_lock(hashtextextended('apparel.program:' || r.id::text, 0));
    select unit_cost into v_old from apparel.program_items where id = r.id;
    -- An invoice read late never overwrites a cost set by another invoice with a later date.
    -- An invoice without a date counts as the day it was applied; no date sent here always sets the cost.
    select max(coalesce(d.doc_date, u.created_at::date)) into v_newer
    from apparel.program_cost_updates u join apparel.program_documents d on d.id = u.document_id
    where u.item_id = r.id;
    if v_date is not null and v_newer is not null and v_newer > v_date then
      v_kept := v_kept || jsonb_build_object('item_id', r.id, 'cost', v_old, 'newer_date', v_newer);
      continue;
    end if;
    update apparel.program_items set unit_cost = r.cost where id = r.id;
    insert into apparel.program_cost_updates (item_id, document_id, old_cost, new_cost, qty, created_by)
    values (r.id, v_doc.id, v_old, r.cost, nullif(r.qty, 0), auth.uid());
    v_set := v_set + 1;
  end loop;

  update apparel.program_documents
  set doc_type = 'invoice', vendor = v_vendor, invoice_no = v_no, doc_date = v_date,
      total = nullif(p_header->>'total', '')::numeric, setup_fees = nullif(p_header->>'setup_fees', '')::numeric,
      other_charges = nullif(p_header->>'other_charges', '')::numeric,
      processed_at = now(), processed_by = auth.uid(), request_id = p_request_id
  where id = v_doc.id;

  return jsonb_build_object('already_saved', false, 'items_created', v_created, 'costs_set', v_set, 'kept', v_kept);
end;
$$;

revoke all on function apparel.program_apply_invoice(uuid, uuid, jsonb, jsonb, boolean) from public, anon;
grant execute on function apparel.program_apply_invoice(uuid, uuid, jsonb, jsonb, boolean) to authenticated;

-- ------------------------------------------------------------
-- 6. Delete a document and undo what it did
--
--    Takes back the stock a packing slip added, unless that would
--    take an item below zero (some has gone out since). Puts back
--    each cost an invoice set, unless the cost was changed since.
--    With p_preview it changes nothing and reports what it would do.
--    Returns the file's path, for the page to remove the file.
-- ------------------------------------------------------------
create or replace function apparel.program_delete_document(p_document_id uuid, p_preview boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_doc     apparel.program_documents;
  v_pieces  integer := 0;
  v_short   jsonb := '[]'::jsonb;
  v_back    integer := 0;
  v_stay    integer := 0;
  v_have    integer;
  r         record;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can delete Employee Apparel paperwork.';
  end if;
  select * into v_doc from apparel.program_documents where id = p_document_id for update;
  if not found then
    raise exception 'That document no longer exists. It may already have been deleted.';
  end if;

  for r in select m.item_id, sum(m.qty_change)::integer as qty from apparel.program_moves m where m.document_id = v_doc.id group by m.item_id order by m.item_id loop
    perform pg_advisory_xact_lock(hashtextextended('apparel.program:' || r.item_id::text, 0));
    select coalesce(sum(qty_change), 0)::integer into v_have from apparel.program_moves where item_id = r.item_id;
    v_pieces := v_pieces + r.qty;
    if v_have - r.qty < 0 then
      v_short := v_short || jsonb_build_object('item_id', r.item_id, 'on_hand', v_have, 'qty', r.qty);
    end if;
  end loop;

  -- A cost goes back only when this document was the last to set it and nobody has changed it since.
  for r in select u.id, u.item_id, u.old_cost, u.new_cost, i.unit_cost,
                  not exists (select 1 from apparel.program_cost_updates x where x.item_id = u.item_id and x.id > u.id) as latest
           from apparel.program_cost_updates u join apparel.program_items i on i.id = u.item_id
           where u.document_id = v_doc.id order by u.id loop
    if r.latest and r.unit_cost is not distinct from r.new_cost then
      v_back := v_back + 1;
      if not p_preview and jsonb_array_length(v_short) = 0 then
        update apparel.program_items set unit_cost = r.old_cost where id = r.item_id;
      end if;
    else
      v_stay := v_stay + 1;
    end if;
  end loop;

  if not p_preview then
    if jsonb_array_length(v_short) > 0 then
      raise exception 'This packing slip can''t be deleted: some of what it added has already gone out. Fix the counts with Adjust instead.' using hint = 'short';
    end if;
    delete from apparel.program_documents where id = v_doc.id;   -- its stock moves and cost records go with it
  end if;

  return jsonb_build_object('file_path', v_doc.file_path, 'doc_type', v_doc.doc_type, 'processed', v_doc.processed_at is not null,
    'pieces', v_pieces, 'short', v_short, 'costs_put_back', v_back, 'costs_left', v_stay);
end;
$$;

revoke all on function apparel.program_delete_document(uuid, boolean) from public, anon;
grant execute on function apparel.program_delete_document(uuid, boolean) to authenticated;

-- ------------------------------------------------------------
-- 7. Clear the test side: test paperwork goes too. file_paths is
--    for the page to remove the files.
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

-- Shown under Results: both new tables exist (true, true), with nothing in them the first time.
select to_regclass('apparel.program_documents') is not null    as documents_table,
       to_regclass('apparel.program_cost_updates') is not null as cost_updates_table,
       (select count(*) from apparel.program_documents)        as documents;
