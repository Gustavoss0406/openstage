// Packing a game to share: which files go, building first, the zip itself, and `omg share publish --dry-run`.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { ConfirmRequired, EngineClient } from "../packages/client/src/index.ts";
import { addGame, fakeAuth, fakeCloud, FAKE_USER, type FakeCloud, linkIfAllowed } from "./fakes.ts";
import { buildGame, gameContents, previewModule, projectModule, shareModule, startEngine, writePicture, writeZip, type RunningEngine } from "../packages/engine/src/index.ts";
import { readAccessor, readGlb, writeGlb } from "../packages/engine/src/character/glb.ts";
import { encodePng } from "../packages/engine/src/image/cutout.ts";
import { shrinkGame } from "../packages/engine/src/share/shrink.ts";
import { gameService, sharedManifest } from "../packages/engine/src/share/sdk.ts";

let home: string;
let game: string;
let engine: RunningEngine | undefined;

const write = (file: string, text: string | Buffer) => {
  mkdirSync(path.dirname(path.join(game, file)), { recursive: true });
  writeFileSync(path.join(game, file), text);
};

const zipRead = (zip: string, entry: string) =>
  execFileSync("python3", ["-c", "import sys, zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))", zip, entry]);

beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "omg-share-")));
  game = path.join(home, "game");
  mkdirSync(game);
});

afterEach(async () => {
  await engine?.close();
  engine = undefined;
  rmSync(home, { recursive: true, force: true, maxRetries: 20 });
});

describe("what shares", () => {
  test("a static game shares its folder and the media its code names, without tools, history, OpenStage's files, unused media or symlinks", async () => {
    for (const file of ["index.html", "assets/ship.png", "levels/AGENTS.md"]) write(file, "x");
    // A model from the libraries the game loads from .tibum/media goes with it; a draft it doesn't name stays.
    write("game.js", "loader.load('.tibum/media/library/hero.glb')");
    write(".tibum/media/library/hero.glb", "glb");
    for (const file of ["tibum.json", "AGENTS.md", "CLAUDE.md", "README.md", "DESIGN.md", "docs/design.md", "notes/gdd.md", ".tibum/media/generated/boss.png", ".tibum/playtests/a/1.png", ".git/HEAD", ".env", "node_modules/lib/index.js", "assets/.DS_Store"]) write(file, "x");
    write("tibum.json", JSON.stringify({ design: "notes/gdd.md" }));
    writeFileSync(path.join(home, "secret.txt"), "secret");
    linkIfAllowed(path.join(home, "secret.txt"), path.join(game, "leak.txt"));
    const contents = await gameContents(game);
    expect(contents.source).toBe("files");
    expect(contents.files.map((file) => file.path)).toEqual([".tibum/media/library/hero.glb", "assets/ship.png", "game.js", "index.html", "levels/AGENTS.md"]);
    expect(contents.bytes).toBe(3 + 44 + 3);
  });

  test("excludes tibum.json, docs/, node_modules, and design document case-insensitively", async () => {
    write("index.html", "x");
    write("game.js", "x");
    write("Notes/GDD.md", "# GDD");
    write("DOCS/secret.txt", "doc");
    write("NODE_MODULES/pkg/index.js", "dep");
    write("README.MARKDOWN", "# Readme");
    const caseInsensitive = existsSync(path.join(game, "notes/gdd.md"));
    write("tibum.json", JSON.stringify({ design: caseInsensitive ? "notes/gdd.md" : "Notes/GDD.md" }));
    const contents = await gameContents(game);
    expect(contents.files.map((file) => file.path)).toEqual(["game.js", "index.html"]);
  });

  test("a game with a build script shares its last build, and says so when there is none", async () => {
    write("index.html", "<script src=src/main.ts>");
    write("package.json", JSON.stringify({ scripts: { build: "node build.js" } }));
    expect(await gameContents(game)).toMatchObject({ source: "unbuilt", build: "npm run build", files: [] });
    write("dist/index.html", "built");
    write("dist/assets/app.js", "built");
    expect(await gameContents(game)).toMatchObject({ source: "build", folder: path.join(game, "dist"), files: [{ path: "assets/app.js" }, { path: "index.html" }] });
    write("bun.lock", "");
    expect((await gameContents(game)).build).toBe("bun run build");
  });

  test("nothing to share says why", async () => {
    await expect(gameContents(game)).rejects.toMatchObject({ code: "invalid_input", message: "This game has no index.html, so there is nothing to share yet." });
    write("package.json", JSON.stringify({ scripts: {} }));
    await expect(gameContents(game)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("without a build script") });
    write("package.json", "{");
    await expect(gameContents(game)).rejects.toMatchObject({ message: "package.json is not valid JSON." });
  });
});

describe("building", () => {
  test("runs the build script, and shows its last output when it fails", async () => {
    write("package.json", JSON.stringify({ scripts: { build: "node build.js" } }));
    write("build.js", `require("fs").mkdirSync("out"); require("fs").writeFileSync("out/index.html", "built");`);
    await buildGame(game, new AbortController().signal);
    expect(await gameContents(game)).toMatchObject({ source: "build", folder: path.join(game, "out") });

    write("build.js", `console.error("Cannot find module './missing.js'"); process.exit(1);`);
    await expect(buildGame(game, new AbortController().signal)).rejects.toMatchObject({ code: "failed", message: expect.stringMatching(/^npm run build failed:\n[\s\S]*Cannot find module '\.\/missing\.js'/) });
  });

  test("dependencies that aren't installed stop the build before it runs", async () => {
    write("package.json", JSON.stringify({ scripts: { build: "vite build" }, devDependencies: { vite: "^8" } }));
    await expect(buildGame(game, new AbortController().signal)).rejects.toMatchObject({ code: "invalid_input", next: "npm install" });
  });
});

