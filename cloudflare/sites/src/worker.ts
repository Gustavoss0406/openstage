// OpenStage's game sites (docs/decisions.md, "Each game at its own address"): one Cloudflare Worker, on the route
// *.openstage.space/*, serves every published game at https://<name>.openstage.space from the private R2 bucket.
// It asks the database (game_site, a public function) which version a name serves now, and reads only that version's
// folder: sites/<game id>/<version id>/<path>. The bucket itself has no public address.
//
// Two names are the cloud's own, not games: upload.openstage.space takes a version's files from its publisher's
// OpenStage, with the ticket the cloud function gave for that version alone, and play.openstage.space/<game>/<version>/
// is the version in play now, for the community inside OpenStage (docs/decisions.md, "Published games go straight to
// R2"). Everything else only reads.
import { readTicket } from "../../../supabase/functions/_shared/upload-ticket.ts";

/** The part of R2's object this Worker uses. */
export interface SiteObject {
  body: ReadableStream | null;
  etag: string;
  size: number;
  range?: { offset?: number; length?: number };
  httpMetadata?: { contentType?: string };
}
interface PutOptions {
  /** R2 refuses the file when its SHA-256 isn't this. */
  sha256?: string;
  httpMetadata?: { contentType?: string };
}
interface UploadedPart {
  partNumber: number;
  etag: string;
}
/** The part of the R2 binding this Worker uses. */
export interface SiteBucket {
  get(key: string, options?: { range?: Headers }): Promise<SiteObject | null>;
  put(key: string, value: ReadableStream | ArrayBuffer | string, options?: PutOptions): Promise<unknown>;
  createMultipartUpload(key: string, options?: { httpMetadata?: { contentType?: string } }): Promise<{ uploadId: string }>;
  resumeMultipartUpload(key: string, uploadId: string): { uploadPart(partNumber: number, value: ReadableStream | ArrayBuffer): Promise<UploadedPart>; complete(parts: UploadedPart[]): Promise<unknown> };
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
  /** What the cloud function signs upload tickets with (supabase/functions/_shared/upload-ticket.ts); without it no uploads. */
  UPLOAD_SECRET?: string;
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
    if (label === "upload") return upload(request, url, env);
    if (label === "play") return play(request, url, env);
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
    return file(request, url.pathname, site.game, site.deployment, REVALIDATE, env);
  },
};

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** A name's files change with each version: browsers keep them only while the version is the same. */
const REVALIDATE = "public, max-age=0, must-revalidate";
/** A version's own files never change. */
const IMMUTABLE = "public, max-age=31536000, immutable";

/** A file of one version's folder, or a page that says there is none. */
async function file(request: Request, pathname: string, game: string, version: string, cache: string, env: Env): Promise<Response> {
  const path = filePath(pathname);
  if (path === undefined) return page(400, "Not a file", "That path can't name a file of this game.", env);
  const folder = `sites/${game}/${version}/`;
  const range = request.headers.has("range") ? { range: request.headers } : {};
  let found = path;
  let object = await env.SITES.get(folder + found, range);
  // A folder's own page: /levels → /levels/index.html.
  if (!object && !path.endsWith("index.html") && !/\.[a-z0-9]+$/i.test(path)) object = await env.SITES.get(folder + (found = `${path}/index.html`), range);
  if (!object) return page(404, "Not in this game", "This game has no such file.", env);
  return served(request, found, version, object, cache);
}

/** play.<domain>/<game>/<version>/<path>: the version the game is at now, for the community's player. */
async function play(request: Request, url: URL, env: Env): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Only GET and HEAD.", { status: 405, headers: { ...SAFE, allow: "GET, HEAD" } });
  const match = new RegExp(`^/(${UUID})/(${UUID})(/.*)?$`).exec(url.pathname);
  if (!match) return page(404, "No game here", "No game is played at this address.", env);
  const [, game, version, rest] = match as unknown as [string, string, string, string | undefined];
  let now: string | undefined;
  try {
    now = await currentVersion(game, env);
  } catch {
    return page(503, "Try again soon", "OpenStage couldn't look this game up just now.", env, { "retry-after": "30" });
  }
  if (now !== version) return page(404, "No game here", "This game has a newer version, or none.", env);
  // Its page's own files are relative to it, so it needs the slash.
  if (rest === undefined) return new Response(null, { status: 301, headers: { ...SAFE, location: `${url.pathname}/${url.search}` } });
  // Every game is played at this one host, so each gets an origin of its own: the sandbox keeps one game from another's
  // storage, and its files then answer any origin, as the opaque one it runs in.
  const answer = await file(request, rest, game, version, IMMUTABLE, env);
  answer.headers.set("content-security-policy", "sandbox allow-scripts allow-pointer-lock allow-popups allow-forms allow-modals allow-downloads");
  answer.headers.set("access-control-allow-origin", "*");
  answer.headers.set("cross-origin-resource-policy", "cross-origin");
  return answer;
}

