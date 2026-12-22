// OpenStage's cloud API on Supabase (`cloud.url` = https://<project>.supabase.co/functions/v1/cloud): the publish v1
// contract the engine's share module speaks (packages/engine/src/share/cloud.ts, faked in test/fakes.ts) and the
// account profile (`/api/profile`). Every query runs as the caller, with their own token, so row level security
// decides what each person may read and write; this function holds no service key. Project sync doesn't come here:
// the engine talks to Postgres and Storage directly (see the migrations).
//
// A version is published in two calls (docs/decisions.md, "Published games go straight to R2"): `versions` takes the
// list of its files and gives a ticket to upload them to R2 through the sites Worker, `versions/:id/publish` checks
// they are all there and makes it the current one. The files never pass through here, so their size isn't bound by
// this function's memory or Supabase's storage. `playUrl` is the Worker's address for them.
// OpenStage 0.1.1 and older send a zip of up to 50 MB (`deployments`), kept in the public `games` bucket; Supabase
// serves no web pages from its own domain, so there `playUrl` is the zip and OpenStage plays it locally.
// A version that can be remixed also carries the project's files, private; remixing gives a short-lived link to them
// (`POST /v1/community/games/:id/remix`). See the remix migration.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { unzipSync } from "npm:fflate@0.8.2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { signTicket } from "../_shared/upload-ticket.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
/**
 * The public key this function speaks to Auth and the database with. Projects on the new API keys turn the legacy
 * anon key off, and then every call made with it is refused, so a sign-in nobody can use looked like an expired one:
 * a publishable key comes first, from our own secret or the runtime's list, and the legacy one last.
 */
const [PUBLIC_KEY, PUBLIC_KEY_FROM] = publicKey();
console.log(`cloud: public key from ${PUBLIC_KEY_FROM}`);

function publicKey(): [string, string] {
  const own = Deno.env.get("OPENSTAGE_PUBLISHABLE_KEY");
  if (own) return [own, "OPENSTAGE_PUBLISHABLE_KEY"];
  try {
    const listed = Object.values(JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}") as Record<string, string>).find(Boolean);
    if (listed) return [listed, "SUPABASE_PUBLISHABLE_KEYS"];
  } catch {
    // not set, or not JSON: fall through
  }
  return [Deno.env.get("SUPABASE_ANON_KEY")!, "SUPABASE_ANON_KEY (legacy)"];
}
/**
 * Sign-ins are checked here, against the project's public signing keys (Supabase's own advice for its asymmetric
 * JWTs): asking Auth over HTTP from the function got an HTML page back instead of the user, and every publish asked to
 * sign in again. A session signed out elsewhere stays good until its token expires (an hour), as Supabase's own
 * checks do.
 */
const AUTH_ISSUER = `${SUPABASE_URL.replace(/\/+$/, "")}/auth/v1`;
const SIGNING_KEYS = createRemoteJWKSet(new URL(`${AUTH_ISSUER}/.well-known/jwks.json`));

