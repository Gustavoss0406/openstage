-- Details the cloud function needs for publishing.

-- `POST /v1/games` carries an Idempotency-Key: a retried request finds the game it made instead of a second one.
alter table public.games add column creation_key text check (creation_key is null or char_length(creation_key) <= 200);
create unique index games_creation_key on public.games (publisher_id, creation_key) where creation_key is not null;

-- Which game holds a page name, now or as a name it had: answered for every game, listed or not, so a name can't be
-- taken twice; it tells only the game's id.
create function public.game_name_holder(p_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select id from public.games where name = p_name),
    (select game_id from public.game_old_names where name = p_name)
  );
$$;
revoke execute on function public.game_name_holder(text) from public, anon;
grant execute on function public.game_name_holder(text) to authenticated;

-- A name another game takes stops leading to the game that had it.
create function public.release_old_name() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.name is not null and new.name is distinct from old.name then
    delete from public.game_old_names where name = new.name and game_id <> new.id;
  end if;
  return new;
end $$;
create trigger release_old_name before update of name on public.games for each row execute function public.release_old_name();
