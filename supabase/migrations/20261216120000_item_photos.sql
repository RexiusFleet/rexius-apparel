-- ============================================================
-- Item photos: a small picture of a garment, shown as a
-- thumbnail in lists (the owner, 2026-12-16). Built for the
-- Employee Apparel Program first; high-vis is to follow and is
-- meant to use the same table, bucket and functions.
--
-- One photo covers a style number and colour: every size and
-- every program year of it, including ones added later. A colour
-- with no photo of its own borrows another colour's on the page
-- (the owner, 2026-12-16); nothing here knows about that.
--
--   * Storage bucket apparel-photos. Anyone with a photo's exact
--     link can open it without signing in (the owner, 2026-12-16),
--     so lists load fast and phones keep a copy. File names are
--     long random ids, and nobody but an admin can list, add,
--     replace or remove a file. Only this bucket is public:
--     apparel-invoices stays private, and no project setting
--     changes.
--   * apparel.item_photos: one row per scope, style number and
--     colour on each side of test mode. `scope` is 'program' for
--     Employee Apparel and 'hivis' for high-vis, when that is
--     built; `item_key` is the style number (for high-vis, the
--     product name).
--   * apparel.set_item_photo() adds or replaces a photo and says
--     which old file the page should now delete.
--     apparel.remove_item_photo() removes one, and
--     apparel.clear_test_item_photos() removes the test ones. Each
--     returns file paths, because only the page can delete files.
--   * A photo follows its style number and colour when the last
--     item that had them is changed to another (a typing mistake
--     put right in Edit).
--
-- The page shrinks a picture before uploading it, so the bucket
-- takes JPEG files of at most 1 MB.
--
-- Run once, before pushing the page. Safe to re-run. It changes
-- no items, stock, costs or reports.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. The bucket. storage.objects is shared by every bucket in
--    the project, so the policies name this bucket and carry its
--    name. A public bucket serves a file to anyone who has its
--    exact link; these policies cover everything else, admins only.
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('apparel-photos', 'apparel-photos', true, 1048576, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "apparel_photos_admins_select" on storage.objects;
drop policy if exists "apparel_photos_admins_insert" on storage.objects;
drop policy if exists "apparel_photos_admins_update" on storage.objects;
drop policy if exists "apparel_photos_admins_delete" on storage.objects;
create policy "apparel_photos_admins_select" on storage.objects for select to authenticated
  using (bucket_id = 'apparel-photos' and apparel.is_admin());
create policy "apparel_photos_admins_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'apparel-photos' and apparel.is_admin());
create policy "apparel_photos_admins_update" on storage.objects for update to authenticated
  using (bucket_id = 'apparel-photos' and apparel.is_admin())
  with check (bucket_id = 'apparel-photos' and apparel.is_admin());
create policy "apparel_photos_admins_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'apparel-photos' and apparel.is_admin());

-- ------------------------------------------------------------
-- 2. The photos. Admins read them; nothing is written from the
--    page except through the functions below. (When high-vis
--    photos are built, check out users will need to read the
--    'hivis' rows: widen the select policy for that scope then.)
-- ------------------------------------------------------------
create table if not exists apparel.item_photos (
  id          uuid primary key default gen_random_uuid(),
  scope       text not null check (scope in ('program', 'hivis')),
  item_key    text not null check (trim(item_key) <> ''),   -- program: the style number
  color       text,
  file_path   text not null unique,                         -- in the apparel-photos bucket
  is_test     boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id) on delete set null
);

create unique index if not exists item_photos_subject_key
  on apparel.item_photos (scope, is_test, upper(trim(item_key)), lower(trim(coalesce(color, ''))));

alter table apparel.item_photos enable row level security;
drop policy if exists "admins_select" on apparel.item_photos;
create policy "admins_select" on apparel.item_photos for select to authenticated using (apparel.is_admin());

revoke all on apparel.item_photos from public, anon, authenticated;
grant select on apparel.item_photos to authenticated;
grant all on apparel.item_photos to service_role;

