// OpenStage's game sites (cloudflare/sites): the one Worker that serves every published game at its own address, from
// the private R2 bucket, asking the database which version a name serves. Run here against an R2 bucket in memory
// and the database's answers; the real Cloudflare deploy is checked by hand (docs/decisions.md, "Each game at its own
// address").
import { afterEach, describe, expect, test, vi } from "vitest";
import { createHash } from "node:crypto";
import worker, { type Env, filePath, type SiteBucket } from "../cloudflare/sites/src/worker.ts";
import { signTicket } from "../supabase/functions/_shared/upload-ticket.ts";
import { memoryBucket } from "./fakes.ts";

const GAME = "11111111-1111-4111-8111-111111111111";
const V1 = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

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

const env = (files: SiteBucket): Env => ({ SITES: files, SUPABASE_URL: "https://db.example", SUPABASE_KEY: "publishable", DOMAIN: "openstage.space", COMMUNITY_URL: "https://openstage.space", UPLOAD_SECRET: "secret" });
const get = (url: string, headers: Record<string, string> = {}, method = "GET") => new Request(url, { method, headers });

afterEach(() => vi.unstubAllGlobals());

describe("a game's own address", () => {
  const files = memoryBucket({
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

describe("a version's upload, and the community's player", () => {
  const ticket = (about: Partial<{ game: string; version: string; expires: number }> = {}, secret = "secret") => signTicket({ game: GAME, version: V1, expires: Date.now() / 1000 + 60, ...about }, secret);
  const send = async (files: SiteBucket, address: string, body: string | undefined, options: { method?: string; bearer?: string; sha256?: string } = {}) =>
    worker.fetch(
      new Request(`https://upload.openstage.space${address}`, {
        method: options.method ?? "PUT",
        headers: { authorization: `Bearer ${options.bearer ?? (await ticket())}`, ...(options.sha256 ? { "x-content-sha256": options.sha256 } : {}) },
        ...(body === undefined ? {} : { body }),
      }),
      env(files),
    );

  test("a ticket writes its own version's files and nothing else", async () => {
    const files = memoryBucket();
    const sha256 = createHash("sha256").update("start()").digest("hex");
    expect((await send(files, `/site/${GAME}/${V1}/js/my%20game.js`, "start()", { sha256 })).status).toBe(200);
    expect((await send(files, `/source/${GAME}/${V1}`, "zip")).status).toBe(200);
    expect([...files.files.keys()]).toEqual([`sites/${GAME}/${V1}/js/my game.js`, `sources/${GAME}/${V1}.zip`]);
    // Damaged on the way, another version or game, a path out of the folder, no file named.
    expect((await send(files, `/site/${GAME}/${V1}/game.js`, "start(", { sha256 })).status).toBe(400);
    expect((await send(files, `/site/${GAME}/${OTHER}/game.js`, "x")).status).toBe(403);
    expect((await send(files, `/source/${OTHER}/${V1}`, "x")).status).toBe(403);
    expect((await send(files, `/site/${GAME}/${V1}/a%2f..%2f..%2fx`, "x")).status).toBe(400);
    expect((await send(files, `/site/${GAME}/${V1}`, "x")).status).toBe(400);
    // Expired, signed with another secret, changed, or none; and a Worker without the secret takes nothing.
    const [body, signature] = (await ticket()).split(".");
    const other = (await ticket({ game: OTHER })).split(".")[0];
    for (const bearer of [await ticket({ expires: Date.now() / 1000 - 1 }), await ticket({}, "guess"), `${other}.${signature}`, `${body}.`, "x"]) expect((await send(files, `/site/${GAME}/${V1}/game.js`, "x", { bearer })).status, bearer).toBe(401);
    const { UPLOAD_SECRET: _, ...off } = env(files);
    expect((await worker.fetch(new Request(`https://upload.openstage.space/site/${GAME}/${V1}/game.js`, { method: "PUT", body: "x", headers: { authorization: `Bearer ${await ticket()}` } }), off)).status).toBe(401);
    expect(files.files.size).toBe(2);
  });

  test("a large file goes up in parts", async () => {
    const files = memoryBucket();
    const at = `/site/${GAME}/${V1}/city.glb`;
    const { uploadId } = (await (await send(files, `${at}?uploads`, undefined, { method: "POST" })).json()) as { uploadId: string };
    const part = async (number: number, body: string) => (await send(files, `${at}?uploadId=${encodeURIComponent(uploadId)}&partNumber=${number}`, body)).json();
    const parts = [await part(1, "glTF"), await part(2, "-binary")];
    expect((await send(files, `${at}?uploadId=${encodeURIComponent(uploadId)}&partNumber=0`, "x")).status).toBe(400);
    expect(files.files.size).toBe(0);
    expect((await send(files, `${at}?uploadId=${encodeURIComponent(uploadId)}`, JSON.stringify({ parts }), { method: "POST" })).status).toBe(200);
    expect(files.files.get(`sites/${GAME}/${V1}/city.glb`)?.toString()).toBe("glTF-binary");
  });

  test("plays the version a game is at, each game apart from the others at the one address", async () => {
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      expect(url).toBe("https://db.example/rest/v1/rpc/game_current");
      return Response.json((JSON.parse(String(init.body)) as { p_game: string }).p_game === GAME ? V1 : null);
    });
    const files = memoryBucket({ [`sites/${GAME}/${V1}/index.html`]: "ninja", [`sites/${GAME}/${V1}/music.mp3`]: "0123456789", [`sites/${GAME}/${OTHER}/index.html`]: "older", [`sites/${OTHER}/${V1}/index.html`]: "unpublished" });
    const page = await worker.fetch(get(`https://play.openstage.space/${GAME}/${V1}/`), env(files));
    expect([page.status, await page.text(), page.headers.get("cache-control"), page.headers.get("access-control-allow-origin")]).toEqual([200, "ninja", "public, max-age=31536000, immutable", "*"]);
    expect(page.headers.get("content-security-policy")).toMatch(/^sandbox allow-scripts/);
    expect(page.headers.get("content-security-policy")).not.toContain("allow-same-origin");
    expect((await worker.fetch(get(`https://play.openstage.space/${GAME}/${V1}/music.mp3`, { range: "bytes=2-5" }), env(files))).status).toBe(206);
    expect((await worker.fetch(get(`https://play.openstage.space/${GAME}/${V1}`), env(files))).headers.get("location")).toBe(`/${GAME}/${V1}/`);
    for (const path of [`/${GAME}/${OTHER}/`, `/${OTHER}/${V1}/`, "/", `/${GAME}/${V1}/../../x/`]) expect((await worker.fetch(get(`https://play.openstage.space${path}`), env(files))).status, path).toBe(404);
    expect((await worker.fetch(get(`https://play.openstage.space/${GAME}/${V1}/`, {}, "PUT"), env(files))).status).toBe(405);
  });
});
