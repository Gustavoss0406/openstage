-- Remix: a published game its publisher lets others continue. The publisher chooses whether it can be remixed and
-- under which license; a remix is a game of its own that records where it came from. Its lineage (every ancestor,
-- nearest first, as each was when remixed) is written here, by the database, when the remix is made, and never
-- changes after: the ancestors may be renamed, updated, unlisted or deleted, and the credit stays.
--
-- A version that can be remixed carries the project's files apart from the playable build, in the private
-- `game-sources` bucket (`<game id>/<deployment id>.zip`): signed-in people read the current version's of a listed game
-- that allows remixes, and its publisher reads and writes all of them.

alter table public.games
  add column remix_policy text not null default 'off' check (remix_policy in ('off', 'remix')),
  add column license text not null default 'all-rights-reserved'
    check (license in ('all-rights-reserved', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-NC-4.0', 'CC0-1.0', 'MIT')),
  add column remixed_from_game uuid references public.games (id) on delete set null,
  add column remixed_from_deployment uuid references public.game_deployments (id) on delete set null,
  add column lineage jsonb not null default '[]'::jsonb check (jsonb_typeof(lineage) = 'array');
create index games_remixed_from on public.games (remixed_from_game) where remixed_from_game is not null;

alter table public.game_deployments
  add column source_sha256 text check (source_sha256 ~ '^[0-9a-f]{64}$'),
  add column source_bytes bigint check (source_bytes > 0),
  add column notes text not null default '' check (char_length(notes) <= 2000);

-- A publisher attaches the project's files (and the notes) to their own versions; nothing else of a version changes.
revoke update on public.game_deployments from anon, authenticated;
grant update (source_sha256, source_bytes, notes) on public.game_deployments to authenticated;
create policy "publisher attaches sources" on public.game_deployments for update to authenticated
  using (publisher_id = (select auth.uid())) with check (publisher_id = (select auth.uid()));

-- Where a remix comes from, checked and recorded as it is made.
create or replace function public.set_game_lineage() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  origin public.games;
  author text;
begin
  if new.remixed_from_game is null then
    new.remixed_from_deployment := null;
    new.lineage := '[]'::jsonb;
    return new;
  end if;
  select * into origin from public.games where id = new.remixed_from_game;
  if origin.id is null then
    raise exception 'The game remixed is gone' using errcode = '23503';
  end if;
  if origin.publisher_id <> new.publisher_id and not (origin.listed and origin.remix_policy = 'remix') then
    raise exception 'This game can''t be remixed' using errcode = '42501';
  end if;
  if new.remixed_from_deployment is null
     or not exists (select 1 from public.game_deployments d where d.id = new.remixed_from_deployment and d.game_id = origin.id) then
    raise exception 'The version remixed isn''t one of that game''s' using errcode = '23514';
  end if;
  select display_name into author from public.profiles where id = origin.publisher_id;
  new.lineage := (jsonb_build_array(jsonb_build_object(
      'gameId', origin.id,
      'deploymentId', new.remixed_from_deployment,
      'title', origin.title,
      'authorId', origin.publisher_id,
      'authorName', coalesce(author, ''),
      'license', origin.license,
      'remixedAt', now()
    )) || origin.lineage);
  -- A long chain keeps its nearest ancestors and its first one.
  if jsonb_array_length(new.lineage) > 50 then
    new.lineage := (select jsonb_agg(value order by ordinality) from jsonb_array_elements(new.lineage) with ordinality where ordinality <= 49)
      || jsonb_build_array(new.lineage -> (jsonb_array_length(new.lineage) - 1));
  end if;
  return new;
end $$;
create trigger set_game_lineage before insert on public.games for each row execute function public.set_game_lineage();

-- After that, the lineage stays; the links only go when what they point to is deleted.
create or replace function public.guard_game_lineage() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.lineage is distinct from old.lineage then
    raise exception 'A game''s lineage doesn''t change' using errcode = '42501';
  end if;
  if (new.remixed_from_game is distinct from old.remixed_from_game and new.remixed_from_game is not null)
     or (new.remixed_from_deployment is distinct from old.remixed_from_deployment and new.remixed_from_deployment is not null) then
    raise exception 'A game''s origin doesn''t change' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard_game_lineage before update on public.games for each row execute function public.guard_game_lineage();

-- Who started a remix of which version: counted on the game's page, readable by nobody row by row.
create table public.game_remix_starts (
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  deployment_id uuid not null references public.game_deployments (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (game_id, user_id, deployment_id)
);
alter table public.game_remix_starts enable row level security;
revoke all on public.game_remix_starts from anon, authenticated;

-- Starts a remix: the version's files, if the caller may take them. Counted once per person and version.
create or replace function public.start_game_remix(p_game uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  game public.games;
  version public.game_deployments;
begin
  if me is null then
    raise exception 'Sign in to remix' using errcode = '42501';
  end if;
  select * into game from public.games where id = p_game;
  if game.id is null or (game.publisher_id <> me and not (game.listed and game.current_deployment_id is not null)) then
    return jsonb_build_object('refused', 'not_found');
  end if;
  if game.publisher_id <> me and game.remix_policy <> 'remix' then
    return jsonb_build_object('refused', 'not_remixable');
  end if;
  select * into version from public.game_deployments where id = game.current_deployment_id;
  if version.id is null or version.source_sha256 is null then
    return jsonb_build_object('refused', 'no_source');
  end if;
  if game.publisher_id <> me then
    insert into public.game_remix_starts (game_id, user_id, deployment_id) values (game.id, me, version.id) on conflict do nothing;
  end if;
  return jsonb_build_object('deploymentId', version.id, 'sourceSha256', version.source_sha256, 'sourceBytes', version.source_bytes);
end $$;
revoke all on function public.start_game_remix(uuid) from public, anon;
grant execute on function public.start_game_remix(uuid) to authenticated;

-- How many remixed each game: published remixes, and people who started one.
create or replace function public.game_remix_counts(p_games uuid[]) returns table (game_id uuid, remixes bigint, started bigint)
language sql stable security definer set search_path = '' as $$
  select id,
    (select count(*) from public.games r where r.remixed_from_game = g.id and r.listed and r.current_deployment_id is not null),
    (select count(*) from public.game_remix_starts s where s.game_id = g.id)
  from public.games g where g.id = any (p_games) and (g.listed or g.publisher_id = auth.uid());
$$;
grant execute on function public.game_remix_counts(uuid[]) to anon, authenticated;

-- ─── The projects' files ─────────────────────────────────────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit)
values ('game-sources', 'game-sources', false, 52428800)
on conflict (id) do nothing;

-- Whether the caller may read a version's files: its publisher always; anyone signed in, the current version of a
-- listed game that allows remixes.
create or replace function public.can_read_game_source(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.games g
    where g.id::text = split_part(p_name, '/', 1)
      and (g.publisher_id = auth.uid()
        or (auth.uid() is not null and g.listed and g.remix_policy = 'remix' and p_name = g.id::text || '/' || g.current_deployment_id::text || '.zip')));
$$;
grant execute on function public.can_read_game_source(text) to authenticated;

create policy "remixers read sources" on storage.objects for select to authenticated
  using (bucket_id = 'game-sources' and public.can_read_game_source(name));
create policy "publisher uploads sources" on storage.objects for insert to authenticated
  with check (bucket_id = 'game-sources' and exists (
    select 1 from public.games g where g.id::text = (storage.foldername(name))[1] and g.publisher_id = (select auth.uid())));
create policy "publisher removes sources" on storage.objects for delete to authenticated
  using (bucket_id = 'game-sources' and exists (
    select 1 from public.games g where g.id::text = (storage.foldername(name))[1] and g.publisher_id = (select auth.uid())));
