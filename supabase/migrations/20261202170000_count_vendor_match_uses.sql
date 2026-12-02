-- ============================================================
-- The "Used" count on vendor line matches counts.
--
-- apparel.vendor_aliases.uses started at 1 and never went up: the
-- page saved matches with a plain upsert, which replaced the row,
-- and lines that were already a Known match weren't saved at all.
--
-- apparel.record_vendor_matches() is now how the page saves
-- matches after a packing slip or invoice is confirmed. It is
-- called with every line that used a remembered match or was
-- ticked Remember, once per line key per document, and:
--   * adds a new match with uses 1,
--   * adds 1 to a match used again for the same item,
--   * starts a match over at 1 when it now points at a different
--     item (someone corrected it on the review).
-- So "Used" is the number of confirmed documents that used the
-- match. Counts already saved stay at 1 and go up from here; the
-- past can't be counted reliably.
--
-- Runs as the caller (security invoker), so the admin-only
-- row-level security on vendor_aliases still applies.
--
-- Safe to re-run: the function is replaced.
-- ============================================================

begin;

-- p_rows: [{ vendor, vendor_key, alias_key, vendor_sku, description, color, size, design, item_id }]
-- vendor_key and alias_key come from the page's normVendor() and aliasKey(), the same rules the
-- invoice-extract function looks matches up with. Returns the number of matches saved.
create or replace function apparel.record_vendor_matches(p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = apparel, pg_temp
as $$
declare
  v_count integer;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can save vendor matches.' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Matches must be a list.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) r
    where nullif(trim(r->>'vendor_key'), '') is null
       or nullif(trim(r->>'alias_key'), '') is null
       or nullif(r->>'item_id', '') is null
  ) then
    raise exception 'Every match needs a vendor, a vendor line and an item.';
  end if;

  insert into apparel.vendor_aliases as a
    (vendor, vendor_key, alias_key, vendor_sku, description, color, size, design, item_id, uses, created_by, updated_at)
  select distinct on (r->>'vendor_key', r->>'alias_key')   -- the same line twice on one document counts once
         coalesce(nullif(trim(r->>'vendor'), ''), r->>'vendor_key'),
         r->>'vendor_key', r->>'alias_key',
         nullif(trim(r->>'vendor_sku'), ''), nullif(trim(r->>'description'), ''),
         nullif(trim(r->>'color'), ''), nullif(trim(r->>'size'), ''), nullif(trim(r->>'design'), ''),
         (r->>'item_id')::uuid, 1, auth.uid(), now()
    from jsonb_array_elements(p_rows) r
  on conflict (vendor_key, alias_key) do update set
    uses        = case when a.item_id = excluded.item_id then a.uses + 1 else 1 end,
    item_id     = excluded.item_id,
    vendor      = excluded.vendor,
    vendor_sku  = excluded.vendor_sku,
    description = excluded.description,
    color       = excluded.color,
    size        = excluded.size,
    design      = excluded.design,
    updated_at  = now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function apparel.record_vendor_matches(jsonb) from public, anon;
grant execute on function apparel.record_vendor_matches(jsonb) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';

-- Check (run separately after commit):
-- select to_regprocedure('apparel.record_vendor_matches(jsonb)');   -> apparel.record_vendor_matches(jsonb)
