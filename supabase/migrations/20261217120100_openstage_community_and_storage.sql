-- OpenStage's community publishing: public only when a person lists a game. See the first migration's header.

-- ─── Community publishing (public only when listed) ────────────────────────────────────────────────────────────────
create table public.games (
  id uuid primary key default gen_random_uuid(),
  publisher_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  name text unique check (name ~ '^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$'),
  listed boolean not null default false,
  current_deployment_id uuid,
  view_count bigint not null default 0,
  first_listed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index games_listed on public.games (listed, updated_at desc);
create index games_publisher on public.games (publisher_id);
alter table public.games enable row level security;
create policy "listed games are public" on public.games for select
  using ((listed and current_deployment_id is not null) or publisher_id = (select auth.uid()));
create policy "publisher creates" on public.games for insert to authenticated
  with check (publisher_id = (select auth.uid()) and not listed and current_deployment_id is null);
create policy "publisher edits" on public.games for update to authenticated
  using (publisher_id = (select auth.uid())) with check (publisher_id = (select auth.uid()));
create policy "publisher deletes" on public.games for delete to authenticated using (publisher_id = (select auth.uid()));

create table public.game_deployments (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  publisher_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  artifact_sha256 text not null check (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  artifact_bytes bigint not null check (artifact_bytes > 0),
  published_at timestamptz not null default now(),
  unique (game_id, artifact_sha256)
);
alter table public.game_deployments enable row level security;
create policy "deployments of visible games" on public.game_deployments for select
  using (exists (select 1 from public.games g where g.id = game_id));
create policy "publisher deploys" on public.game_deployments for insert to authenticated
  with check (publisher_id = (select auth.uid()) and exists (select 1 from public.games g where g.id = game_id and g.publisher_id = (select auth.uid())));
alter table public.games add constraint games_current_deployment
  foreign key (current_deployment_id) references public.game_deployments (id) on delete set null;

-- Names a game had: they keep leading to it until another game takes them.
create table public.game_old_names (
  name text primary key,
  game_id uuid not null references public.games (id) on delete cascade
);
alter table public.game_old_names enable row level security;
create policy "old names are public" on public.game_old_names for select using (true);
create policy "publisher keeps old names" on public.game_old_names for all to authenticated
  using (exists (select 1 from public.games g where g.id = game_id and g.publisher_id = (select auth.uid())))
  with check (exists (select 1 from public.games g where g.id = game_id and g.publisher_id = (select auth.uid())));

create table public.game_likes (
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (game_id, user_id)
);
alter table public.game_likes enable row level security;
create policy "likes of visible games are public" on public.game_likes for select
  using (exists (select 1 from public.games g where g.id = game_id));
create policy "like as yourself" on public.game_likes for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.games g where g.id = game_id and g.listed));
create policy "unlike as yourself" on public.game_likes for delete to authenticated using (user_id = (select auth.uid()));

create table public.game_comments (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index game_comments_game on public.game_comments (game_id, created_at desc);
alter table public.game_comments enable row level security;
create policy "comments on visible games are public" on public.game_comments for select
  using (exists (select 1 from public.games g where g.id = game_id));
create policy "comment as yourself" on public.game_comments for insert to authenticated
  with check (author_id = (select auth.uid()) and exists (select 1 from public.games g where g.id = game_id and g.listed));
create policy "delete own comment" on public.game_comments for delete to authenticated using (author_id = (select auth.uid()));

-- A view of a listed game, counted by anyone; the only write anonymous people make, and only to the counter.
create function public.count_game_view(p_game uuid) returns bigint
language sql security definer set search_path = '' as $$
  update public.games set view_count = view_count + 1 where id = p_game and listed and current_deployment_id is not null
  returning view_count;
$$;
revoke execute on function public.count_game_view(uuid) from public;
grant execute on function public.count_game_view(uuid) to anon, authenticated;

create function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

-- What a publisher may not do by editing their game's row: count views, point it at another game's version, list it
-- before a version is up, or hand it to someone else. The first listing is remembered for the community's order.
create function public.guard_game() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') then
    if new.view_count <> old.view_count then raise exception 'views are counted, not set' using errcode = '42501'; end if;
    if new.publisher_id <> old.publisher_id then raise exception 'a game keeps its publisher' using errcode = '42501'; end if;
    if new.first_listed_at is distinct from old.first_listed_at and old.first_listed_at is not null then
      raise exception 'first_listed_at is kept' using errcode = '42501';
    end if;
  end if;
  if new.current_deployment_id is not null and not exists (
    select 1 from public.game_deployments d where d.id = new.current_deployment_id and d.game_id = new.id
  ) then raise exception 'that version is not this game''s' using errcode = '23503'; end if;
  if new.listed and new.current_deployment_id is null then
    raise exception 'Game must be published before it can be listed' using errcode = '23514';
  end if;
  if new.listed and new.first_listed_at is null then new.first_listed_at := now(); end if;
  new.updated_at := now();
  return new;
end $$;
create trigger guard_game before update on public.games for each row execute function public.guard_game();
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();

-- ─── Storage ────────────────────────────────────────────────────────────────────────────────────────────────────────
-- project-blobs: private, a file per content hash in its owner's folder (`<user id>/<sha256>`), never replaced.
-- games: public, the published versions (`<game id>/<deployment id>.zip`) and covers, written by their publisher.
insert into storage.buckets (id, name, public, file_size_limit)
values ('project-blobs', 'project-blobs', false, 52428800), ('games', 'games', true, 52428800)
on conflict (id) do nothing;

create policy "owner reads own blobs" on storage.objects for select to authenticated
  using (bucket_id = 'project-blobs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "owner adds own blobs" on storage.objects for insert to authenticated
  with check (bucket_id = 'project-blobs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "publisher uploads game files" on storage.objects for insert to authenticated
  with check (bucket_id = 'games' and exists (
    select 1 from public.games g where g.id::text = (storage.foldername(name))[1] and g.publisher_id = (select auth.uid())));
create policy "publisher replaces game files" on storage.objects for update to authenticated
  using (bucket_id = 'games' and exists (
    select 1 from public.games g where g.id::text = (storage.foldername(name))[1] and g.publisher_id = (select auth.uid())));
create policy "publisher removes game files" on storage.objects for delete to authenticated
  using (bucket_id = 'games' and exists (
    select 1 from public.games g where g.id::text = (storage.foldername(name))[1] and g.publisher_id = (select auth.uid())));