/** The signed-in caller's id, or undefined when the token isn't a good one of this project; why goes to the log. */
async function caller(token: string): Promise<string | undefined> {
  try {
    const { payload } = await jwtVerify(token, SIGNING_KEYS, { issuer: AUTH_ISSUER, audience: "authenticated" });
    return typeof payload.sub === "string" && payload.sub ? payload.sub : undefined;
  } catch (cause) {
    // Why, never the token.
    console.warn(`cloud: sign-in refused (${cause instanceof Error ? `${cause.name}: ${cause.message.slice(0, 160)}` : "unknown"})`);
    return undefined;
  }
}
const COVER_PATH = "__tibum/cover.webp";
const COMMENT_PAGE = 20;
const NAME = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
const RESERVED_NAMES = new Set(["admin", "play", "games", "api", "community", "openstage", "official", "www", "docs", "app", "status", "mail", "upload"]);
/** The zip OpenStage 0.1.1 and older send. */
const MAX_ARTIFACT_BYTES = 50 * 1024 * 1024;
/** A version's files, and its project's files for remixes, in R2. */
const MAX_GAME_BYTES = 500 * 1024 * 1024;
const MAX_GAME_FILES = 10_000;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
/** How long a publisher has to upload a version. */
const UPLOAD_SECONDS = 2 * 60 * 60;
const LICENSES = new Set(["all-rights-reserved", "CC-BY-4.0", "CC-BY-SA-4.0", "CC-BY-NC-4.0", "CC0-1.0", "MIT"]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** How long a remixer's link to a version's files works. */
const SOURCE_LINK_SECONDS = 600;

type Row = Record<string, any>;

class Refusal extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

const json = (status: number, body?: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const publicUrl = (path: string) => `${SUPABASE_URL}/storage/v1/object/public/games/${path}`;

// ── Game sites: each published game at https://<name>.<SITES_DOMAIN> (cloudflare/sites) ──
// Each version's files go to the private R2 bucket under sites/<game id>/<version id>/, written here with an R2 API
// token scoped to that bucket (the Worker that serves them only reads). Without these secrets games are still
// published, without an address of their own.
const SITES_DOMAIN = Deno.env.get("SITES_DOMAIN") ?? "";
const R2 = (() => {
  const account = Deno.env.get("R2_ACCOUNT_ID");
  const accessKeyId = Deno.env.get("R2_ACCESS_KEY_ID");
  const secretAccessKey = Deno.env.get("R2_SECRET_ACCESS_KEY");
  const bucket = Deno.env.get("R2_BUCKET") ?? "openstage-published-games";
  if (!SITES_DOMAIN || !account || !accessKeyId || !secretAccessKey) return undefined;
  return { client: new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" }), base: `https://${account}.r2.cloudflarestorage.com/${bucket}` };
})();
/** Files put in R2 at once. */
const R2_AT_ONCE = 8;
/** What upload tickets are signed with; the sites Worker holds the same. */
const UPLOAD_SECRET = Deno.env.get("UPLOAD_SECRET");

Deno.serve(async (request) => {
  try {
    return await route(request);
  } catch (cause) {
    if (cause instanceof Refusal) return json(cause.status, { error: { code: cause.code, message: cause.message } });
    console.error(cause);
    return json(500, { error: { code: "internal", message: "The cloud failed; try again." } });
  }
});

async function route(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // Deployed at /functions/v1/cloud; the runtime gives the path from the function's name on.
  const path = url.pathname.replace(/^\/(functions\/v1\/)?cloud/, "") || "/";
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || undefined;
  const db = createClient(SUPABASE_URL, PUBLIC_KEY, {
    global: { headers: token ? { authorization: `Bearer ${token}` } : {} },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // Who is calling; a token that isn't good is a 401 for the engine to refresh.
  let me: string | undefined;
  if (token) {
    me = await caller(token);
    if (!me) throw new Refusal(401, "authentication_required", "Your sign-in has expired; sign in again.");
  }
  const signedIn = () => {
    if (!me) throw new Refusal(401, "authentication_required", "Sign in to OpenStage first.");
    return me;
  };
  const method = request.method;
  const part = path.split("/").filter(Boolean).map(decodeURIComponent);

  // ── The account's profile ──
  if (path === "/api/profile" && method === "GET") {
    const profile = await one(db.from("profiles").select("display_name, avatar_url").eq("id", signedIn()).maybeSingle());
    return json(200, { data: { displayName: profile?.display_name ?? "", ...(profile?.avatar_url ? { avatarUrl: profile.avatar_url } : {}) } });
  }
  if (path === "/api/profile" && method === "PATCH") {
    const { displayName } = await body<{ displayName?: string }>(request);
    const name = String(displayName ?? "").normalize("NFC").replace(/\s+/gu, " ").trim();
    if (!name || [...name].length > 24) throw new Refusal(400, "validation_failed", "Use 1 to 24 characters for your display name.");
    const profile = await one(db.from("profiles").update({ display_name: name }).eq("id", signedIn()).select("display_name, avatar_url").single());
    return json(200, { data: { displayName: profile.display_name, ...(profile.avatar_url ? { avatarUrl: profile.avatar_url } : {}) } });
  }

  // ── The community: anyone may look ──
  if (part[0] === "v1" && part[1] === "community") {
    const metrics = url.searchParams.get("metrics") === "true";
    if (part[2] === "games" && !part[3] && method === "GET") {
      const limit = Math.min(Number(url.searchParams.get("limit")) || 500, 500);
      const games = await many(db.from("games").select("*").eq("listed", true).not("current_deployment_id", "is", null).order("updated_at", { ascending: false }).limit(limit));
      return json(200, await communityGames(db, games, me, metrics));
    }
    if (part[2] === "games" && part[3] && !part[4] && method === "GET") {
      const game = await listedGame(db, part[3]);
      return json(200, (await communityGames(db, [game], me, metrics))[0]);
    }
    if (part[2] === "games" && part[3] && part[4] === "remixes" && method === "GET") {
      const game = await listedGame(db, part[3]);
      const remixes = await many(db.from("games").select("*").eq("remixed_from_game", game.id).eq("listed", true).not("current_deployment_id", "is", null).order("first_listed_at", { ascending: false }).limit(200));
      return json(200, { games: await communityGames(db, remixes, me, metrics) });
    }
    if (part[2] === "games" && part[3] && part[4] === "remix" && method === "POST") {
      signedIn();
      if (!ID.test(part[3])) throw new Refusal(404, "not_found", "No such game");
      const started = (await one(db.rpc("start_game_remix", { p_game: part[3] }))) as Row;
      if (started.refused === "not_found") throw new Refusal(404, "not_found", "No such game");
      if (started.refused === "not_remixable") throw new Refusal(403, "not_remixable", "Its creator doesn't let others remix this game.");
      if (started.refused === "no_source") throw new Refusal(409, "no_source", "This version was published without its project's files, so it can't be remixed. Its creator can publish it again with remixes on.");
      const game = await one(db.from("games").select("*").eq("id", part[3]).single());
      const sourceUrl = await sourceLink(db, game.id, started.deploymentId);
      const [shown] = await communityGames(db, [game], me, false);
      return json(200, {
        game: shown,
        deploymentId: started.deploymentId,
        sourceUrl,
        sourceSha256: started.sourceSha256,
        sourceBytes: Number(started.sourceBytes),
      });
    }
    if (part[2] === "games" && part[3] && part[4] === "like" && method === "PUT") {
      const user = signedIn();
      const game = await listedGame(db, part[3]);
      const { liked } = await body<{ liked?: boolean }>(request);
      if (liked) {
        const { error } = await db.from("game_likes").insert({ game_id: game.id, user_id: user });
        if (error && error.code !== "23505") throw error;
      } else await one(db.from("game_likes").delete().eq("game_id", game.id).eq("user_id", user));
      const [shown] = await communityGames(db, [game], me, true);
      return json(200, shown!.stats);
    }
    if (part[2] === "games" && part[3] && part[4] === "comments") {
      const game = await listedGame(db, part[3]);
      if (method === "GET") {
        const from = Math.max(0, Number(url.searchParams.get("cursor")) || 0);
        const rows = await many(db.from("game_comments").select("*").eq("game_id", game.id).order("created_at", { ascending: false }).range(from, from + COMMENT_PAGE));
        const page = rows.slice(0, COMMENT_PAGE);
        const authors = await profiles(db, page.map((row) => row.author_id));
        return json(200, { comments: page.map((row) => comment(row, authors)), ...(rows.length > COMMENT_PAGE ? { nextCursor: String(from + COMMENT_PAGE) } : {}) });
      }
      if (method === "POST") {
        const user = signedIn();
        const text = String((await body<{ body?: string }>(request)).body ?? "").trim();
        if (!text || text.length > 1000) throw new Refusal(400, "validation_failed", "Write 1 to 1000 characters.");
        const row = await one(db.from("game_comments").insert({ game_id: game.id, author_id: user, body: text }).select("*").single());
        const { count } = await db.from("game_comments").select("id", { count: "exact", head: true }).eq("game_id", game.id);
        return json(201, { comment: comment(row, await profiles(db, [user])), commentCount: count ?? 1 });
      }
    }
    if (part[2] === "comments" && part[3] && method === "DELETE") {
      const deleted = await many(db.from("game_comments").delete().eq("id", part[3]).eq("author_id", signedIn()).select("id"));
      if (!deleted.length) throw new Refusal(404, "not_found", "Comment not found");
      return json(204);
    }
    if (part[2] === "authors" && part[3] && method === "GET") {
      const games = await many(db.from("games").select("*").eq("publisher_id", part[3]).eq("listed", true).not("current_deployment_id", "is", null).order("updated_at", { ascending: false }));
      if (!games.length) throw new Refusal(404, "not_found", "Creator has no public games");
      const shown = await communityGames(db, games, me, true);
      return json(200, {
        author: shown[0]!.author,
        totalLikes: shown.reduce((sum, game) => sum + game.stats.likeCount, 0),
        games: shown.map((game, index) => ({ ...game, listingStatus: "listed", updatedAt: games[index]!.updated_at })),
      });
    }
    throw new Refusal(404, "not_found", "No route");
  }

  // ── The account's own games ──
  if (path === "/v1/me/games" && method === "GET") {
    const user = signedIn();
    const games = await many(db.from("games").select("*").eq("publisher_id", user).not("current_deployment_id", "is", null).order("updated_at", { ascending: false }));
    const shown = await communityGames(db, games, me, true);
    const author = (await profiles(db, [user])).get(user) ?? { id: user, displayName: "" };
    return json(200, {
      author,
      totalLikes: shown.reduce((sum, game) => sum + game.stats.likeCount, 0),
      games: shown.map(({ author: _author, ...game }, index) => ({ ...game, listingStatus: games[index]!.listed ? "listed" : "unlisted", updatedAt: games[index]!.updated_at })),
    });
  }

  if (part[0] === "v1" && part[1] === "game-names" && part[2] && method === "GET") {
    signedIn();
    const name = part[2].trim().toLowerCase();
    const problem = nameProblem(name);
    if (problem) return json(200, { name, available: false, reason: problem });
    const holder = await nameHolder(db, name);
    return json(200, holder && holder !== url.searchParams.get("gameId") ? { name, available: false, reason: "taken" } : { name, available: true });
  }

  // ── Publishing: the signed-in publisher's games ──
  if (part[0] !== "v1" || part[1] !== "games") throw new Refusal(404, "not_found", "No route");
  const user = signedIn();
  if (!part[2] && method === "POST") {
    const key = request.headers.get("idempotency-key");
    if (!key) throw new Refusal(400, "validation_failed", "Idempotency-Key header is required");
    const about = await body<{ title?: string; description?: string; remixedFrom?: { gameId?: string; deploymentId?: string } }>(request);
    const title = String(about.title ?? "").trim();
    if (!title) throw new Refusal(400, "validation_failed", "title must not be empty");
    const from = about.remixedFrom;
    if (from && !(ID.test(String(from.gameId)) && ID.test(String(from.deploymentId)))) throw new Refusal(400, "validation_failed", "remixedFrom names a game and one of its versions");
    const again = await one(db.from("games").select("*").eq("publisher_id", user).eq("creation_key", key).maybeSingle());
    if (again) return json(201, await shownGame(db, again));
    // The database checks that the origin may be remixed and records the lineage.
    const game = await one(
      db
        .from("games")
        .insert({ publisher_id: user, title, description: String(about.description ?? "").trim(), creation_key: key, ...(from ? { remixed_from_game: from.gameId, remixed_from_deployment: from.deploymentId } : {}) })
        .select("*")
        .single(),
    );
    return json(201, await shownGame(db, game));
  }
  const game = await one(db.from("games").select("*").eq("id", part[2]!).eq("publisher_id", user).maybeSingle());
  if (!game) throw new Refusal(404, "not_found", "Game not found");
  const sub = part[3];
  if (!sub && method === "GET") return json(200, await shownGame(db, game));
  if (!sub && method === "PUT") {
    const about = await body<{ title?: string; description?: string; remixPolicy?: string; license?: string }>(request);
    const title = String(about.title ?? "").trim();
    if (!title) throw new Refusal(400, "validation_failed", "title must not be empty");
    if (about.remixPolicy !== undefined && about.remixPolicy !== "off" && about.remixPolicy !== "remix") throw new Refusal(400, "validation_failed", "remixPolicy is off or remix");
    if (about.license !== undefined && !LICENSES.has(about.license)) throw new Refusal(400, "validation_failed", `license is one of ${[...LICENSES].join(", ")}`);
    const changes = { title, description: String(about.description ?? "").trim(), ...(about.remixPolicy ? { remix_policy: about.remixPolicy } : {}), ...(about.license ? { license: about.license } : {}) };
    const updated = await one(db.from("games").update(changes).eq("id", game.id).select("*").single());
    return json(200, await shownGame(db, updated));
  }
  if (!sub && method === "DELETE") {
    const files = await db.storage.from("games").list(game.id, { limit: 1000 });
    const paths = (files.data ?? []).map((file) => `${game.id}/${file.name}`);
    const covers = await db.storage.from("games").list(`${game.id}/covers`, { limit: 1000 });
    paths.push(...(covers.data ?? []).map((file) => `${game.id}/covers/${file.name}`));
    if (paths.length) await db.storage.from("games").remove(paths);
    const sources = await db.storage.from("game-sources").list(game.id, { limit: 1000 });
    if (sources.data?.length) await db.storage.from("game-sources").remove(sources.data.map((file) => `${game.id}/${file.name}`));
    await one(db.from("games").delete().eq("id", game.id));
    await Promise.all([dropSite(`sites/${game.id}/`), dropSite(`sources/${game.id}/`)]);
    return json(204);
  }
  if (sub === "name" && method === "PUT") {
    const name = String((await body<{ name?: string }>(request)).name ?? "").trim().toLowerCase();
    const problem = nameProblem(name);
    if (problem === "invalid") throw new Refusal(400, "name_invalid", "Use 3 to 32 lowercase letters, digits and hyphens, starting and ending with a letter or digit.");
    if (problem) throw new Refusal(400, "name_reserved", "This name is reserved.");
    if (!game.current_deployment_id) throw new Refusal(409, "conflict", "Publish the game before naming it.");
    const holder = await nameHolder(db, name);
    if (holder && holder !== game.id) throw new Refusal(409, "name_taken", "Another game has this name.");
    // The name it had keeps leading to it until the next rename.
    await one(db.from("game_old_names").delete().eq("game_id", game.id));
    if (game.name && game.name !== name) await one(db.from("game_old_names").insert({ name: game.name, game_id: game.id }));
    const updated = await one(db.from("games").update({ name }).eq("id", game.id).select("*").single());
    return json(200, await shownGame(db, updated));
  }
  if (sub === "site" && method === "PUT") {
    const online = (await body<{ online?: unknown }>(request)).online;
    if (typeof online !== "boolean") throw new Refusal(400, "validation_failed", "online is true or false");
    const updated = await one(db.from("games").update({ site_offline: !online }).eq("id", game.id).select("*").single());
    return json(200, await shownGame(db, updated));
  }
  if (sub === "listing" && method === "PUT") {
    const status = (await body<{ status?: string }>(request)).status;
    if (status !== "listed" && status !== "unlisted") throw new Refusal(400, "validation_failed", "status is listed or unlisted");
    if (!game.current_deployment_id) throw new Refusal(409, "conflict", "Game must be published before it can be listed");
    await one(db.from("games").update({ listed: status === "listed" }).eq("id", game.id));
    return json(200, { status });
  }
  if (sub === "versions" && method === "POST") {
    if (!R2 || !UPLOAD_SECRET) throw new Refusal(503, "unavailable", "Publishing is off on this cloud.");
    const about = await body<VersionFiles>(request);
    const listing = await listingOf(about.files);
    const source = sourceOf(about.source);
    if (!part[4]) {
      // The same files again are the same version.
      let version = await one(db.from("game_deployments").select("*").eq("game_id", game.id).eq("artifact_sha256", listing.sha256).maybeSingle());
      if (!version)
        version = await one(db.from("game_deployments").insert({ game_id: game.id, publisher_id: user, artifact_sha256: listing.sha256, artifact_bytes: listing.bytes, files_in_r2: true }).select("*").single());
      const ticket = await signTicket({ game: game.id, version: version.id, expires: Math.floor(Date.now() / 1000) + UPLOAD_SECONDS }, UPLOAD_SECRET);
      return json(201, { versionId: version.id, uploadUrl: `https://upload.${SITES_DOMAIN}`, ticket });
    }
    if (part[5] !== "publish" || !ID.test(part[4])) throw new Refusal(404, "not_found", "No route");
    const version = await one(db.from("game_deployments").select("*").eq("id", part[4]).eq("game_id", game.id).eq("files_in_r2", true).maybeSingle());
    if (!version) throw new Refusal(404, "not_found", "No such version");
    if (version.artifact_sha256 !== listing.sha256) throw new Refusal(400, "validation_failed", "These aren't the files the version was made for.");
    const folder = `sites/${game.id}/${version.id}/`;
    const there = await listR2(folder);
    const missing = listing.files.filter((file) => there.get(folder + file.path) !== file.bytes);
    if (missing.length || there.size !== listing.files.length)
      throw new Refusal(409, "incomplete", missing.length ? `${missing.length} of the game's files didn't arrive whole, such as ${missing[0]!.path}. Publish again.` : "The upload holds files the game doesn't have.");
    if (source && (await listR2(`sources/${game.id}/${version.id}.zip`)).get(`sources/${game.id}/${version.id}.zip`) !== source.bytes)
      throw new Refusal(409, "incomplete", "The project's files for remixes didn't arrive whole. Publish again.");
    // The cover goes where the community's cards read it.
    const coverBytes = there.get(folder + COVER_PATH);
    if (coverBytes && coverBytes <= MAX_COVER_BYTES) {
      const cover = await R2.client.fetch(r2Url(folder + COVER_PATH));
      const kept = cover.ok ? await db.storage.from("games").upload(`${game.id}/covers/${version.id}.webp`, new Uint8Array(await cover.arrayBuffer()), { contentType: "image/webp", upsert: true }) : { error: { message: `R2 answered ${cover.status}` } };
      // The game is published without it; the log says why.
      if (kept.error) console.warn(`cloud: cover not kept for ${game.id}/${version.id}: ${kept.error.message}`);
    }
    const notes = String(about.notes ?? "").trim().slice(0, 2000);
    const built = builtWithOf(about.builtWith);
    const changes = { ...(source ? { source_sha256: source.sha256, source_bytes: source.bytes } : {}), ...(notes ? { notes } : {}), ...(built ? { built_with: built } : {}) };
    if (Object.keys(changes).length) await one(db.from("game_deployments").update(changes).eq("id", version.id).select("id").single());
    return json(201, await makeCurrent(db, game, version));
  }
  // compat: since 0.1.2, remove from 0.3.0 and 2027-06-30. OpenStage 0.1.1 and older send the game as a zip.
  if (sub === "deployments" && method === "POST") {
    const form = await request.formData().catch(() => undefined);
    const metadata = JSON.parse(String(form?.get("metadata") ?? "{}")) as { artifactSha256?: string; artifactBytes?: number; sourceSha256?: string; sourceBytes?: number; notes?: string; builtWith?: unknown };
    const notes = String(metadata.notes ?? "").trim().slice(0, 2000);
    const built = builtWithOf(metadata.builtWith);
    const artifact = form?.get("artifact");
    if (!(artifact instanceof File)) throw new Refusal(400, "validation_failed", "artifact (a zip) is required");
    if (artifact.size > MAX_ARTIFACT_BYTES) throw new Refusal(413, "too_large", "A shared game is at most 50 MB.");
    const zip = new Uint8Array(await artifact.arrayBuffer());
    const sha256 = await sha256Of(zip);
    if (sha256 !== metadata.artifactSha256 || zip.length !== metadata.artifactBytes)
      throw new Refusal(400, "validation_failed", "Artifact digest or byte length does not match metadata");
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(zip, { filter: (file) => file.name === COVER_PATH || file.name === "index.html" });
    } catch {
      throw new Refusal(400, "validation_failed", "The artifact isn't a zip.");
    }
    if (!files["index.html"]) throw new Refusal(400, "validation_failed", "The game needs an index.html at the top of its zip.");
    // The same zip again is the same version.
    let deployment = await one(db.from("game_deployments").select("*").eq("game_id", game.id).eq("artifact_sha256", sha256).maybeSingle());
    if (!deployment) {
      deployment = await one(db.from("game_deployments").insert({ game_id: game.id, publisher_id: user, artifact_sha256: sha256, artifact_bytes: zip.length, built_with: built }).select("*").single());
      const stored = await db.storage.from("games").upload(`${game.id}/${deployment.id}.zip`, zip, { contentType: "application/zip", upsert: false });
      if (stored.error) {
        await db.from("game_deployments").delete().eq("id", deployment.id);
        throw new Refusal(502, "storage_failed", `Couldn't keep the game: ${stored.error.message}`);
      }
    }
    // The cover the zip carries, kept once per version: also when the same zip comes again after keeping it failed.
    const cover = files[COVER_PATH];
    if (cover) {
      const kept = await db.storage.from("games").list(`${game.id}/covers`, { search: `${deployment.id}.webp`, limit: 1 });
      if (!kept.data?.length) {
        const stored = await db.storage.from("games").upload(`${game.id}/covers/${deployment.id}.webp`, cover, { contentType: "image/webp", upsert: true });
        // The game is published without it; the log says why.
        if (stored.error) console.warn(`cloud: cover not kept for ${game.id}/${deployment.id}: ${stored.error.message}`);
      }
    }
    // The project's files, for remixes: checked as the build is, kept once per version.
    const source = form?.get("source");
    if (source instanceof File) {
      if (source.size > MAX_ARTIFACT_BYTES) throw new Refusal(413, "too_large", "A project's files are at most 50 MB to remix.");
      const bytes = new Uint8Array(await source.arrayBuffer());
      const digest = await sha256Of(bytes);
      if (digest !== metadata.sourceSha256 || bytes.length !== metadata.sourceBytes) throw new Refusal(400, "validation_failed", "Source digest or byte length does not match metadata");
      if (deployment.source_sha256 !== digest) {
        const stored = await db.storage.from("game-sources").upload(`${game.id}/${deployment.id}.zip`, bytes, { contentType: "application/zip", upsert: true });
        if (stored.error) throw new Refusal(502, "storage_failed", `Couldn't keep the project's files: ${stored.error.message}`);
        deployment = await one(db.from("game_deployments").update({ source_sha256: digest, source_bytes: bytes.length, notes }).eq("id", deployment.id).select("*").single());
      }
    } else if (notes && notes !== deployment.notes) {
      deployment = await one(db.from("game_deployments").update({ notes }).eq("id", deployment.id).select("*").single());
    }
    // The same version published again, from more chats, says so.
    if (built && JSON.stringify(built) !== JSON.stringify(deployment.built_with ?? null)) {
      deployment = await one(db.from("game_deployments").update({ built_with: built }).eq("id", deployment.id).select("*").single());
    }
    // Its own address: the files go online before the version becomes the current one.
    await keepSite(game.id, deployment.id, zip);
    return json(201, await makeCurrent(db, game, deployment));
  }
  throw new Refusal(404, "not_found", "No route");
}

// ── Helpers ──

interface VersionFiles {
  files?: unknown;
  source?: unknown;
  notes?: string;
  builtWith?: unknown;
}

const SHA256 = /^[0-9a-f]{64}$/;

/** A version's files as its publisher lists them, checked, with the digest that names the version. */
async function listingOf(value: unknown): Promise<{ files: { path: string; bytes: number }[]; bytes: number; sha256: string }> {
  if (!Array.isArray(value) || !value.length) throw new Refusal(400, "validation_failed", "files lists the game's files");
  if (value.length > MAX_GAME_FILES) throw new Refusal(413, "too_large", `A shared game has at most ${MAX_GAME_FILES} files.`);
  const files = value.map((each) => {
    const { path, bytes, sha256 } = (each ?? {}) as { path?: unknown; bytes?: unknown; sha256?: unknown };
    const good = typeof path === "string" && path.length <= 800 && !/[\0\\]/.test(path) && path.split("/").every((name) => name && name !== "." && name !== "..");
    if (!good || !Number.isSafeInteger(bytes) || (bytes as number) < 0 || !SHA256.test(String(sha256))) throw new Refusal(400, "validation_failed", "Each file has a path in the game, its bytes and its sha256");
    return { path: path as string, bytes: bytes as number, sha256: String(sha256) };
  });
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (new Set(files.map((file) => file.path)).size !== files.length) throw new Refusal(400, "validation_failed", "A file is listed twice");
  if (!files.some((file) => file.path === "index.html" && file.bytes)) throw new Refusal(400, "validation_failed", "The game needs an index.html at its top.");
  const bytes = files.reduce((total, file) => total + file.bytes, 0);
  if (bytes > MAX_GAME_BYTES) throw new Refusal(413, "too_large", `A shared game is at most ${MAX_GAME_BYTES / 1024 / 1024} MB.`);
  return { files, bytes, sha256: await sha256Of(new TextEncoder().encode(JSON.stringify(files.map((file) => [file.path, file.bytes, file.sha256])))) };
}

function sourceOf(value: unknown): { bytes: number; sha256: string } | undefined {
  if (value === undefined || value === null) return undefined;
  const { bytes, sha256 } = value as { bytes?: unknown; sha256?: unknown };
  if (!Number.isSafeInteger(bytes) || (bytes as number) <= 0 || !SHA256.test(String(sha256))) throw new Refusal(400, "validation_failed", "source has its bytes and its sha256");
  if ((bytes as number) > MAX_GAME_BYTES) throw new Refusal(413, "too_large", `A project's files are at most ${MAX_GAME_BYTES / 1024 / 1024} MB to remix.`);
  return { bytes: bytes as number, sha256: String(sha256) };
}

/** Makes a version, whose files are in place, the one the game is at; a game gets a name from its title the first time. */
async function makeCurrent(db: SupabaseClient, game: Row, version: Row) {
  const name = game.name ?? (R2 ? await freeName(db, String(game.title), game.id) : undefined);
  const updated = await one(db.from("games").update({ current_deployment_id: version.id, ...(name && !game.name ? { name } : {}) }).eq("id", game.id).select("*").single());
  // The version before stays a while, for visitors whose address still names it (the Worker keeps that 30 s);
  // older ones go.
  await dropOldSites(game.id, [version.id, game.current_deployment_id]);
  return { game: await shownGame(db, updated), deployment: { id: version.id, gameId: game.id, publishedAt: version.published_at } };
}

/** A short-lived link to a version's project files. */
async function sourceLink(db: SupabaseClient, gameId: string, versionId: string): Promise<string> {
  const version = await one(db.from("game_deployments").select("files_in_r2").eq("id", versionId).single());
  if (version.files_in_r2 && R2) {
    const signed = await R2.client.sign(`${r2Url(`sources/${gameId}/${versionId}.zip`)}?X-Amz-Expires=${SOURCE_LINK_SECONDS}`, { method: "GET", aws: { signQuery: true } });
    return signed.url;
  }
  const link = await db.storage.from("game-sources").createSignedUrl(`${gameId}/${versionId}.zip`, SOURCE_LINK_SECONDS);
  if (link.error || !link.data) throw new Refusal(502, "storage_failed", "The game's files aren't in the cloud. Try again later.");
  return link.data.signedUrl;
}

async function sha256Of(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function body<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new Refusal(400, "validation_failed", "Send JSON.");
  }
}

/** One row (or null) from a query, turning a refusal by the database into the API's own error. */
async function one(query: PromiseLike<{ data: any; error: any }>): Promise<Row> {
  const { data, error } = await query;
  if (error) throw databaseRefusal(error);
  return data;
}

async function many(query: PromiseLike<{ data: any; error: any }>): Promise<Row[]> {
  return ((await one(query)) as unknown as Row[] | null) ?? [];
}

function databaseRefusal(error: { code?: string; message?: string }): Refusal {
  if (error.code === "42501") return new Refusal(403, "forbidden", "That isn't yours to change.");
  if (error.code === "23505") return new Refusal(409, "conflict", "That already exists.");
  if (error.code === "23514" || error.code === "22023" || error.code === "23503") return new Refusal(409, "conflict", error.message ?? "Not allowed.");
  return new Refusal(500, "database", error.message ?? "The database failed.");
}

function nameProblem(name: string): "invalid" | "reserved" | undefined {
  if (!NAME.test(name)) return "invalid";
  return RESERVED_NAMES.has(name) ? "reserved" : undefined;
}

/** The game holding a name, now or as one it had. Uses the public view of games, so names of others' unlisted ones count. */
async function nameHolder(db: SupabaseClient, name: string): Promise<string | undefined> {
  const { data } = await db.rpc("game_name_holder", { p_name: name });
  return (data as string | null) ?? undefined;
}

async function listedGame(db: SupabaseClient, id: string): Promise<Row> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Refusal(404, "not_found", "No such game");
  const game = await one(db.from("games").select("*").eq("id", id).eq("listed", true).not("current_deployment_id", "is", null).maybeSingle());
  if (!game) throw new Refusal(404, "not_found", "No such game");
  return game;
}

async function profiles(db: SupabaseClient, ids: string[]): Promise<Map<string, { id: string; displayName: string; avatarUrl?: string }>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const rows = await many(db.from("profiles").select("id, display_name, avatar_url").in("id", unique));
  return new Map(rows.map((row) => [row.id, { id: row.id, displayName: row.display_name, ...(row.avatar_url ? { avatarUrl: row.avatar_url } : {}) }]));
}

function comment(row: Row, authors: Map<string, { id: string; displayName: string }>) {
  return { id: row.id, body: row.body, createdAt: row.created_at, author: authors.get(row.author_id) ?? { id: row.author_id, displayName: "" } };
}

/** The agents and models a version was made with, as the engine read them from the publisher's chats; null for none. */
function builtWithOf(value: unknown): { agent: string; model?: string }[] | null {
  if (!Array.isArray(value)) return null;
  const text = (each: unknown, most: number) => (typeof each === "string" ? each.trim().slice(0, most) : "");
  const pairs = value.flatMap((each) => {
    const agent = text((each as { agent?: unknown } | null)?.agent, 40);
    const model = text((each as { model?: unknown } | null)?.model, 80);
    return agent ? [{ agent, ...(model ? { model } : {}) }] : [];
  });
  return pairs.length ? pairs.slice(0, 8) : null;
}

/** The bare game: its files at the sites Worker, or the zip OpenStage plays for a version published as one. */
function play(game: Row, inR2: boolean) {
  if (!game.current_deployment_id) return { playUrl: "" };
  const zip = publicUrl(`${game.id}/${game.current_deployment_id}.zip`);
  const bare = inR2 ? { playUrl: `https://play.${SITES_DOMAIN}/${game.id}/${game.current_deployment_id}/` } : { playUrl: zip, bundleUrl: zip };
  // Its own address, while it is online there.
  const site = R2 && game.name && !game.site_offline ? { pageUrl: `https://${game.name}.${SITES_DOMAIN}` } : {};
  return { ...bare, deploymentId: game.current_deployment_id, ...site, ...(R2 ? { siteOnline: !game.site_offline } : {}) };
}

async function shownGame(db: SupabaseClient, game: Row) {
  const version = game.current_deployment_id ? await one(db.from("game_deployments").select("files_in_r2").eq("id", game.current_deployment_id).maybeSingle()) : null;
  return { id: game.id, publisherId: game.publisher_id, title: game.title, description: game.description, name: game.name ?? game.id, ...play(game, !!version?.files_in_r2), currentDeploymentId: game.current_deployment_id, ...remixOf(game) };
}

/** What a game says about remixing: whether others may, under which license, and where it came from. */
function remixOf(game: Row) {
  return {
    remixPolicy: game.remix_policy ?? "off",
    license: game.license ?? "all-rights-reserved",
    ...(Array.isArray(game.lineage) && game.lineage.length ? { remixedFrom: { ...game.lineage[0], available: !!game.remixed_from_game }, lineage: game.lineage } : {}),
  };
}

/** Games as the community shows them: author, version, cover and, with metrics, views, likes and comments. */
async function communityGames(db: SupabaseClient, games: Row[], me: string | undefined, metrics: boolean) {
  const ids = games.map((game) => game.id);
  const authors = await profiles(db, games.map((game) => game.publisher_id));
  const deployments = ids.length ? await many(db.from("game_deployments").select("id, published_at, source_sha256, notes, built_with, files_in_r2").in("id", games.map((game) => game.current_deployment_id).filter(Boolean))) : [];
  const published = new Map(deployments.map((row) => [row.id, row.published_at]));
  const withSource = new Set(deployments.filter((row) => row.source_sha256).map((row) => row.id));
  const notes = new Map(deployments.filter((row) => row.notes).map((row) => [row.id, row.notes as string]));
  const built = new Map(deployments.filter((row) => Array.isArray(row.built_with) && row.built_with.length).map((row) => [row.id, row.built_with]));
  const inR2 = new Set(deployments.filter((row) => row.files_in_r2).map((row) => row.id));
  const remixes = new Map<string, { remixes: number; started: number }>();
  if (ids.length) for (const row of await many(db.rpc("game_remix_counts", { p_games: ids }))) remixes.set(row.game_id, { remixes: Number(row.remixes), started: Number(row.started) });
  const covers = new Set<string>();
  await Promise.all(
    games.map(async (game) => {
      const { data } = await db.storage.from("games").list(`${game.id}/covers`, { search: `${game.current_deployment_id}.webp`, limit: 1 });
      if (data?.length) covers.add(game.id);
    }),
  );
  const likes = new Map<string, number>();
  const comments = new Map<string, number>();
  const mine = new Set<string>();
  if (metrics && ids.length) {
    for (const row of await many(db.from("game_likes").select("game_id, user_id").in("game_id", ids))) {
      likes.set(row.game_id, (likes.get(row.game_id) ?? 0) + 1);
      if (row.user_id === me) mine.add(row.game_id);
    }
    for (const row of await many(db.from("game_comments").select("game_id").in("game_id", ids))) comments.set(row.game_id, (comments.get(row.game_id) ?? 0) + 1);
  }
  return games.map((game) => ({
    id: game.id,
    title: game.title,
    description: game.description,
    ...(game.name ? { name: game.name } : {}),
    ...play(game, inR2.has(game.current_deployment_id)),
    ...(covers.has(game.id) ? { coverUrl: publicUrl(`${game.id}/covers/${game.current_deployment_id}.webp`) } : {}),
    publishedAt: published.get(game.current_deployment_id) ?? game.updated_at,
    ...(game.first_listed_at ? { firstListedAt: game.first_listed_at } : {}),
    author: authors.get(game.publisher_id) ?? { id: game.publisher_id, displayName: "" },
    ...remixOf(game),
    remixable: game.remix_policy === "remix" && withSource.has(game.current_deployment_id),
    remixCount: remixes.get(game.id)?.remixes ?? 0,
    remixStarts: remixes.get(game.id)?.started ?? 0,
    ...(notes.has(game.current_deployment_id) ? { versionNotes: notes.get(game.current_deployment_id) } : {}),
    ...(built.has(game.current_deployment_id) ? { builtWith: built.get(game.current_deployment_id) } : {}),
    stats: metrics
      ? { viewCount: Number(game.view_count), likeCount: likes.get(game.id) ?? 0, commentCount: comments.get(game.id) ?? 0, ...(me ? { liked: mine.has(game.id) } : {}) }
      : { viewCount: Number(game.view_count), likeCount: likes.get(game.id) ?? 0 },
  }));
}

/** Puts a version's files in R2 (once: a version already there is left as it is). */
async function keepSite(gameId: string, deploymentId: string, zip: Uint8Array): Promise<void> {
  if (!R2) return;
  const folder = `sites/${gameId}/${deploymentId}/`;
  const there = await R2.client.fetch(`${R2.base}/${folder}index.html`, { method: "HEAD" });
  if (there.ok) return;
  const files = Object.entries(unzipSync(zip)).filter(([path]) => !path.endsWith("/") && !path.split("/").some((part) => part === ".." || part === ""));
  const rest = files.filter(([path]) => path !== "index.html");
  for (let at = 0; at < rest.length; at += R2_AT_ONCE) {
    await Promise.all(
      rest.slice(at, at + R2_AT_ONCE).map(async ([path, bytes]) => {
        const put = await R2.client.fetch(r2Url(folder + path), { method: "PUT", body: bytes });
        if (!put.ok) throw new Refusal(502, "storage_failed", `Couldn't put the game's files online (${put.status}).`);
      }),
    );
  }
  // index.html, checked above, marks a version complete: it goes last, once every other file is there.
  const index = files.find(([path]) => path === "index.html")!;
  const put = await R2.client.fetch(`${R2.base}/${folder}index.html`, { method: "PUT", body: index[1] });
  if (!put.ok) throw new Refusal(502, "storage_failed", `Couldn't put the game's files online (${put.status}).`);
}

const r2Url = (key: string) => `${R2!.base}/${key.split("/").map(encodeURIComponent).join("/")}`;

const fromXml = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code))).replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16))).replace(/&amp;/g, "&");

