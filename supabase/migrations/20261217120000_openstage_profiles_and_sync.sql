-- OpenStage's cloud on Supabase: accounts' profiles, project sync (private) and community publishing (public by an
-- explicit act). Local projects never need any of this: the engine works without a sign-in, and these tables only
-- hold what a signed-in person chose to link, sync or publish. Every table has row level security; the engine and the
-- `cloud` edge function use the person's own token, never the service key.

-- ─── Profiles ───────────────────────────────────────────────────────────────────────────────────────────────────────
-- A display name and avatar, shown with what a person publishes. Made with the account, named after its email until
-- renamed (`PATCH /api/profile`).
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 24),
  avatar_url text check (avatar_url is null or avatar_url ~ '^https://'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "profiles are public" on public.profiles for select using (true);
create policy "own profile is editable" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create function public.make_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    left(coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), nullif(new.raw_user_meta_data ->> 'name', ''), split_part(coalesce(new.email, ''), '@', 1)), 24),
    case when new.raw_user_meta_data ->> 'avatar_url' like 'https://%' then new.raw_user_meta_data ->> 'avatar_url' end
  )
  on conflict (id) do nothing;
  return new;
end $$;
create trigger make_profile after insert on auth.users for each row execute function public.make_profile();

-- ─── Project sync (private to its owner) ────────────────────────────────────────────────────────────────────────────
-- A local project linked to an account. `sync_enabled` is the separate decision to keep its files in the cloud:
-- linked alone, it is only known to the account (listed on its other computers, no files). Never public.
create table public.cloud_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  sync_enabled boolean not null default false,
  -- The latest revision; 0 before the first. Moves only through push_project_revision.
  head_revision integer not null default 0 check (head_revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index cloud_projects_owner on public.cloud_projects (owner_id, updated_at desc);
alter table public.cloud_projects enable row level security;
create policy "owner reads" on public.cloud_projects for select to authenticated using (owner_id = (select auth.uid()));
create policy "owner links" on public.cloud_projects for insert to authenticated
  with check (owner_id = (select auth.uid()) and head_revision = 0);
create policy "owner renames" on public.cloud_projects for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "owner unlinks" on public.cloud_projects for delete to authenticated using (owner_id = (select auth.uid()));

-- Keeps head_revision out of people's direct updates: only push_project_revision (security definer, so not running as
-- `authenticated`) moves it.
create function public.guard_project_head() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.head_revision <> old.head_revision and current_user in ('anon', 'authenticated') then
    raise exception 'head_revision moves only by push_project_revision' using errcode = '42501';
  end if;
  if new.owner_id <> old.owner_id then
    raise exception 'a project keeps its owner' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger guard_project_head before update on public.cloud_projects for each row execute function public.guard_project_head();

-- Every version ever synced, so nothing a sync replaced is lost: a manifest of files by content hash.
create table public.cloud_project_revisions (
  project_id uuid not null references public.cloud_projects (id) on delete cascade,
  revision integer not null check (revision > 0),
  parent integer check (parent >= 0),
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- The computer it came from, as the engine names it, so people can tell their machines apart.
  device text not null default '' check (char_length(device) <= 100),
  -- [{ "path": "src/main.js", "sha256": "…", "bytes": 123 }, …], sorted by path.
  manifest jsonb not null check (jsonb_typeof(manifest) = 'array'),
  files integer not null default 0,
  bytes bigint not null default 0,
  created_at timestamptz not null default now(),
  primary key (project_id, revision)
);
alter table public.cloud_project_revisions enable row level security;
create policy "owner reads revisions" on public.cloud_project_revisions for select to authenticated
  using (owner_id = (select auth.uid()));
-- No insert, update or delete policy: revisions are added by push_project_revision only, and never changed.
revoke insert, update, delete on public.cloud_project_revisions from anon, authenticated;

-- The only way a project's content moves forward. Atomic compare-and-set on the head: a push made from an older
-- revision than the cloud's answers `conflict` (with the head) instead of replacing what another computer synced.
-- Every file the manifest names must already be in the owner's blob folder. Security definer, so it checks the caller
-- itself: only the signed-in owner's own synced project.
create function public.push_project_revision(p_project uuid, p_base integer, p_manifest jsonb, p_device text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  head integer;
  missing text[];
  next integer;
begin
  if me is null then raise exception 'sign in to sync' using errcode = '42501'; end if;
  if jsonb_typeof(p_manifest) <> 'array' then raise exception 'manifest must be an array' using errcode = '22023'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_manifest) entry
    where coalesce(entry ->> 'sha256', '') !~ '^[0-9a-f]{64}$' or coalesce(entry ->> 'path', '') = ''
      or jsonb_typeof(entry -> 'bytes') <> 'number'
  ) then raise exception 'each manifest entry needs a path, a sha256 and bytes' using errcode = '22023'; end if;
  select head_revision into head from public.cloud_projects where id = p_project and owner_id = me and sync_enabled for update;
  if not found then raise exception 'no such synced project' using errcode = 'P0002'; end if;
  if head <> p_base then return jsonb_build_object('conflict', true, 'head', head); end if;
  select array_agg(entry ->> 'sha256') into missing
  from jsonb_array_elements(p_manifest) entry
  where not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'project-blobs' and o.name = me::text || '/' || (entry ->> 'sha256')
  );
  if missing is not null then return jsonb_build_object('missing', to_jsonb(missing)); end if;
  next := head + 1;
  insert into public.cloud_project_revisions (project_id, revision, parent, owner_id, device, manifest, files, bytes)
  values (p_project, next, head, me, left(coalesce(p_device, ''), 100), p_manifest, jsonb_array_length(p_manifest),
    coalesce((select sum((entry ->> 'bytes')::bigint) from jsonb_array_elements(p_manifest) entry), 0));
  update public.cloud_projects set head_revision = next where id = p_project;
  return jsonb_build_object('revision', next);
end $$;
revoke execute on function public.push_project_revision(uuid, integer, jsonb, text) from public, anon;
grant execute on function public.push_project_revision(uuid, integer, jsonb, text) to authenticated;
