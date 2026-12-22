// Playing community games published as a zip, by OpenStage 0.1.1 and older; newer ones have their own address at the
// cloud (docs/decisions.md, "Published games go straight to R2"). The cloud's storage serves no pages (Supabase serves
// HTML as text), so the engine plays the zip: `/community-play/<game>/<version>/…` downloads the
// public zip once into the home's cache, unpacks it and serves its files. Only that cloud's public `games` bucket is
// read, by ids alone. The game runs sandboxed in an origin of its own (no `allow-same-origin`), so it can't reach the
// engine's API or the person's session.
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { ENDPOINT_FILE } from "@omg/protocol";
import type { Config } from "../core/config.ts";
import { serveFile } from "../core/files.ts";
import { netFetch } from "../core/network.ts";
import type { RouteHandler } from "../core/server.ts";
import { unzip } from "../core/zip.ts";

export const PLAY_ROUTE = "community-play";
const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MAX_ZIP_BYTES = 50 * 1024 * 1024;

const storageOf = (config: Config) => {
  const url = config.get("auth.url").value?.replace(/\/+$/, "");
  return url ? `${url}/storage/v1/object/public/games/` : undefined;
};

/** The engine's own address, as it told its clients; undefined before it listens. */
function engineUrl(home: string): string | undefined {
  try {
    const { url } = JSON.parse(readFileSync(path.join(home, ENDPOINT_FILE), "utf8")) as { url?: unknown };
    return typeof url === "string" ? url.replace(/\/+$/, "") : undefined;
  } catch {
    return undefined;
  }
}

/** A version's zip in the cloud's storage becomes the engine's page for it; any other link stays as it is. */
export function playableUrl(home: string, config: Config, url: string): string {
  const storage = storageOf(config);
  const match = storage && url.startsWith(storage) ? new RegExp(`^(${ID})/(${ID})\\.zip$`).exec(url.slice(storage.length)) : null;
  const engine = match ? engineUrl(home) : undefined;
  return match && engine ? `${engine}/${PLAY_ROUTE}/${match[1]}/${match[2]}/index.html` : url;
}

export function playRoute(home: string, config: Config, fetcher: typeof fetch = netFetch): RouteHandler {
  const unpacking = new Map<string, Promise<void>>();
  const fail = (response: Parameters<RouteHandler>[1], status: number, message: string) => {
    response.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    response.end(message);
  };
  return async (url, response, request) => {
    const match = new RegExp(`^/${PLAY_ROUTE}/(${ID})/(${ID})(/.*)$`).exec(url.pathname);
    const storage = storageOf(config);
    if (!match || !storage) return fail(response, 404, "Not found");
    const [, game, version, rest] = match as unknown as [string, string, string, string];
    const folder = path.join(home, "cache", "community", version);
    if (!(await stat(path.join(folder, "index.html")).then(() => true, () => false))) {
      let work = unpacking.get(version);
      if (!work) {
        work = (async () => {
          const got = await fetcher(`${storage}${game}/${version}.zip`, { signal: AbortSignal.timeout(120_000) });
          if (!got.ok) throw new Error(`the cloud answered ${got.status}`);
          const zip = Buffer.from(await got.arrayBuffer());
          if (zip.length > MAX_ZIP_BYTES) throw new Error("too large");
          await rm(folder, { recursive: true, force: true });
          await mkdir(path.dirname(folder), { recursive: true });
          const staging = await mkdtemp(`${folder}-`);
          try {
            await unzip(zip, staging, { maxFiles: 10_000, maxBytes: 4 * MAX_ZIP_BYTES });
            await rename(staging, folder);
          } catch (cause) {
            await rm(staging, { recursive: true, force: true });
            throw cause;
          }
        })().finally(() => unpacking.delete(version));
        unpacking.set(version, work);
      }
      try {
        await work;
      } catch (cause) {
        return fail(response, 502, `Couldn't get this game from OpenStage's cloud (${cause instanceof Error ? cause.message : String(cause)}).`);
      }
    }
    await serveFile(folder, rest, response, {
      headers: {
        "access-control-allow-origin": "*",
        "cross-origin-resource-policy": "cross-origin",
        "content-security-policy": "sandbox allow-scripts allow-pointer-lock allow-popups allow-forms allow-modals allow-downloads",
        "x-content-type-options": "nosniff",
      },
      request,
    });
  };
}
