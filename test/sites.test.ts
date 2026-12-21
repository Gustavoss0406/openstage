// OpenStage's game sites (cloudflare/sites): the one Worker that serves every published game at its own address, from
// the private R2 bucket, asking the database which version a name serves. Run here against an R2 bucket in memory
// and the database's answers; the real Cloudflare deploy is checked by hand (docs/decisions.md, "Each game at its own
// address").
import { afterEach, describe, expect, test, vi } from "vitest";
import worker, { type Env, filePath, type SiteBucket, type SiteObject } from "../cloudflare/sites/src/worker.ts";

const GAME = "11111111-1111-4111-8111-111111111111";
const V1 = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

/** An R2 bucket in memory: the keys asked for are recorded, ranges honoured. */
function bucket(files: Record<string, string>): SiteBucket & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async get(key, options) {
      asked.push(key);
      const text = files[key];
      if (text === undefined) return null;
      const bytes = new TextEncoder().encode(text);
      const match = /bytes=(\d+)-(\d*)/.exec(options?.range?.get("range") ?? "");
      const offset = match ? Number(match[1]) : 0;
      const end = match?.[2] ? Number(match[2]) + 1 : bytes.length;
      const object: SiteObject = { body: new Response(bytes.slice(offset, end)).body, etag: `e${text.length}`, size: bytes.length, ...(match ? { range: { offset, length: end - offset } } : {}) };
      return object;
    },
  };
}

/** The database's game_site, for these names: ninja now, ninja-old as a name ninja had. */
function database(sites: Record<string, { game_id: string; deployment_id: string; name: string }>, fail = false) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("https://db.example/rest/v1/rpc/game_site");
    expect(new Headers(init.headers).get("apikey")).toBe("publishable");
    const name = (JSON.parse(String(init.body)) as { p_name: string }).p_name;
    calls.push(name);
    if (fail) return new Response("down", { status: 500 });
    return Response.json(sites[name] ? [sites[name]] : []);
  });
  return calls;
}

const env = (files: SiteBucket): Env => ({ SITES: files, SUPABASE_URL: "https://db.example", SUPABASE_KEY: "publishable", DOMAIN: "openstage.space", COMMUNITY_URL: "https://openstage.space" });
const get = (url: string, headers: Record<string, string> = {}, method = "GET") => new Request(url, { method, headers });

afterEach(() => vi.unstubAllGlobals());

describe("a game's own address", () => {
  const files = bucket({
    [`sites/${GAME}/${V1}/index.html`]: "<title>Ninja</title>",
    [`sites/${GAME}/${V1}/game.js`]: "start()",
    [`sites/${GAME}/${V1}/.tibum/media/library/hero.glb`]: "glTF-binary",
    [`sites/${GAME}/${V1}/levels/index.html`]: "levels",
    [`sites/${GAME}/${V1}/music.mp3`]: "0123456789",
    [`sites/${OTHER}/${V1}/secret.txt`]: "another game's",
  });
  const ninja = { game_id: GAME, deployment_id: V1, name: "ninja" };

  test("serves the version the database names, with each file's type; a browser asks again and gets 304 until a new version", async () => {
    database({ ninja });
    const page = await worker.fetch(get("https://ninja.openstage.space/"), env(files));
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(page.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await page.text()).toBe("<title>Ninja</title>");
    const etag = page.headers.get("etag")!;
    expect(etag).toContain(V1);
    expect((await worker.fetch(get("https://ninja.openstage.space/", { "if-none-match": etag }), env(files))).status).toBe(304);
    // Models the game loads from .tibum/media, as published with it; a folder's own page; a HEAD has no body.
    const model = await worker.fetch(get("https://ninja.openstage.space/.tibum/media/library/hero.glb"), env(files));
    expect([model.status, model.headers.get("content-type"), await model.text()]).toEqual([200, "model/gltf-binary", "glTF-binary"]);
    expect(await (await worker.fetch(get("https://NINJA.openstage.space/levels"), env(files))).text()).toBe("levels");
    const head = await worker.fetch(get("https://ninja.openstage.space/game.js", {}, "HEAD"), env(files));
    expect([head.status, head.headers.get("content-length"), await head.text()]).toEqual([200, "7", ""]);
  });

  test("audio and video play from ranges", async () => {
    database({ ninja });
    const part = await worker.fetch(get("https://ninja.openstage.space/music.mp3", { range: "bytes=2-5" }), env(files));
    expect([part.status, part.headers.get("content-range"), part.headers.get("content-type"), await part.text()]).toEqual([206, "bytes 2-5/10", "audio/mpeg", "2345"]);
  });

  test("a name the game had leads to the one it has", async () => {
    database({ "ninja-old": ninja });
    const moved = await worker.fetch(get("https://ninja-old.openstage.space/levels?x=1"), env(files));
    expect([moved.status, moved.headers.get("location")]).toEqual([301, "https://ninja.openstage.space/levels?x=1"]);
  });

  test("only that version's folder is ever read: paths can't leave it, other games' files and the bucket stay out of reach", async () => {
    database({ ninja });
    files.asked.length = 0;
    for (const path of [`/sites/${OTHER}/${V1}/secret.txt`, "/%2e%2e/%2e%2e/" + OTHER + "/" + V1 + "/secret.txt", "/a%5c..%5csecret.txt", "/%00"]) {
      const answer = await worker.fetch(get(`https://ninja.openstage.space${path}`), env(files));
      expect(answer.status, path).not.toBe(200);
    }
    expect(files.asked.every((key) => key.startsWith(`sites/${GAME}/${V1}/`))).toBe(true);
    expect(filePath("/a/../../b")).toBeUndefined();
    expect(filePath("/")).toBe("index.html");
    expect(filePath("/maps/")).toBe("maps/index.html");
  });

  test("no game, a game taken offline, another host, a bad name or a write: a page that says so, never a file", async () => {
    const asked = database({});
    const none = await worker.fetch(get("https://ghost.openstage.space/"), env(files));
    expect([none.status, none.headers.get("cache-control")]).toEqual([404, "no-store"]);
    const said = await none.text();
    expect(said).toContain("No game is published at this address, or its creator took it offline.");
    expect(said).toContain('href="https://openstage.space"');
    expect(asked).toEqual(["ghost"]);
    for (const url of ["https://openstage.space/", "https://a.b.openstage.space/", "https://x.openstage.space/", "https://evil.example/"]) expect((await worker.fetch(get(url), env(files))).status, url).toBe(404);
    expect(asked).toEqual(["ghost"]);
    expect((await worker.fetch(get("https://ninja.openstage.space/", {}, "POST"), env(files))).status).toBe(405);
    database({}, true);
    expect((await worker.fetch(get("https://ninja.openstage.space/"), env(files))).status).toBe(503);
  });
});