-- ------------------------------------------------------------
-- 3. Add or replace the photo of a style number and colour.
--    The page uploads the file first, then calls this with its
--    path. Replacing returns the old file's path as old_path, for
--    the page to delete. Sent twice, the second changes nothing.
-- ------------------------------------------------------------
create or replace function apparel.set_item_photo(p_scope text, p_item_key text, p_color text, p_file_path text, p_test boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_test   boolean := coalesce(p_test, false);
  v_key    text := trim(coalesce(p_item_key, ''));
  v_color  text := nullif(trim(coalesce(p_color, '')), '');
  v_row    apparel.item_photos;
  v_old    text;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can change item photos.';
  end if;
  if p_scope is distinct from 'program' then
    raise exception 'Photos are for Employee Apparel items only so far.';
  end if;
  if v_key = '' then
    raise exception 'The photo needs the item''s style number.';
  end if;
  -- Real photos and test photos are kept in separate folders, under names nobody could guess.
  if coalesce(p_file_path, '') !~ ('^' || p_scope || '/' || case when v_test then 'test/' else '' end
       || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$') then
    raise exception 'The photo''s file is not where it should be. Reload the page and try again.';
  end if;
  if not exists (select 1 from apparel.program_items
                 where is_test = v_test and upper(trim(style_no)) = upper(v_key)
                   and lower(trim(coalesce(color, ''))) = lower(coalesce(v_color, ''))) then
    raise exception 'There is no Employee Apparel item with that style number and colour any more. Reload the page and try again.';
  end if;

  -- One change at a time to a style and colour's photo.
  perform pg_advisory_xact_lock(hashtextextended(
    'apparel.photo:' || p_scope || ':' || v_test::text || ':' || upper(v_key) || ':' || lower(coalesce(v_color, '')), 0));

  select * into v_row from apparel.item_photos
  where scope = p_scope and is_test = v_test and upper(trim(item_key)) = upper(v_key)
    and lower(trim(coalesce(color, ''))) = lower(coalesce(v_color, ''));
  if found then
    if v_row.file_path = p_file_path then
      return jsonb_build_object('id', v_row.id, 'old_path', null);
    end if;
    v_old := v_row.file_path;
    update apparel.item_photos
    set file_path = p_file_path, item_key = v_key, color = v_color, created_at = now(), created_by = auth.uid()
    where id = v_row.id;
  else
    insert into apparel.item_photos (scope, item_key, color, file_path, is_test, created_by)
    values (p_scope, v_key, v_color, p_file_path, v_test, auth.uid())
    returning * into v_row;
  end if;
  return jsonb_build_object('id', v_row.id, 'old_path', v_old);
end;
$$;

revoke all on function apparel.set_item_photo(text, text, text, text, boolean) from public, anon;
grant execute on function apparel.set_item_photo(text, text, text, text, boolean) to authenticated;

-- ------------------------------------------------------------
-- 4. Remove a photo. Returns its file's path for the page to
--    delete. A photo already gone returns removed = false.
-- ------------------------------------------------------------
create or replace function apparel.remove_item_photo(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_path text;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can change item photos.';
  end if;
  delete from apparel.item_photos where id = p_id returning file_path into v_path;
  return jsonb_build_object('removed', v_path is not null, 'file_path', v_path);
end;
$$;

revoke all on function apparel.remove_item_photo(uuid) from public, anon;
grant execute on function apparel.remove_item_photo(uuid) to authenticated;

-- ------------------------------------------------------------
-- 5. Clear test data: the test photos of one scope go, and their
--    files' paths come back for the page to delete. Real photos
--    are never touched.
-- ------------------------------------------------------------
create or replace function apparel.clear_test_item_photos(p_scope text)
returns jsonb
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_paths jsonb;
begin
  if not apparel.is_admin() then
    raise exception 'Only admins can clear test data.';
  end if;
  with gone as (
    delete from apparel.item_photos where scope = p_scope and is_test returning file_path
  )
  select coalesce(jsonb_agg(file_path order by file_path), '[]'::jsonb) into v_paths from gone;
  return jsonb_build_object('file_paths', v_paths);
end;
$$;

revoke all on function apparel.clear_test_item_photos(text) from public, anon;
grant execute on function apparel.clear_test_item_photos(text) to authenticated;

-- ------------------------------------------------------------
-- 6. A photo follows its style number and colour. When Edit
--    changes an item's style number or colour and no other item
--    still has the old ones, the photo moves to the new ones,
--    unless they already have a photo of their own.
-- ------------------------------------------------------------
create or replace function apparel.program_item_photo_follows()
returns trigger
language plpgsql
security definer
set search_path = apparel, pg_temp
as $$
declare
  v_old_key    text := upper(trim(old.style_no));
  v_old_color  text := lower(trim(coalesce(old.color, '')));
  v_new_key    text := upper(trim(new.style_no));
  v_new_color  text := lower(trim(coalesce(new.color, '')));
begin
  if v_old_key = v_new_key and v_old_color = v_new_color then
    return null;
  end if;
  if exists (select 1 from apparel.program_items
             where is_test = old.is_test and upper(trim(style_no)) = v_old_key
               and lower(trim(coalesce(color, ''))) = v_old_color) then
    return null;   -- other sizes or years still have the old style and colour: the photo stays theirs
  end if;
  update apparel.item_photos p
  set item_key = trim(new.style_no), color = nullif(trim(coalesce(new.color, '')), '')
  where p.scope = 'program' and p.is_test = old.is_test
    and upper(trim(p.item_key)) = v_old_key and lower(trim(coalesce(p.color, ''))) = v_old_color
    and not exists (select 1 from apparel.item_photos q
                    where q.scope = 'program' and q.is_test = old.is_test
                      and upper(trim(q.item_key)) = v_new_key and lower(trim(coalesce(q.color, ''))) = v_new_color);
  return null;
end;
$$;

revoke all on function apparel.program_item_photo_follows() from public, anon, authenticated;

drop trigger if exists program_items_photo_follows on apparel.program_items;
create trigger program_items_photo_follows
  after update of style_no, color on apparel.program_items
  for each row execute function apparel.program_item_photo_follows();

commit;

notify pgrst, 'reload schema';

-- Shown under Results: photos_open_by_link is true and admin_only_rules is 4. photos is how many there are so far.
select (select public from storage.buckets where id = 'apparel-photos')                                                         as photos_open_by_link,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'apparel_photos_%') as admin_only_rules,
       (select count(*) from apparel.item_photos)                                                                                   as photos;