const said = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...SAFE, "content-type": "application/json", "cache-control": "no-store" } });
const refused = (status: number, message: string) => said(status, { error: { message } });

/**
 * upload.<domain>/site/<game>/<version>/<path> and /source/<game>/<version>: PUT writes a file (R2 checks
 * `x-content-sha256`). Cloudflare takes at most 100 MB a request, so a larger file goes in parts: POST ?uploads
 * starts it, PUT ?uploadId=…&partNumber=… sends each part, POST ?uploadId=… with {parts} ends it.
 */
async function upload(request: Request, url: URL, env: Env): Promise<Response> {
  const ticket = env.UPLOAD_SECRET ? await readTicket(request.headers.get("authorization"), env.UPLOAD_SECRET) : undefined;
  if (!ticket) return refused(401, "This upload's ticket is missing, wrong or expired. Publish again.");
  const match = new RegExp(`^/(site|source)/(${UUID})/(${UUID})(/.+)?$`).exec(url.pathname);
  if (!match) return refused(404, "Files go to /site/<game>/<version>/<path>.");
  const [, kind, game, version, rest] = match as unknown as [string, "site" | "source", string, string, string | undefined];
  if (game !== ticket.game || version !== ticket.version) return refused(403, "The ticket is for another version.");
  const path = kind === "site" && rest && !rest.endsWith("/") ? filePath(rest) : undefined;
  if (kind === "site" ? !path : rest) return refused(400, "That path can't name a file of this game.");
  const key = kind === "site" ? `sites/${game}/${version}/${path}` : `sources/${game}/${version}.zip`;
  const extension = key.slice(key.lastIndexOf(".") + 1).toLowerCase();
  const httpMetadata = { contentType: kind === "source" ? "application/zip" : (TYPES[extension] ?? "application/octet-stream") };
  const uploadId = url.searchParams.get("uploadId");
  try {
    if (request.method === "PUT" && !uploadId) {
      const sha256 = request.headers.get("x-content-sha256") ?? undefined;
      await env.SITES.put(key, request.body ?? "", { ...(sha256 ? { sha256 } : {}), httpMetadata });
      return said(200, {});
    }
    if (request.method === "POST" && url.searchParams.has("uploads")) return said(200, { uploadId: (await env.SITES.createMultipartUpload(key, { httpMetadata })).uploadId });
    if (request.method === "PUT" && uploadId) {
      const partNumber = Number(url.searchParams.get("partNumber"));
      if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000 || !request.body) return refused(400, "A part has a partNumber from 1 to 10,000 and its bytes.");
      return said(200, await env.SITES.resumeMultipartUpload(key, uploadId).uploadPart(partNumber, request.body));
    }
    if (request.method === "POST" && uploadId) {
      const { parts } = (await request.json()) as { parts?: UploadedPart[] };
      if (!Array.isArray(parts) || !parts.length) return refused(400, "Name the parts that make the file.");
      await env.SITES.resumeMultipartUpload(key, uploadId).complete(parts);
      return said(200, {});
    }
  } catch (cause) {
    // R2 says so when the bytes don't match the digest, or an upload id is unknown.
    return refused(400, `The file couldn't be kept: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
  return new Response("PUT or POST.", { status: 405, headers: { ...SAFE, allow: "PUT, POST" } });
}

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

/** A public function's answer: from the edge's cache for RESOLVE_SECONDS, else from the database. */
async function ask<T>(name: string, args: Record<string, string>, cacheKey: string, env: Env): Promise<T> {
  const cache = (globalThis as { caches?: { default?: EdgeCache } }).caches?.default;
  const key = new Request(`https://sites.internal/${cacheKey}`);
  const cached = await cache?.match(key);
  if (cached) return (await cached.json()) as T;
  const answer = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: env.SUPABASE_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(args),
  });
  if (!answer.ok) throw new Error(`${name} answered ${answer.status}`);
  const text = await answer.text();
  await cache?.put(key, new Response(text, { headers: { "content-type": "application/json", "cache-control": `max-age=${RESOLVE_SECONDS}` } }));
  return JSON.parse(text) as T;
}

/** Which version a name serves. */
async function resolve(label: string, env: Env): Promise<Site | undefined> {
  const [row] = await ask<{ game_id: string; deployment_id: string; name: string }[]>("game_site", { p_name: label }, `resolve/${label}`, env);
  return row ? { game: row.game_id, deployment: row.deployment_id, name: row.name } : undefined;
}

/** The version a game is at now. */
const currentVersion = async (game: string, env: Env) => (await ask<string | null>("game_current", { p_game: game }, `current/${game}`, env)) ?? undefined;

/** A file of the game, with its version in the ETag: one asked again answers 304 until a new version is published. */
function served(request: Request, path: string, version: string, object: SiteObject, cache: string): Response {
  const etag = `"${version}-${object.etag}"`;
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  const headers: Record<string, string> = {
    ...SAFE,
    "content-type": TYPES[extension] ?? object.httpMetadata?.contentType ?? "application/octet-stream",
    "cache-control": cache,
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
