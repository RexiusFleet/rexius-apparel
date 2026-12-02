-- ============================================================
-- A check out can only be charged to an active department of
-- the right kind.
--
-- Until now only the page kept to this: the database accepted any
-- department on a check out, inactive ones and Test Department
-- included. Now, for every check out recorded or edited by a
-- signed-in person (checkout users and admins alike), the
-- database refuses:
--
--   * an inactive department,
--   * a test department for a real item, and
--   * a real department for a test item,
--
-- with a message saying which. A check out of several items is
-- one save, so if any line is refused, nothing is recorded.
--
-- Editing a check out later (who it's for, or its notes) still
-- works when its department has since been made inactive: the
-- department is only checked when it changes.
--
-- Rows added or changed in the SQL Editor (no login) are not
-- checked, so one-off corrections work as before. Check outs
-- already recorded are left as they are.
--
-- Nothing to deploy and nothing to push. Safe to re-run.
-- ============================================================

begin;

create or replace function apparel.tx_checkout_department()
returns trigger language plpgsql security definer
set search_path = apparel, pg_temp
as $$
declare
  v_dept  record;
  v_test  boolean;
  v_label text;
begin
  if new.type <> 'checkout' or new.department_id is null or auth.uid() is null then
    return new;   -- only check outs, and only from a login; a missing department is refused by checkout_needs_dept
  end if;
  if tg_op = 'UPDATE' and new.department_id is not distinct from old.department_id then
    return new;   -- department unchanged
  end if;
  if not apparel.is_member() then
    return new;   -- row-level security refuses it anyway
  end if;

  select name, code, active, is_test into v_dept from apparel.departments where id = new.department_id;
  if not found then
    return new;   -- the foreign key refuses a department that doesn't exist
  end if;
  v_label := case when nullif(trim(v_dept.code), '') is null then v_dept.name
                  else trim(v_dept.code) || ' (' || v_dept.name || ')' end;
  select is_test into v_test from apparel.items where id = new.item_id;

  if not v_dept.active then
    raise exception 'Department % is inactive, so nothing can be charged to it. Choose another department.', v_label
      using errcode = '23514';
  end if;
  if v_dept.is_test and not coalesce(v_test, false) then
    raise exception '% is a test department, so only test items can be charged to it. Choose a real department.', v_label
      using errcode = '23514';
  end if;
  if coalesce(v_test, false) and not v_dept.is_test then
    raise exception 'Test items can only be charged to a test department, not %.', v_label
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function apparel.tx_checkout_department() from public, anon, authenticated;

drop trigger if exists tx_checkout_department on apparel.transactions;
create trigger tx_checkout_department
  before insert or update of department_id on apparel.transactions
  for each row execute function apparel.tx_checkout_department();

commit;

-- Check (optional, run separately). Should give one row: 1.
-- select count(*) from pg_trigger where tgname = 'tx_checkout_department';
--
-- Check outs already on the wrong kind of department (optional).
-- Any listed can be moved with Edit in Recent activity or Reports.
-- select t.created_at, i.name, i.size, d.code, d.name as department, i.is_test as test_item, d.is_test as test_department
--   from apparel.transactions t
--   join apparel.items i on i.id = t.item_id
--   join apparel.departments d on d.id = t.department_id
--  where t.type = 'checkout' and i.is_test <> d.is_test
--  order by t.created_at desc;
