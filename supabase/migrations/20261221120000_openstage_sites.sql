-- Every published game's own address, https://<name>.openstage.space (docs/decisions.md, "Each game at its own
-- address"): one Cloudflare Worker serves them all from the private R2 bucket, and asks the database which version a
-- name serves now. The cloud function puts each version's files in R2 when it is published.

-- The publisher can take the address off the web without deleting the game; publishing again doesn't turn it on.
alter table public.games add column site_offline boolean not null default false;

-- What an address serves: the game's id and version now, and its name now (a name it had leads there too, so the
-- Worker sends the visitor on). Nothing for a game with no version, taken offline, or no game at all. Answered for
-- anyone, listed or not, since the address is public once published; it tells nothing else about the game.
create function public.game_site(p_name text) returns table (game_id uuid, deployment_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select g.id, g.current_deployment_id, g.name
  from public.games g
  where g.id = coalesce(
      (select id from public.games where games.name = p_name),
      (select o.game_id from public.game_old_names o where o.name = p_name)
    )
    and g.current_deployment_id is not null
    and not g.site_offline;
$$;
revoke execute on function public.game_site(text) from public;
grant execute on function public.game_site(text) to anon, authenticated;