describe("the zip", () => {
  test("holds the files as they are, deflating text and storing pictures; the same files give the same zip", async () => {
    const script = "const speed = 4;\n".repeat(500);
    const picture = Buffer.from(Array.from({ length: 2000 }, (_, index) => (index * 37) % 256));
    write("index.html", "<canvas></canvas>");
    write("src/game.js", script);
    write("assets/ship.png", picture);
    write("assets/名字.txt", "unicode names");
    const { files } = await gameContents(game);
    const zip = path.join(home, "game.zip");
    const { bytes, sha256 } = await writeZip(game, files, zip);
    const data = readFileSync(zip);
    expect(bytes).toBe(data.length);
    expect(sha256).toBe(createHash("sha256").update(data).digest("hex"));
    // Python's zipfile reads the UTF-8 name flag; macOS's unzip lists such names garbled, and newer Windows runners omit unzip.
    const infos = JSON.parse(execFileSync("python3", ["-c", "import json, sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps([[i.filename, i.compress_type] for i in z.infolist()]))", zip], { encoding: "utf8" })) as [string, number][];
    expect(infos.map(([name]) => name)).toEqual(["assets/ship.png", "assets/名字.txt", "index.html", "src/game.js"]);
    expect(zipRead(zip, "src/game.js").toString("utf8")).toBe(script);
    expect(zipRead(zip, "assets/ship.png").equals(picture)).toBe(true);
    const methods = Object.fromEntries(infos);
    expect(methods["assets/ship.png"]).toBe(0);
    expect(methods["src/game.js"]).toBe(8);
    expect(bytes).toBeLessThan(script.length);

    const again = path.join(home, "again.zip");
    expect((await writeZip(game, files, again)).sha256).toBe(sha256);
  });

  test("a game too large to share stops packing and leaves no file", async () => {
    write("index.html", "x".repeat(4000));
    write("big.png", Buffer.alloc(5000, 1));
    const zip = path.join(home, "game.zip");
    await expect(writeZip(game, (await gameContents(game)).files, zip, 4096)).rejects.toMatchObject({ code: "invalid_input" });
    expect(existsSync(zip)).toBe(false);
  });
});

describe("a heavy game's lighter copy", () => {
  /** A picture the browser draws: noisy, so its PNG is heavy, in colour unless grey, see-through at a corner if asked. */
  const picture = (size: number, about: { grey?: boolean; clear?: boolean } = {}) => {
    const pixels = Buffer.alloc(size * size * 4);
    for (let at = 0; at < size * size; at++) {
      const noise = (at * 2654435761) >>> 27;
      const level = ((at % size) * 200) / size + noise;
      pixels.set(about.grey ? [level, level, level, 255] : [level, 255 - level, noise * 4, 255], at * 4);
    }
    if (about.clear) pixels[3] = 0;
    return encodePng({ width: size, height: size, data: pixels });
  };
  const model = (png: Buffer) => {
    const positions = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
    return Buffer.from(writeGlb({
      json: {
        asset: { version: "2.0" },
        images: [{ bufferView: 0, mimeType: "image/png" }],
        textures: [{ source: 0 }],
        accessors: [{ bufferView: 1, componentType: 5126, count: 3, type: "VEC3" }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: png.length }, { buffer: 0, byteOffset: Math.ceil(png.length / 4) * 4, byteLength: 36 }],
      },
      bin: Buffer.concat([png, Buffer.alloc(Math.ceil(png.length / 4) * 4 - png.length), positions]),
    }));
  };

  test("textures and large pictures become WebP; transparent and grey ones, light games and the project's files stay", async () => {
    write("index.html", '<script type="module" src="game.js"></script>');
    write("game.js", 'import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";');
    const png = picture(2100);
    write("models/ship.glb", model(png));
    write("sky.png", png);
    write("ghost.png", picture(800, { clear: true }));
    write("height.png", picture(800, { grey: true }));
    const light = (await gameContents(game)).files;
    expect(await shrinkGame(game, light.map((file) => ({ ...file, bytes: 1 })))).toEqual({});
    write("music.mp3", Buffer.alloc(21 * 1024 * 1024));
    const { files } = await gameContents(game);
    const smaller = await shrinkGame(game, files);
    expect(Object.keys(smaller).sort()).toEqual(["models/ship.glb", "sky.png"]);
    expect(smaller["sky.png"]!.toString("latin1", 8, 12)).toBe("WEBP");
    const { json, bin } = readGlb(smaller["models/ship.glb"]!, "ship.glb");
    expect(json).toMatchObject({ images: [{ mimeType: "image/webp" }], textures: [{ extensions: { EXT_texture_webp: { source: 0 } } }], extensionsUsed: ["EXT_texture_webp"], extensionsRequired: ["EXT_texture_webp"] });
    expect(json.textures).not.toMatchObject([{ source: 0 }]);
    // WebP's extended header (each side less one, in 3 bytes): 2048 pixels, from 2100. The geometry is where its view says, unchanged.
    const texture = Buffer.from(bin.subarray(json.bufferViews![0]!.byteOffset, json.bufferViews![0]!.byteLength));
    expect([texture.toString("latin1", 12, 16), texture.readUIntLE(24, 3) + 1, texture.readUIntLE(27, 3) + 1]).toEqual(["VP8X", 2048, 2048]);
    expect([...readAccessor({ json, bin }, 0)]).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(smaller["models/ship.glb"]!.length).toBeLessThan(png.length / 2);
    expect(readFileSync(path.join(game, "sky.png")).equals(png)).toBe(true);
    // A loader that may not read WebP: the model goes as it is.
    write("game.js", "loadModel('models/ship.glb')");
    expect(Object.keys(await shrinkGame(game, files))).toEqual(["sky.png"]);
  });
});

