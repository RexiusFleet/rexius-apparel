-- ============================================================
-- Sign-in from the Rexius app, by employee number.
--
-- The Rexius app opens Apparel with a one-time code. The page
-- hands the code to the apparel-rexius-signin Edge Function,
-- which asks the Rexius app's server who it belongs to and gets
-- back an employee number. That person gets in only if an admin
-- has added them here: an active row in apparel.app_users with
-- that employee number, whose login carries the same number.
-- Then they are signed in as their own login, so their role and
-- their history are their own. Nobody signs themselves up.
--
-- This file adds:
--   * app_users.employee_id: the Rexius employee number, digits
--     only, unique. Set only by the admin-users Edge Function.
--   * app_users.login_made_by_apparel: true when admin-users made
--     the login. Only those logins have their password changed
--     from Apparel. A login the Recruiter made (the project's
--     logins are shared) is never touched, except to note its
--     employee number on it.
--   * A guard so neither column can be changed from the page,
--     even by an admin: only the Edge Functions (service role)
--     and the SQL Editor can.
--   * apparel.auth_user_ids_by_employee(text): the logins that
--     carry an employee number (app_metadata.rexius_emp_id, which
--     only the service role can write). Service role only.
--   * apparel.admin_list_users() also returns each user's
--     employee number, the number on their login, and who made
--     the login.
--
-- Order: run this, then deploy admin-users and
-- apparel-rexius-signin, then push the page. Safe to re-run.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. The columns
-- ------------------------------------------------------------
alter table apparel.app_users add column if not exists employee_id text;
alter table apparel.app_users add column if not exists login_made_by_apparel boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'app_users_employee_id_digits') then
    alter table apparel.app_users
      add constraint app_users_employee_id_digits check (employee_id ~ '^[0-9]{1,12}$');
  end if;
end $$;

create unique index if not exists app_users_employee_id_key
  on apparel.app_users (employee_id) where employee_id is not null;

comment on column apparel.app_users.employee_id is
  'Rexius employee number (digits only). Sign-in from the Rexius app finds the person by it. Set only by the admin-users Edge Function.';
comment on column apparel.app_users.login_made_by_apparel is
  'True when the admin-users Edge Function made this login. Only then may Apparel change its password.';

-- ------------------------------------------------------------
-- 2. Only the server sets them
-- ------------------------------------------------------------
-- Runs as the caller (not security definer), so current_user is
-- the API role of whoever is writing.
create or replace function apparel.app_users_server_columns()
returns trigger
language plpgsql
set search_path = apparel, pg_temp
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.employee_id is not null or new.login_made_by_apparel then
        raise exception 'Employee numbers are set from Admin, Users only.';
      end if;
    elsif new.employee_id is distinct from old.employee_id
       or new.login_made_by_apparel is distinct from old.login_made_by_apparel then
      raise exception 'Employee numbers are set from Admin, Users only.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists app_users_server_columns on apparel.app_users;
create trigger app_users_server_columns
  before insert or update on apparel.app_users
  for each row execute function apparel.app_users_server_columns();

-- ------------------------------------------------------------
-- 3. Logins that carry an employee number (service role only)
-- ------------------------------------------------------------
create or replace function apparel.auth_user_ids_by_employee(p_employee_id text)
returns setof uuid
language sql stable security definer
set search_path = apparel, pg_temp
as $$
  select id from auth.users
  where raw_app_meta_data ->> 'rexius_emp_id' = trim(p_employee_id)
  order by created_at nulls last, id;
$$;

revoke all on function apparel.auth_user_ids_by_employee(text) from public, anon, authenticated;
grant execute on function apparel.auth_user_ids_by_employee(text) to service_role;

-- ------------------------------------------------------------
-- 4. The Users screen shows employee numbers. The columns it
--    returns change, so the function is dropped and created.
--    low-stock-alert reads it too, by column name.
-- ------------------------------------------------------------
drop function if exists apparel.admin_list_users();
create function apparel.admin_list_users()
returns table (
  user_id uuid, email text, display_name text, role text, active boolean,
  created_at timestamptz, last_sign_in_at timestamptz, department_id uuid,
  employee_id text, login_employee_id text, login_made_by_apparel boolean
)
language sql stable security definer
set search_path = apparel, pg_temp
as $$
  select u.user_id, a.email::text, u.display_name, u.role, u.active, u.created_at, a.last_sign_in_at, u.department_id,
         u.employee_id, a.raw_app_meta_data ->> 'rexius_emp_id', u.login_made_by_apparel
  from apparel.app_users u
  join auth.users a on a.id = u.user_id
  order by u.active desc, lower(coalesce(u.display_name, a.email));
$$;

revoke all on function apparel.admin_list_users() from public, anon, authenticated;
grant execute on function apparel.admin_list_users() to service_role;

commit;

-- ------------------------------------------------------------
-- Check (optional): every app user, their employee number and
-- the number on their login. The two should agree.
-- ------------------------------------------------------------
-- select display_name, role, active, employee_id, login_employee_id, login_made_by_apparel
-- from apparel.admin_list_users();
