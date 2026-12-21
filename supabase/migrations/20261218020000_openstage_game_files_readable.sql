-- Covers never showed. Keeping one (`upload` with upsert) and finding it (`list`) both read storage.objects, and the
-- public `games` bucket had no policy to read rows by: the public URL serves a file without one, the API doesn't.
-- A listed game's files may be read by anyone, as the community shows them; an unlisted one's only by its publisher,
-- so its id isn't given away by listing.
create policy "anyone reads listed game files, publishers their own" on storage.objects for select to anon, authenticated
  using (bucket_id = 'games' and exists (
    select 1 from public.games g where g.id::text = (storage.foldername(objects.name))[1]
      and (g.listed or g.publisher_id = (select auth.uid()))));