describe("omg share publish", () => {
  let cloud: FakeCloud;
  const previous = { cloud: process.env.OMG_CLOUD_URL, auth: process.env.OMG_AUTH_URL, key: process.env.OMG_AUTH_KEY };

  beforeEach(async () => {
    cloud = await fakeCloud();
    process.env.OMG_CLOUD_URL = cloud.url;
    process.env.OMG_AUTH_URL = "http://auth.invalid";
    process.env.OMG_AUTH_KEY = "key";
    // Signed in, as `omg account login` leaves it.
    const account = { version: 1, service: "http://auth.invalid", accessToken: "access-1", refreshToken: "refresh-1", expiresAt: Math.floor(Date.now() / 1000) + 3600, user: { id: FAKE_USER.id, name: FAKE_USER.name } };
    writeFileSync(path.join(home, "account.json"), JSON.stringify(account), { mode: 0o600 });
    engine = await startEngine({ home, modules: [projectModule(), shareModule()] });
  });

  afterEach(async () => {
    await cloud.close();
    for (const [name, value] of [["OMG_CLOUD_URL", previous.cloud], ["OMG_AUTH_URL", previous.auth], ["OMG_AUTH_KEY", previous.key]] as const)
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  });

  const client = (cwd = game) => new EngineClient({ url: engine!.url, token: engine!.token, cwd });
  const requests = () => cloud.seen.map((request) => `${request.method} ${request.path.replace(/versions\/[0-9a-f-]{36}/, "versions/:version")}`);
  const zipNames = (zip: Buffer) => {
    const file = path.join(home, "check.zip");
    writeFileSync(file, zip);
    return JSON.parse(execFileSync("python3", ["-c", "import json, sys, zipfile; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))", file], { encoding: "utf8" })) as string[];
  };

  test("previews what would go, without building or the network; then shares it in the community and remembers the game", async () => {
    await client(home).run("project_new", { folder: "game" });
    addGame(path.join(home, "game"));
    write(".tibum/media/generated/boss.png", "x");
    write("assets/ship.png", "x");
    const preview = await client(path.join(game, "assets")).run("share", {}).catch((cause: unknown) => cause);
    expect(preview).toBeInstanceOf(ConfirmRequired);
    expect((preview as ConfirmRequired).confirm.text).toMatch(/^Shares "game" as Pat Example in OpenStage's community: anyone can find it and play it\.\nNo cover: choose a picture in the project's assets, or playtest once \(omg play\)\.\nRemixes: off\. People can play it, not take its files\.\n3 files, [\d.]+ KB, from the game's folder:\n {2}assets\/ship\.png {2}1 B\n {2}game\.js {10}[\d.]+ KB\n {2}index\.html {7}[\d.]+ (KB|B)$/);
    expect(cloud.seen).toEqual([]);

    const shared = await client().run("share", {}, { yes: true });
    expect(shared.text).toBe(`Shared "game" in OpenStage's community: https://tibum.example/g/game-1`);
    expect(shared.links).toEqual(["https://tibum.example/g/game-1"]);
    // As OpenStage's Publish: the first upload is listed; there are no unlisted shares.
    expect(requests()).toEqual(["POST /v1/games", "POST /v1/games/game-1/versions", "POST /v1/games/game-1/versions/:version/publish", "PUT /v1/games/game-1/listing"]);
    expect(cloud.games.get("game-1")!.listed).toBe(true);
    expect(zipNames(cloud.games.get("game-1")!.deployments[0]!)).toEqual(["assets/ship.png", "game.js", "index.html"]);
    expect(JSON.parse(readFileSync(path.join(game, ".tibum", "share.json"), "utf8"))).toMatchObject({ gameId: "game-1", publisherId: "user-1", url: "https://tibum.example/g/game-1" });
    expect(JSON.stringify(shared)).not.toContain("access-1");

    // A share.json this version can't read stops sharing (it would list the game again) and is left as it is.
    const state = readFileSync(path.join(game, ".tibum", "share.json"), "utf8");
    const asked = cloud.seen.length;
    writeFileSync(path.join(game, ".tibum", "share.json"), '{"version":99}');
    await expect(client().run("share", {}, { yes: true })).rejects.toMatchObject({ body: { code: "conflict", message: expect.stringContaining("left as it is") } });
    expect(cloud.seen.length).toBe(asked);
    expect(readFileSync(path.join(game, ".tibum", "share.json"), "utf8")).toBe('{"version":99}');
    writeFileSync(path.join(game, ".tibum", "share.json"), state);

    // Again: a new version of the same game.
    write("assets/meteor.png", "y");
    await expect(client().run("share", {})).rejects.toMatchObject({ confirm: { text: expect.stringMatching(/^Shares a new version of "game" as Pat Example, at https:\/\/tibum\.example\/g\/game-1\./) } });
    // Taken out of the community on the website, it goes back with the new version.
    cloud.games.get("game-1")!.listed = false;
    expect((await client().run("share", {}, { yes: true })).text).toBe(`Shared a new version of "game" in OpenStage's community: https://tibum.example/g/game-1`);
    expect(cloud.games.get("game-1")!.listed).toBe(true);
    expect(cloud.games.size).toBe(1);
    expect(zipNames(cloud.games.get("game-1")!.deployments[1]!)).toContain("assets/meteor.png");
  });

  test("a game with a file larger than one request goes up in parts, and an upload that breaks off is tried again", async () => {
    await client(home).run("project_new", { folder: "game" });
    addGame(path.join(home, "game"));
    const city = Buffer.alloc(51 * 1024 * 1024, "city");
    write("assets/city.glb", city);
    let refused = 0;
    const flaky: typeof fetch = async (input, init) => {
      const { pathname } = new URL(input instanceof Request ? input.url : String(input));
      if (pathname.endsWith("/index.html") && refused++ === 0) return Response.json({ error: { message: "busy" } }, { status: 503 });
      if (pathname.endsWith("/game.js") && refused++ === 1) throw new TypeError("fetch failed");
      return fetch(input, init);
    };
    await engine!.close();
    engine = await startEngine({ home, modules: [projectModule(), shareModule({ fetch: flaky })] });
    await client().run("share", {}, { yes: true });
    expect(refused).toBeGreaterThan(1);
    expect(cloud.bucket.multipart).toEqual([expect.stringMatching(/\/assets\/city\.glb$/)]);
    const kept = [...cloud.bucket.files].find(([key]) => key.endsWith("/assets/city.glb"))![1];
    expect(kept.equals(city)).toBe(true);

    // More than the cloud takes: said before anything goes up. A sparse file holds the size without the bytes.
    truncateSync(path.join(game, "assets/city.glb"), 501 * 1024 * 1024);
    const before = cloud.seen.length;
    await expect(client().run("share", {}, { yes: true })).rejects.toMatchObject({ body: { code: "invalid_input", message: expect.stringMatching(/more than the 500 MB sharing takes/) } });
    expect(cloud.seen.slice(before).some((request) => request.path.includes("/versions"))).toBe(false);
  });

  test("a share takes a title and description, keeps them, and changes its page's name", async () => {
    await client(home).run("project_new", { folder: "game" });
    addGame(path.join(home, "game"));
    const first = await client().run("share", { title: "  Meteor Run ", description: "Dodge the rocks." }, { yes: true });
    expect(first.text).toBe(`Shared "Meteor Run" in OpenStage's community: https://tibum.example/g/game-1`);
    expect(cloud.games.get("game-1")).toMatchObject({ title: "Meteor Run", description: "Dodge the rocks." });
    // The dialog's fields start from what was shared.
    const preview = (await client().run("share", {}).catch((cause: ConfirmRequired) => cause)) as ConfirmRequired;
    expect(preview.confirm.data).toMatchObject({ title: "Meteor Run", description: "Dodge the rocks.", name: "game-1" });
    // A new title alone keeps the description: the cloud would clear one left out.
    await client().run("share", { title: "Meteor Run 2" }, { yes: true });
    expect(cloud.games.get("game-1")).toMatchObject({ title: "Meteor Run 2", description: "Dodge the rocks." });
    expect(cloud.seen.filter((request) => request.method === "PUT" && request.path === "/v1/games/game-1")).toHaveLength(1);

    // The page name: checked first, without changing anything, then changed; the old address still leads there.
    cloud.games.set("other", { id: "other", title: "Other", name: "taken-name", deployments: [] });
    await expect(client().run("share_name", { name: "taken-name" })).rejects.toMatchObject({ body: { code: "conflict", message: "Another game has this name." } });
    await expect(client().run("share_name", { name: "No!" })).rejects.toMatchObject({ body: { code: "invalid_input", message: expect.stringContaining("3 to 32 lowercase letters") } });
    await expect(client().run("share_name", { name: "admin" })).rejects.toMatchObject({ body: { code: "invalid_input", message: "This name is reserved." } });
    await expect(client().run("share_name", { name: "admin" }, { yes: true })).rejects.toMatchObject({ body: { code: "invalid_input", message: "This name is reserved." } });
    const check = (await client().run("share_name", { name: "Meteor-Run" }).catch((cause: ConfirmRequired) => cause)) as ConfirmRequired;
    expect(check.confirm).toMatchObject({ text: 'Moves "Meteor Run 2" to https://tibum.example/g/meteor-run; https://tibum.example/g/game-1 keeps leading to it until it is renamed again.', data: { name: "meteor-run", available: true } });
    expect(cloud.games.get("game-1")!.name).toBeUndefined();
    const renamed = await client().run("share_name", { name: "meteor-run" }, { yes: true });
    expect(renamed.text).toBe('"Meteor Run 2" is now at https://tibum.example/g/meteor-run');
    expect(JSON.parse(readFileSync(path.join(game, ".tibum", "share.json"), "utf8"))).toMatchObject({ name: "meteor-run", url: "https://tibum.example/g/meteor-run" });
    expect((await client().run("share", {}, { yes: true })).text).toBe(`Shared a new version of "Meteor Run 2" in OpenStage's community: https://tibum.example/g/meteor-run`);
  });

  test("the cover goes where the cloud looks for it, drawn as WebP", async () => {
    await client(home).run("project_new", { folder: "game" });
    addGame(path.join(home, "game"));
    mkdirSync(path.join(game, "assets"));
    await writePicture(path.join(game, "assets/cover.png"), { width: 2000, height: 1000, data: new Uint8Array(2000 * 1000 * 4).fill(200) });
    write("tibum.json", JSON.stringify({ type: "general", cover: "assets/cover.png" }));
    await expect(client().run("share", {})).rejects.toMatchObject({ confirm: { text: expect.stringContaining("\nCover: assets/cover.png\n"), data: { cover: "assets/cover.png" } } });
    expect((await client().run("share", {}, { yes: true })).data).toMatchObject({ cover: true });
    const zip = path.join(home, "cover.zip");
    writeFileSync(zip, cloud.games.get("game-1")!.deployments[0]!);
    expect(zipNames(readFileSync(zip))).toContain("__tibum/cover.webp");
    const cover = zipRead(zip, "__tibum/cover.webp");
    expect([cover.toString("latin1", 0, 4), cover.toString("latin1", 8, 12)]).toEqual(["RIFF", "WEBP"]);
    // Drawn no wider than a card needs: VP8 or VP8L, its width is in the header.
    const width = cover.toString("latin1", 12, 16) === "VP8L" ? (cover.readUInt16LE(21) & 0x3fff) + 1 : cover.toString("latin1", 12, 16) === "VP8 " ? cover.readUInt16LE(26) & 0x3fff : (cover.readUIntLE(24, 3) + 1);
    expect(width).toBe(1280);
    // A WebP goes as it is.
    write("art/cover.webp", cover);
    write("tibum.json", JSON.stringify({ type: "general", cover: "art/cover.webp" }));
    await client().run("share", {}, { yes: true });
    const again = path.join(home, "again.zip");
    writeFileSync(again, cloud.games.get("game-1")!.deployments[1]!);
    expect(zipRead(again, "__tibum/cover.webp").equals(cover)).toBe(true);
  }, 30_000);

  test("a game with a build script is built and shares its build; a game deleted elsewhere is made again", async () => {
    write("package.json", JSON.stringify({ scripts: { build: "node build.js" } }));
    write("build.js", `const fs = require("fs"); fs.mkdirSync("dist", { recursive: true }); fs.writeFileSync("dist/index.html", "<title>Built Game</title>");`);
    write("tibum.json", "{}");
    await expect(client().run("share", {})).rejects.toMatchObject({ confirm: { text: expect.stringContaining("The game hasn't been built yet. Sharing runs `npm run build` first") } });
    expect((await client().run("share", {}, { yes: true })).text).toContain(`Shared "game" in OpenStage's community: https://tibum.example/g/game-1`);
    expect(zipNames(cloud.games.get("game-1")!.deployments[0]!)).toEqual(["index.html"]);
    cloud.games.clear();
    expect((await client().run("share", {}, { yes: true })).text).toContain(`Shared "game" in OpenStage's community: https://tibum.example/g/game-2`);
    expect(cloud.seen.filter((request) => request.method === "POST" && request.path === "/v1/games")).toHaveLength(2);
  });

  test("omg sdk setup adds the game SDK; sharing names the game and its service in the uploaded manifest only", async () => {
    await client(home).run("project_new", { folder: "game" });
    addGame(path.join(home, "game"));
    const setup = await client().run("sdk_setup", {});
    expect(setup.data).toMatchObject({ client: "tibum/client.js", guide: "tibum/AGENT_GUIDE.md", manifest: "manifest.json", madeManifest: true });
    expect(readFileSync(path.join(game, "tibum/client.js"), "utf8")).toContain("@tibum/game-sdk");
    // A local test service from elsewhere never ships.
    write("manifest.json", JSON.stringify({ name: "Moon", account: { issuer: "http://127.0.0.1:9" } }));
    process.env.OMG_GAMES_URL = "https://games.example.test";
    try {
      await client().run("share", {}, { yes: true });
    } finally {
      delete process.env.OMG_GAMES_URL;
    }
    expect(requests()).toEqual(["POST /v1/games", "POST /v1/games/game-1/versions", "POST /v1/games/game-1/versions/:version/publish", "PUT /v1/games/game-1/listing"]);
    const zip = path.join(home, "sdk.zip");
    writeFileSync(zip, cloud.games.get("game-1")!.deployments[0]!);
    expect(JSON.parse(zipRead(zip, "manifest.json").toString("utf8"))).toEqual({ name: "Moon", cloud: { serverUrl: "https://games.example.test/", gameId: "game-1" } });
    expect(JSON.parse(readFileSync(path.join(game, "manifest.json"), "utf8"))).toEqual({ name: "Moon", account: { issuer: "http://127.0.0.1:9" } });
    expect(zipNames(cloud.games.get("game-1")!.deployments[0]!)).toContain("tibum/client.js");
    // Set up again: the client is copied again, the manifest kept.
    expect((await client().run("sdk_setup", {})).data).toMatchObject({ madeManifest: false });
  });

  test("a multiplayer game's rooms are registered with the game service as the publisher, in the upload only", async () => {
    // A fake game service at games.example.test, behind the module's fetch.
    const registered: { path: string; auth: string | null; body: Record<string, unknown> }[] = [];
    let refuse = false;
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.host !== "games.example.test") return fetch(input, init);
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      registered.push({ path: url.pathname, auth: new Headers(init?.headers).get("authorization"), body });
      if (refuse) return Response.json({ error: "This game isn't yours." }, { status: 403 });
      const gameId = url.pathname.split("/")[3]!;
      return Response.json({ enabled: true, protocolVersion: 1, authPolicy: "guest-or-account", serverUrl: "https://games.example.test", gameId, deploymentId: "d-gomoku-2", ...body }, { status: 201 });
    };
    await engine!.close();
    engine = await startEngine({ home, modules: [projectModule(), shareModule({ fetch: fetcher })] });
    await client(home).run("project_new", { folder: "game" });
    addGame(path.join(home, "game"));
    await client().run("multiplayer_setup", { rules: "gomoku" });
    const local = readFileSync(path.join(game, "manifest.json"), "utf8");
    // Without a game service for this cloud, nothing goes up.
    await expect(client().run("share", {}, { yes: true })).rejects.toMatchObject({ body: { code: "unavailable", message: expect.stringContaining("needs OpenStage's game service") } });
    process.env.OMG_GAMES_URL = "https://games.example.test";
    try {
      await expect(client().run("share", {})).rejects.toMatchObject({ confirm: { text: expect.stringContaining("Rooms for up to 2 players go online with it, on OpenStage's game service.") } });
      await client().run("share", {}, { yes: true });
      expect(registered).toEqual([{ path: "/v1/games/game-2/deployments", auth: "Bearer access-1", body: { mode: "turn-based", adapterId: "gomoku", maxClients: 2, roomPolicy: "invite-or-public", reconnectSeconds: 120 } }]);
      const zip = path.join(home, "rooms.zip");
      writeFileSync(zip, cloud.games.get("game-2")!.deployments[0]!);
      expect(JSON.parse(zipRead(zip, "manifest.json").toString("utf8")).multiplayer).toMatchObject({ serverUrl: "https://games.example.test", gameId: "game-2", deploymentId: "d-gomoku-2", adapterId: "gomoku" });
      expect(readFileSync(path.join(game, "manifest.json"), "utf8")).toBe(local);
      // A refusal stops the share and says why; the version isn't uploaded.
      refuse = true;
      await expect(client().run("share", {}, { yes: true })).rejects.toMatchObject({ body: { message: "OpenStage's game service refused the game's rooms: This game isn't yours." } });
      expect(cloud.games.get("game-2")!.deployments).toHaveLength(1);
    } finally {
      delete process.env.OMG_GAMES_URL;
    }
  });

  test("the game service is the setting, only over HTTPS; OpenStage runs none of its own", () => {
    expect(gameService(undefined)).toBeUndefined();
    expect(gameService("https://games.example.test")).toBe("https://games.example.test/");
    expect(gameService("http://games.example.test")).toBeUndefined();
  });

  test("sharedManifest includes hostOrigins for HTTPS clouds and embedding page origins", async () => {
    write("manifest.json", JSON.stringify({ name: "Moon" }));
    const custom = JSON.parse((await sharedManifest(game, { id: "g1", cloudUrl: "https://api.example.test", pageUrl: "https://play.example.test/g/g1" }))!.toString("utf8"));
    expect(custom.account).toEqual({ issuer: "https://api.example.test", hostOrigins: ["https://api.example.test", "https://play.example.test"] });
  });

  test("republish does not mutate live metadata before artifact upload succeeds, and retries 401 on deploy and room registration", async () => {
    const auth = await fakeAuth();
    try {
      process.env.OMG_AUTH_URL = auth.url;
      // Start with an initial token that createGame accepts; registerDeployment and deploy each hit a 401 and rotate.
      const account = { version: 1, service: auth.url, accessToken: "initial-1", refreshToken: "refresh-0", expiresAt: Math.floor(Date.now() / 1000) + 3600, user: { id: FAKE_USER.id, name: FAKE_USER.name } };
      writeFileSync(path.join(home, "account.json"), JSON.stringify(account), { mode: 0o600 });
      let failDeploy = false;
      let rejectFirstDeploy401 = true;
      let rejectFirstRegister401 = true;
      const seenAuth: string[] = [];
      const fetcher: typeof fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        const bearer = new Headers(init?.headers).get("authorization") ?? "";
        if (url.host === "games.example.test") {
          seenAuth.push(`register:${bearer}`);
          if (rejectFirstRegister401) {
            rejectFirstRegister401 = false;
            return Response.json({ error: "expired" }, { status: 401 });
          }
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          const gameId = url.pathname.split("/")[3]!;
          return Response.json({ enabled: true, protocolVersion: 1, authPolicy: "guest-or-account", serverUrl: "https://games.example.test", gameId, deploymentId: "d-gomoku-2", ...body }, { status: 201 });
        }
        if (url.pathname.endsWith("/versions") && init?.method === "POST") {
          if (failDeploy) return Response.json({ error: { message: "upload broke" } }, { status: 500 });
          seenAuth.push(`deploy:${bearer}`);
          if (rejectFirstDeploy401) {
            rejectFirstDeploy401 = false;
            return Response.json({ error: { message: "expired" } }, { status: 401 });
          }
          const headers = new Headers(init.headers);
          headers.set("authorization", "Bearer access-1");
          return fetch(input, { ...init, headers });
        }
        if (url.origin === cloud.url && !url.pathname.startsWith("/upload/") && bearer.startsWith("Bearer ")) {
          const headers = new Headers(init?.headers);
          headers.set("authorization", "Bearer access-1");
          return fetch(input, { ...init, headers });
        }
        return fetch(input, init);
      };
      await engine!.close();
      engine = await startEngine({ home, modules: [projectModule(), shareModule({ fetch: fetcher })] });
      await client(home).run("project_new", { folder: "game" });
      addGame(path.join(home, "game"));
      await client().run("multiplayer_setup", { rules: "gomoku" });
      process.env.OMG_GAMES_URL = "https://games.example.test";
      try {
        await client().run("share", { title: "Original Title" }, { yes: true });
        expect(seenAuth).toEqual(["register:Bearer access-1", "register:Bearer access-2", "deploy:Bearer access-2", "deploy:Bearer access-3"]);
        expect(cloud.games.get("game-1")!.title).toBe("Original Title");
        // Failing deployment must not update the live title first.
        failDeploy = true;
        await expect(client().run("share", { title: "Broken New Title" }, { yes: true })).rejects.toMatchObject({ body: { message: "upload broke" } });
        expect(cloud.games.get("game-1")!.title).toBe("Original Title");
        expect(cloud.seen.filter((request) => request.method === "PUT" && request.path === "/v1/games/game-1")).toHaveLength(0);
      } finally {
        delete process.env.OMG_GAMES_URL;
      }
    } finally {
      await auth.close();
    }
  });

  test("community_creator includes local project path for own games, and public community reads fall back to anonymous when auth fails", async () => {
    write("index.html", "<title>Moon Hop</title>");
    write("tibum.json", "{}");
    await client().run("share", {}, { yes: true });
    const creator = await client(home).run("community_creator", { id: FAKE_USER.id });
    expect((creator.data as { games: { id: string; project?: string }[] }).games[0]).toMatchObject({ id: "game-1", project: game });

    // Network errors on a signed-in public read must not trigger a duplicate anonymous request.
    let attempts = 0;
    const failingFetch: typeof fetch = async () => {
      attempts++;
      throw new TypeError("network down");
    };
    await engine!.close();
    engine = await startEngine({ home, modules: [projectModule(), shareModule({ fetch: failingFetch })] });
    await expect(client().run("community", {})).rejects.toMatchObject({ body: { code: "unavailable", retryable: true } });
    expect(attempts).toBe(1);

    // Expired token with unreachable auth service: public community read falls back to anonymous instead of hard-failing.
    cloud.others.push({ id: "game-99", title: "Public Hop", author: "Sam", views: 5, likes: 1 });
    const account = JSON.parse(readFileSync(path.join(home, "account.json"), "utf8"));
    writeFileSync(path.join(home, "account.json"), JSON.stringify({ ...account, accessToken: "stale", expiresAt: Math.floor(Date.now() / 1000) - 60 }));
    await engine!.close();
    engine = await startEngine({ home, modules: [projectModule(), shareModule()] });
    const listed = await client().run("community", {});
    expect(listed.text).toContain("Public Hop  by Sam");
    expect(cloud.seen.at(-1)).toEqual({ method: "GET", path: "/v1/community/games" });
  });

  test("unshare deletes the game from the cloud and forgets it here", async () => {
    write("index.html", "<title>Moon Hop</title>");
    write("tibum.json", "{}");
    await client().run("share", {}, { yes: true });
    await expect(client().run("unshare", {})).rejects.toMatchObject({ confirm: { text: `Deletes "Moon Hop" from OpenStage: https://tibum.example/g/game-1 stops working.` } });
    expect((await client().run("unshare", {}, { yes: true })).text).toBe(`Deleted "Moon Hop". https://tibum.example/g/game-1 no longer works.`);
    expect(cloud.games.size).toBe(0);
    expect(existsSync(path.join(game, ".tibum", "share.json"))).toBe(false);
    await expect(client().run("unshare", {})).rejects.toMatchObject({ body: { code: "not_found", next: "omg share publish" } });
  });

  test("omg share list lists the account's games with their projects here; unshare --game takes one down from anywhere", async () => {
    write("index.html", "<title>Moon Hop</title>");
    write("tibum.json", "{}");
    await client().run("share", {}, { yes: true });
    // One shared from another computer.
    cloud.games.set("game-9", { id: "game-9", title: "Elsewhere", deployments: [Buffer.from("x")], listed: true, updatedAt: "2026-01-01T00:00:00.000Z" });
    const listed = await client(home).run("shares", {});
    expect(listed.data).toEqual({
      shares: [
        { id: "game-1", title: "Moon Hop", url: "https://tibum.example/g/game-1", listed: true, updatedAt: expect.any(String), project: game },
        { id: "game-9", title: "Elsewhere", url: "https://tibum.example/g/game-9", listed: true, updatedAt: "2026-01-01T00:00:00.000Z" },
      ],
    });
    expect(listed.text).toBe(`game-1  Moon Hop  listed  https://tibum.example/g/game-1  game\ngame-9  Elsewhere  listed  https://tibum.example/g/game-9  (not from a project here)`);

    await expect(client(home).run("unshare", { game: "game-9" })).rejects.toMatchObject({ confirm: { text: `Deletes "Elsewhere" from OpenStage: https://tibum.example/g/game-9 stops working.` } });
    await client(home).run("unshare", { game: "game-9" }, { yes: true });
    // The project's own game, from outside it: its folder forgets it too.
    expect((await client(home).run("unshare", { game: "game-1" }, { yes: true })).text).toBe(`Deleted "Moon Hop". https://tibum.example/g/game-1 no longer works.`);
    expect(existsSync(path.join(game, ".tibum", "share.json"))).toBe(false);
    expect(cloud.games.size).toBe(0);
    await expect(client(home).run("unshare", { game: "game-1" })).rejects.toMatchObject({ body: { code: "not_found", next: "omg share list" } });
    expect((await client(home).run("shares", {})).text).toBe("You haven't shared a game yet. `omg share publish` in a project shares it.");
  });

  test("a game the cloud won't list goes again, so no share stays unlisted", async () => {
    write("index.html", "<title>Moon Hop</title>");
    write("tibum.json", "{}");
    cloud.refuseListing = "This title isn't allowed.";
    await expect(client().run("share", {}, { yes: true })).rejects.toMatchObject({ body: { message: expect.stringContaining("This title isn't allowed.") } });
    expect(requests()).toEqual(["POST /v1/games", "POST /v1/games/game-1/versions", "POST /v1/games/game-1/versions/:version/publish", "PUT /v1/games/game-1/listing", "DELETE /v1/games/game-1"]);
    expect(cloud.games.size).toBe(0);
    expect(existsSync(path.join(game, ".tibum", "share.json"))).toBe(false);
    delete cloud.refuseListing;
    await client().run("share", {}, { yes: true });
    expect([...cloud.games.values()].map((each) => each.listed)).toEqual([true]);
  });

  test("omg community lists the community's games with their makers, views and likes, signed in or not", async () => {
    write("index.html", "<title>Moon Hop</title>");
    write("tibum.json", "{}");
    expect((await client().run("community", {})).text).toBe("No games in the community yet. `omg share publish` in a project puts yours there.");
    await client().run("share", {}, { yes: true });
    cloud.others.push({ id: "game-42", title: "Slime Hop", author: "Sam", views: 1200, likes: 31, cover: Buffer.from("png") });
    const listed = await client().run("community", {});
    expect(listed.text).toBe("Moon Hop  by Pat Example  0 views, 0 likes  https://tibum.example/g/game-1\nSlime Hop  by Sam  1200 views, 31 likes  https://tibum.example/g/game-42");
    expect((listed.data as { games: unknown[] }).games[1]).toEqual({ id: "game-42", title: "Slime Hop", author: "Sam", authorId: "author-0", url: "https://tibum.example/g/game-42", playUrl: `${cloud.url}/play/game-42/`, coverUrl: `${cloud.url}/covers/game-42.png`, views: 1200, likes: 31, comments: 0, publishedAt: expect.any(String), firstListedAt: expect.any(String), description: "Slime Hop, a game by Sam" , remixable: false, license: "all-rights-reserved", remixes: 0, remixStarts: 0 });
    expect(cloud.seen.at(-1)).toEqual({ method: "GET", path: "/v1/community/games", signedIn: true });
    expect(((await client().run("community", { limit: 1 })).data as { games: unknown[] }).games).toHaveLength(1);
    // Signed out, it still lists them, asking without a sign-in.
    rmSync(path.join(home, "account.json"));
    await engine!.close();
    engine = await startEngine({ home, modules: [projectModule(), shareModule()] });
    expect((await client().run("community", {})).text).toContain("Slime Hop  by Sam");
    expect(cloud.seen.at(-1)).toEqual({ method: "GET", path: "/v1/community/games" });
  });

  test("signed out, a refused sign-in or no cloud set up each say what to do", async () => {
    write("index.html", "x");
    write("tibum.json", "{}");
    const account = JSON.parse(readFileSync(path.join(home, "account.json"), "utf8"));
    writeFileSync(path.join(home, "account.json"), JSON.stringify({ ...account, accessToken: "stale" }));
    await engine!.close();
    engine = await startEngine({ home, modules: [projectModule(), shareModule()] });
    await expect(client().run("share", {}, { yes: true })).rejects.toMatchObject({ body: { code: "auth_required", next: "omg account login" } });
    rmSync(path.join(home, "account.json"));
    await engine!.close();
    engine = await startEngine({ home, modules: [projectModule(), shareModule()] });
    await expect(client().run("share", {})).rejects.toMatchObject({ body: { code: "auth_required", message: "Sharing needs you signed in to OpenStage." } });
    delete process.env.OMG_CLOUD_URL;
    await expect(client().run("share", {})).rejects.toMatchObject({ body: { code: "unavailable", next: "omg config set cloud.url <url>" } });
  });
});

