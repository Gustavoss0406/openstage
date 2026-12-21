-- Which agents and models made a version, for the community to show beside the game: a short list of
-- {"agent", "model"} the engine reads from the publisher's chats when publishing.
alter table public.game_deployments
  add column built_with jsonb check (built_with is null or (jsonb_typeof(built_with) = 'array' and jsonb_array_length(built_with) <= 8));
grant update (built_with) on public.game_deployments to authenticated;
