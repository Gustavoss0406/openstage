// OpenStage's own cloud on Supabase (project "OpenStage"): sign-in (Supabase Auth), project sync (Postgres and
// Storage under row level security) and the community (the `cloud` edge function, supabase/functions/cloud). All
// three are public values, meant to ship in the app: the publishable key only lets a person act as themselves.
// `bun run dev` and `bun run package` use them unless OMG_AUTH_URL / OMG_DEFAULT_AUTH_URL and the like say otherwise.
const project = "https://kigwrbknoocoewzerpbf.supabase.co";

export const OPENSTAGE_CLOUD = {
  "auth.url": project,
  "auth.key": "sb_publishable_tpdYsEPDvsmAfLHGG-dCIg_YeHiQANu",
  "cloud.url": `${project}/functions/v1/cloud`,
} as const;
