-- The storage policies for published games and their sources named the object's path as a bare `name`, inside a
-- subquery over public.games, which has a `name` column of its own: Postgres took the game's name, the folder never
-- matched, and every upload was refused ("new row violates row-level security policy"). The object's path is
-- `objects.name`, said so.
drop policy if exists "publisher uploads game files" on storage.objects;
drop policy if exists "publisher replaces game files" on storage.objects;
drop policy if exists "publisher removes game files" on storage.objects;
drop policy if exists "publisher uploads sources" on storage.objects;
drop policy if exists "publisher removes sources" on storage.objects;

create policy "publisher uploads game files" on storage.objects for insert to authenticated
  with check (bucket_id = 'games' and exists (
    select 1 from public.games g where g.id::text = (storage.foldername(objects.name))[1] and g.publisher_id = (select auth.uid())));
create policy "publisher replaces game files" on storage.objects for update to authenticated
  using (bucket_id = 'games' and exists (
    select 1 from public.games g where g.id::text = (storage.foldername(objects.name))[1] and g.publisher_id = (select auth.uid())));
create policy "publisher removes game files" on storage.objects for delete to authenticated
  using (bucket_id = 'games' and exists (
    select 1 from public.games g where g.id::text = (storage.foldername(objects.name))[1] and g.publisher_id = (select auth.uid())));
create policy "publisher uploads sources" on storage.objects for insert to authenticated
  with check (bucket_id = 'game-sources' and exists (
    select 1 from public.games g where g.id::text = (storage.foldername(objects.name))[1] and g.publisher_id = (select auth.uid())));
create policy "publisher removes sources" on storage.objects for delete to authenticated
  using (bucket_id = 'game-sources' and exists (
    select 1 from public.games g where g.id::text = (storage.foldername(objects.name))[1] and g.publisher_id = (select auth.uid())));
