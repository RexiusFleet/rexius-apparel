-- ============================================================
-- Deleting a document undoes what it did.
--
-- Until now, deleting a packing slip or invoice under Admin,
-- Documents only removed the paperwork: the stock it received and
-- the costs it set stayed. apparel.delete_document() now, in one
-- database transaction:
--   * takes back every receive recorded against the document
--     (from reading a packing slip, or from Receive one item with
--     the document attached), so on hand goes back down. Stock is
--     never blocked from going below zero (as with undoing one
--     receive), so the preview says when that would happen;
--   * puts back the cost each item had before the invoice, unless
--     the cost has changed since (another invoice, Receive one item
--     with a cost, or a hand edit), in which case it stays;
--   * deletes the invoice's cost history, and the document itself.
--     Its set-up fees leave the chargeback report with it, and its
--     coding report is deleted, freeing those check outs for the
--     next invoice's report (both as before).
-- Vendor line matches learned from it are kept.
--
-- With p_preview true it changes nothing and returns what would
-- happen, which the page shows before asking to delete. Runs as
-- the caller (security invoker), so the admin-only row-level
-- security still applies. The page removes the file from Storage
-- afterwards, as before.
--
-- Returns: { deleted, doc_type,
--   stock: [{ item_id, qty, on_hand, on_hand_after }],
--   costs_restored: [{ item_id, cost_now, cost_back }],
--   costs_kept: [{ item_id, cost_now }],
--   setup_fees, report_checkouts (null when it has no coding report) }
--
-- Safe to re-run: the function is replaced. But since
-- 20261202210000_split_checkouts_across_coding_reports.sql, which
-- replaced it again, re-running this one makes the delete preview
-- miss the coding report's check outs; run that file again after.
-- ============================================================

begin;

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

  select (select count(*) from apparel.transactions t where t.report_id = cr.id)::integer into v_report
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
-- select to_regprocedure('apparel.delete_document(uuid,boolean)');   -> apparel.delete_document(uuid,boolean)
