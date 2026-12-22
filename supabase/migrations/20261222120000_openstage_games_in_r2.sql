-- Published games go straight to R2 (docs/decisions.md): a version's files are uploaded there one by one by its
-- publisher's OpenStage, so it has no zip in the `games` bucket, and the community plays it from the sites Worker at
-- play.openstage.space/<game>/<version>/. Versions published before keep their zip.
alter table public.game_deployments add column files_in_r2 boolean not null default false;

-- The version a game is at now, for that Worker; nothing else about the game. Its id is all it takes, listed or not,
-- as its zip's public address did.
create function public.game_current(p_game uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select current_deployment_id from public.games where id = p_game;
$$;
revoke execute on function public.game_current(uuid) from public;
grant execute on function public.game_current(uuid) to anon, authenticated;