describe("omg multiplayer", () => {
  beforeEach(async () => {
    engine = await startEngine({ home, modules: [projectModule(), shareModule(), previewModule()] });
    await client(home).run("project_new", { folder: "game" });
    addGame(path.join(home, "game"));
  });
  const client = (cwd = game) => new EngineClient({ url: engine!.url, token: engine!.token, cwd });
  const manifest = () => JSON.parse(readFileSync(path.join(game, "manifest.json"), "utf8")) as { multiplayer: Record<string, unknown> };
  const turnRules = `import { defineGame } from "../tibum/define-game.js";
import { LIMIT } from "./limit";
export default defineGame({
  players: { min: 2, max: 3 },
  setup: () => ({ remaining: LIMIT }),
  moves: { take: (G, ctx, { count }) => { if (count < 1 || count > 3) throw new Error("Take 1 to 3."); G.remaining -= count; } },
});
`;

  test("setup writes the SDK, the room client and the deployment for built-in rules, owner rooms and the game's own", async () => {
    const gomoku = await client().run("multiplayer_setup", { rules: "gomoku" });
    expect(gomoku.text).toContain("Set up turn-based rooms for 2 players (invite or public): the gomoku rules run on the game service.");
    for (const file of ["client.js", "multiplayer.js", "AGENT_GUIDE.md", "define-game.js", "testing.js", "testing.d.ts"]) expect(existsSync(path.join(game, "tibum", file))).toBe(true);
    expect(manifest().multiplayer).toMatchObject({ mode: "turn-based", adapterId: "gomoku", deploymentId: "local-gomoku-2p-v1", maxClients: 2, serverUrl: "http://127.0.0.1:43139", gameId: expect.stringMatching(/^local-/) });
    expect((await client().run("multiplayer_setup", { rules: "roam" })).data).toMatchObject({ multiplayer: { roomPolicy: "drop-in", deploymentId: "local-roam-4p-dropin-v1", reconnectSeconds: 15 } });
    expect((await client().run("multiplayer_setup", { rules: "owner", players: 3, tick: 50 })).data).toMatchObject({ multiplayer: { adapterId: "owner", tickMs: 50, deploymentId: "local-owner-50ms-3p-v1" } });
    await expect(client().run("multiplayer_setup", { rules: "gomoku", dropIn: true })).rejects.toMatchObject({ body: { message: expect.stringContaining("Drop-in rooms need realtime rules") } });
    await expect(client().run("multiplayer_setup", { rules: "gomoku", players: 4 })).rejects.toMatchObject({ body: { message: "gomoku rooms hold exactly 2 players." } });
    // The game's own rules: read in a worker (TypeScript's ./x import finds x.ts), turn-based ones run on the host.
    await expect(client().run("multiplayer_setup", { rules: "custom" })).rejects.toMatchObject({ body: { message: expect.stringContaining("Write server/rules.js first") } });
    write("server/rules.ts", turnRules);
    write("server/limit.ts", "export const LIMIT: number = 21;\n");
    await expect(client().run("multiplayer_setup", { rules: "custom" })).rejects.toMatchObject({ body: { message: expect.stringContaining("This game has no build step") } });
    rmSync(path.join(game, "server/rules.ts"));
    write("server/rules.js", turnRules);
    expect((await client().run("multiplayer_setup", { rules: "custom" })).data).toMatchObject({ rules: "server/rules.js", multiplayer: { adapterId: "host", mode: "turn-based", maxClients: 3, deploymentId: "local-host-turn-based-3p-v1" } });
    write("server/rules.js", `import { defineRealtimeGame } from "@tibum/game-sdk/game";\nexport default defineRealtimeGame({ players: { min: 2, max: 8 }, tickMs: 40, setup: () => ({}), input: () => {}, tick: () => {} });\n`);
    expect((await client().run("multiplayer_setup", { rules: "custom" })).data).toMatchObject({ multiplayer: { adapterId: "lockstep", mode: "realtime", tickMs: 40, deploymentId: "local-lockstep-40ms-4p-v1" } });
    write("server/rules.js", "export default { players: {} };\n");
    await expect(client().run("multiplayer_setup", { rules: "custom" })).rejects.toMatchObject({ body: { message: expect.stringContaining("The rules file must export default defineGame") } });
    write("server/rules.js", "while (true) {}\n");
    const started = Date.now();
    await expect(client().run("multiplayer_setup", { rules: "custom" })).rejects.toMatchObject({ body: { message: expect.stringContaining("took longer than 10 seconds") } });
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 30_000);

  test("omg multiplayer test runs the rules' tests and fails with the failures", async () => {
    await expect(client().run("multiplayer_test", {})).rejects.toMatchObject({ body: { message: expect.stringContaining("Write server/rules.test.ts first") } });
    write("server/rules.js", turnRules);
    write("server/limit.js", "export const LIMIT = 21;\n");
    await client().run("multiplayer_setup", { rules: "custom" });
    const tests = (broken: boolean) => `import assert from "node:assert";
import { test, simulateRoom } from "../tibum/testing.js";
import rules from "./rules.js";
test("take works", () => { simulateRoom(rules, { players: ["a", "b"] }).start().move("a", "take", { count: 2 }); });
test("too many is refused", () => { const room = simulateRoom(rules, { players: ["a", "b"] }).start(); assert.throws(() => room.move("a", "take", { count: 9 }), /Take 1 to 3/); });
${broken ? 'test("broken", () => assert.equal(1, 2));' : ""}
`;
    write("server/rules.test.ts", tests(false));
    expect((await client().run("multiplayer_test", {})).text).toBe("server/rules.test.ts: 2 passed, 0 failed.\nok - take works\nok - too many is refused");
    write("server/rules.test.ts", tests(true));
    await expect(client().run("multiplayer_test", {})).rejects.toMatchObject({ body: { message: expect.stringContaining("2 passed, 1 failed.") } });
  }, 30_000);

  test("the preview registers the deployment with the local service and serves its address", async () => {
    await client().run("multiplayer_setup", { rules: "arena" });
    const url = (await client().run("preview", {})).text;
    const served = (await (await fetch(new URL("manifest.json", url))).json()) as { multiplayer: { serverUrl: string; gameId: string; deploymentId: string }; cloud: { serverUrl: string } };
    expect(served.multiplayer).toMatchObject({ serverUrl: served.cloud.serverUrl.slice(0, -1), gameId: manifest().multiplayer.gameId, deploymentId: "local-arena-4p-v1" });
    const rooms = (deploymentId: string) => fetch(new URL(`v1/games/${served.multiplayer.gameId}/rooms?deploymentId=${deploymentId}`, served.cloud.serverUrl));
    expect((await rooms("local-arena-4p-v1")).status).toBe(200);
    expect((await rooms("local-gomoku-2p-v1")).status).toBe(404);
  });
});
