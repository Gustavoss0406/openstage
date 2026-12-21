// OpenStage's game sites (docs/decisions.md, "Each game at its own address"): one Cloudflare Worker, on the route
// *.openstage.space/*, serves every published game at https://<name>.openstage.space from the private R2 bucket.
// It asks the database (game_site, a public function) which version a name serves now, and reads only that version's
// folder: sites/<game id>/<version id>/<path>. It never writes; the cloud function puts each version there when it is
// published (supabase/functions/cloud). The bucket itself has no public address.

/** The part of R2's object this Worker uses. */
export interface SiteObject {
  body: ReadableStream | null;
  etag: string;
  size: number;
  range?: { offset?: number; length?: number };
  httpMetadata?: { contentType?: string };
}
/** The part of the R2 binding this Worker uses. */
export interface SiteBucket {
  get(key: string, options?: { range?: Headers }): Promise<SiteObject | null>;
}
export interface Env {
  /** The R2 bucket of published games (openstage-published-games), bound read-only by use. */
  SITES: SiteBucket;
  /** The Supabase project and its public (publishable) key: game_site answers anyone. */
  SUPABASE_URL: string;
  SUPABASE_KEY: string;
  /** openstage.space */
  DOMAIN: string;
  /** Where a visitor who finds no game here is sent to look. */
  COMMUNITY_URL?: string;
}

/** A game's name, as the database allows it; also a valid DNS label. */
const NAME = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
/** How long which version a name serves is kept at the edge: an update or taking a game offline shows within it. */
export const RESOLVE_SECONDS = 30;

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  bin: "application/octet-stream",
  obj: "text/plain; charset=utf-8",
  mtl: "text/plain; charset=utf-8",
  fbx: "application/octet-stream",
  ktx2: "image/ktx2",
  hdr: "image/vnd.radiance",
  exr: "image/x-exr",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  mp4: "video/mp4",
  webm: "video/webm",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  wasm: "application/wasm",
  pck: "application/octet-stream",
  data: "application/octet-stream",
};

/** Headers every answer carries. */
const SAFE = { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" };

/** The edge cache Workers give as caches.default (absent where this runs outside Cloudflare). */
interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

interface Site {
  game: string;
  deployment: string;
  name: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const domain = env.DOMAIN.toLowerCase();
    const host = url.hostname.toLowerCase();
    if (!host.endsWith(`.${domain}`)) return page(404, "No game here", "This address isn't one of OpenStage's games.", env);
    const label = host.slice(0, -(domain.length + 1));
    if (!NAME.test(label)) return page(404, "No game here", "No game is published at this address.", env);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Only GET and HEAD.", { status: 405, headers: { ...SAFE, allow: "GET, HEAD" } });
    let site: Site | undefined;
    try {
      site = await resolve(label, env);
    } catch {
      return page(503, "Try again soon", "OpenStage couldn't look this game up just now.", env, { "retry-after": "30" });
    }
    if (!site) return page(404, "No game here", "No game is published at this address, or its creator took it offline.", env);
    // A name the game had leads to the one it has.
    if (site.name !== label) return new Response(null, { status: 301, headers: { ...SAFE, location: `https://${site.name}.${domain}${url.pathname}${url.search}` } });
    const path = filePath(url.pathname);
    if (path === undefined) return page(400, "Not a file", "That path can't name a file of this game.", env);
    const folder = `sites/${site.game}/${site.deployment}/`;
    const range = request.headers.has("range") ? { range: request.headers } : {};
    let found = path;
    let object = await env.SITES.get(folder + found, range);
    // A folder's own page: /levels → /levels/index.html.
    if (!object && !path.endsWith("index.html") && !/\.[a-z0-9]+$/i.test(path)) object = await env.SITES.get(folder + (found = `${path}/index.html`), range);
    if (!object) return page(404, "Not in this game", "This game has no such file.", env);
    return served(request, found, site, object);
  },
};

/** The file a path names in a game's folder; undefined for one that could leave it. */
export function filePath(pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return undefined;
  const parts = decoded.split("/").filter(Boolean);
  if (parts.some((part) => part === "." || part === "..")) return undefined;
  const path = parts.join("/");
  return !path || decoded.endsWith("/") ? (path ? `${path}/index.html` : "index.html") : path;
}

/** Which version a name serves: from the edge's cache for RESOLVE_SECONDS, else from the database. */
async function resolve(label: string, env: Env): Promise<Site | undefined> {
  const cache = (globalThis as { caches?: { default?: EdgeCache } }).caches?.default;
  const key = new Request(`https://sites.internal/resolve/${label}`);
  const cached = await cache?.match(key);
  if (cached) return ((await cached.json()) as { site: Site | null }).site ?? undefined;
  const answer = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/game_site`, {
    method: "POST",
    headers: { apikey: env.SUPABASE_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ p_name: label }),
  });
  if (!answer.ok) throw new Error(`game_site answered ${answer.status}`);
  const rows = (await answer.json()) as { game_id: string; deployment_id: string; name: string }[];
  const row = rows[0];
  const site = row ? { game: row.game_id, deployment: row.deployment_id, name: row.name } : null;
  await cache?.put(key, new Response(JSON.stringify({ site }), { headers: { "content-type": "application/json", "cache-control": `max-age=${RESOLVE_SECONDS}` } }));
  return site ?? undefined;
}

/**
 * A file of the game. Its address stays the same across versions, so browsers keep it only while it is the same:
 * they ask again each time and get 304 until a new version (its id is in the ETag) is published.
 */
function served(request: Request, path: string, site: Site, object: SiteObject): Response {
  const etag = `"${site.deployment}-${object.etag}"`;
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  const headers: Record<string, string> = {
    ...SAFE,
    "content-type": TYPES[extension] ?? object.httpMetadata?.contentType ?? "application/octet-stream",
    "cache-control": "public, max-age=0, must-revalidate",
    etag,
    "accept-ranges": "bytes",
  };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  const body = request.method === "HEAD" ? null : object.body;
  if (object.range && request.headers.has("range")) {
    const offset = object.range.offset ?? 0;
    const length = object.range.length ?? object.size - offset;
    return new Response(body, { status: 206, headers: { ...headers, "content-range": `bytes ${offset}-${offset + length - 1}/${object.size}`, "content-length": String(length) } });
  }
  return new Response(body, { status: 200, headers: { ...headers, "content-length": String(object.size) } });
}

const escape = (text: string) => text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!);

/** A small page for what isn't a game's file. */
function page(status: number, title: string, text: string, env: Env, extra: Record<string, string> = {}): Response {
  const community = env.COMMUNITY_URL ? `<p><a href="${escape(env.COMMUNITY_URL)}">Find games in OpenStage's community</a></p>` : "";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · OpenStage</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#101014;color:#e8e8ee}main{max-width:28rem;padding:2rem;text-align:center}a{color:#8fb4ff}</style></head><body><main><h1>${escape(title)}</h1><p>${escape(text)}</p>${community}</main></body></html>`;
  return new Response(html, { status, headers: { ...SAFE, ...extra, "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