/** What R2 holds under a prefix: each key and its size. */
async function listR2(prefix: string): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  let after = "";
  for (;;) {
    const listed = await R2!.client.fetch(`${R2!.base}?list-type=2&max-keys=1000&prefix=${encodeURIComponent(prefix)}${after ? `&start-after=${encodeURIComponent(after)}` : ""}`);
    if (!listed.ok) throw new Refusal(502, "storage_failed", `Couldn't look at the game's files (${listed.status}).`);
    const text = await listed.text();
    for (const [, entry] of text.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      after = fromXml(/<Key>([^<]*)<\/Key>/.exec(entry!)?.[1] ?? "");
      found.set(after, Number(/<Size>(\d+)<\/Size>/.exec(entry!)?.[1] ?? -1));
    }
    if (!/<IsTruncated>true<\/IsTruncated>/.test(text)) return found;
  }
}

/** Removes a game's versions in R2 other than `keep`, with their project files. */
async function dropOldSites(gameId: string, keep: (string | null)[]): Promise<void> {
  if (!R2) return;
  const sources = await listR2(`sources/${gameId}/`).catch(() => new Map<string, number>());
  for (const key of sources.keys()) if (!keep.some((id) => id && key.endsWith(`/${id}.zip`))) await R2.client.fetch(r2Url(key), { method: "DELETE" });
  const listed = await R2.client.fetch(`${R2.base}?list-type=2&delimiter=/&prefix=${encodeURIComponent(`sites/${gameId}/`)}`);
  if (!listed.ok) return console.warn(`cloud: couldn't list ${gameId}'s versions in R2 (${listed.status})`);
  const folders = [...(await listed.text()).matchAll(/<CommonPrefixes>\s*<Prefix>(sites\/[^<]+\/[^<]+\/)<\/Prefix>/g)].map((match) => match[1]!);
  for (const folder of folders) if (!keep.some((id) => id && folder.endsWith(`/${id}/`))) await dropSite(folder);
}

/** Removes what R2 holds under a prefix: a game's old version, or all of a deleted game. */
async function dropSite(prefix: string): Promise<void> {
  if (!R2) return;
  const keys = [...(await listR2(prefix).catch((cause) => (console.warn(`cloud: ${prefix} stays in R2: ${cause.message}`), new Map<string, number>()))).keys()];
  for (let at = 0; at < keys.length; at += R2_AT_ONCE) await Promise.all(keys.slice(at, at + R2_AT_ONCE).map((key) => R2.client.fetch(r2Url(key), { method: "DELETE" })));
}

/** A name for a game's address from its title, free and allowed: "Ninja Run!" → ninja-run, then ninja-run-2… */
async function freeName(db: SupabaseClient, title: string, gameId: string): Promise<string> {
  const base = title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28).replace(/-+$/, "");
  const start = base.length >= 3 ? base : `game-${gameId.slice(0, 8)}`;
  for (let number = 1; number < 100; number++) {
    const name = number === 1 ? start : `${start.slice(0, 28)}-${number}`;
    if (nameProblem(name)) continue;
    const holder = await nameHolder(db, name);
    if (!holder || holder === gameId) return name;
  }
  return `game-${gameId.slice(0, 8)}`;
}
