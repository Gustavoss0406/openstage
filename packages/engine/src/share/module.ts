// Sharing a game: `omg share publish` uploads it to OpenStage and lists it in the
// community, as OpenStage's Publish does, with a link anyone can play; again, it
// uploads a new version behind the same link. There are no unlisted shares, so
// the cloud isn't free hosting. `omg share remove` deletes it. Both reach other
// people, so both are `public`: without --yes they only preview, without
// building or the network.
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { UNTITLED_PROJECT } from "@omg/protocol";
import { Type } from "typebox";
import type { MultiplayerManifestConfig } from "@tibum/game-sdk/protocol";
import { defineEntry, type CallContext } from "../core/entry.ts";
import { EngineError } from "../core/errors.ts";
import { parseStored, refuseUnreadable, writeStoredAsync } from "../core/stored.ts";
import type { EngineModule } from "../core/module.ts";
import { chosenCover, chosenTitle, projectRoot } from "../project/paths.ts";
import { ProjectRegistry } from "../project/registry.ts";
import { ensureWebBuild, webBuildOf } from "../project/web.ts";
import { Cloud, CloudError, LICENSES, type CloudComment, type CloudGame, type CloudProfile, type CommunityGame, type License, type MyGame, type RemixPolicy } from "./cloud.ts";
import { COVER_PATH, coverWebp, shareCover } from "./cover.ts";
import { buildGame, formatBytes, gameContents, MAX_SHARE_BYTES, uploadFiles, writeZip, type GameContents } from "./pack.ts";
import { multiplayerSetup, multiplayerTest } from "./multiplayer.ts";
import { gameSdkSetup, gameService, localMultiplayer, registerDeployment, sharedManifest } from "./sdk.ts";
import { relativePath } from "../core/relative.ts";
import { playableUrl, playRoute, PLAY_ROUTE } from "./play.ts";
import { ORIGINAL_HELP, shrinkGame } from "./shrink.ts";
import { LICENSE_NAMES, makeRemix, MAX_SOURCE_BYTES, readOrigin, remixSource, type Origin } from "./remix.ts";
import { projectSteps } from "../chat/continuity.ts";
import { builtLabel, builtWith } from "./built.ts";

const LISTED = 20;

/** Where the shared game is, in the project's .tibum/ (never part of what shares). */
interface Shared {
  version: 1;
  cloud: string;
  publisherId: string;
  gameId: string;
  title: string;
  /** What the community shows under the title, as last shared from here. */
  description?: string;
  /** The end of its page's address. */
  name?: string;
  url: string;
  sharedAt: string;
  /** Whether others may remix it, and the license, as last shared from here. */
  remix?: RemixPolicy;
  license?: License;
}

/** The title and description a share asks for; left out, a new game takes the page's title and none. */
interface About {
  title?: string;
  description?: string;
  remix?: RemixPolicy;
  license?: License;
  /** What changed in this version, for the community and remixers. */
  notes?: string;
  /** Pictures and textures go as they are, however heavy. */
  original?: boolean;
}

/** What a share takes for remixes: asked for, else as last shared, else off and all rights reserved. */
const remixOf = (about: About, before: Shared | undefined) => ({ remix: about.remix ?? before?.remix ?? "off", license: about.license ?? before?.license ?? "all-rights-reserved" }) as { remix: RemixPolicy; license: License };

const remixInput = {
  remix: Type.Optional(Type.Union([Type.Literal("on"), Type.Literal("off")], { description: "on lets anyone signed in remix it: take a copy of the project's files and continue it as their own game, crediting you; off (the default) only lets people play it" })),
  license: Type.Optional(Type.Union(LICENSES.map((each) => Type.Literal(each)), { description: `Under which terms others may reuse it: ${LICENSES.join(", ")} (all-rights-reserved by default: remixes here, with credit, but no reuse elsewhere)` })),
};

/** The cloud's rule for a page name (its game-names contract): stored lowercase. */
const PAGE_NAME = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
const PAGE_NAME_RULES = "Use 3 to 32 lowercase letters, digits and hyphens, starting and ending with a letter or digit.";

const stateFile = (root: string) => path.join(root, ".tibum", "share.json");

/** The last share; a share.json this version can't read stops sharing, which would list the game again. */
async function readShared(root: string): Promise<Shared | undefined> {
  const text = await readFile(stateFile(root), "utf8").catch(() => undefined);
  const stored = parseStored(text, undefined as Shared | undefined, (value) =>
    value.version === 1 && typeof value.gameId === "string" && typeof value.url === "string" ? (value as unknown as Shared) : undefined);
  refuseUnreadable(stored, ".tibum/share.json");
  return stored.value;
}

/** The game's <title> (when customized), else tibum.json's title, else its folder's name. */
async function gameTitle(root: string): Promise<string> {
  const folder = path.basename(root);
  const html = await readFile(path.join(root, "index.html"), "utf8").catch(() => "");
  const pageTitle = /<title>([^<]*)<\/title>/i
    .exec(html)?.[1]
    ?.replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&(amp|lt|gt|quot);/g, (_, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"' })[name]!)
    .trim();
  const projectTitle = await chosenTitle(root);
  const customTitle = projectTitle && projectTitle !== UNTITLED_PROJECT ? projectTitle : undefined;
  const chosen = pageTitle && pageTitle !== folder ? pageTitle : (customTitle ?? (pageTitle || folder));
  return chosen.slice(0, 200);
}

export function describeContents(contents: GameContents, root: string): string {
  if (contents.source === "unbuilt")
    return `The game hasn't been built yet. Sharing runs \`${contents.build}\` first, then shares what it puts in ${contents.plugin ? `${relativePath(root, contents.folder)}/` : "dist/, build/ or out/"}.`;
  const again = contents.plugin ? `sharing runs \`${contents.build}\` again first if the game changed` : `sharing runs \`${contents.build}\` again first`;
  const from = contents.source === "build" ? `the last build in ${relativePath(root, contents.folder)}/ (${again})` : "the game's folder";
  const lines = [`${contents.files.length} file${contents.files.length === 1 ? "" : "s"}, ${formatBytes(contents.bytes)}, from ${from}:`];
  const width = Math.max(...contents.files.slice(0, LISTED).map((file) => file.path.length));
  for (const file of contents.files.slice(0, LISTED)) lines.push(`  ${file.path.padEnd(width)}  ${formatBytes(file.bytes)}`);
  const rest = contents.files.slice(LISTED);
  if (rest.length) lines.push(`  … and ${rest.length} more, ${formatBytes(rest.reduce((total, file) => total + file.bytes, 0))}`);
  if (contents.bytes > MAX_SHARE_BYTES) lines.push(`That is more than the ${formatBytes(MAX_SHARE_BYTES)} sharing takes.`);
  return lines.join("\n");
}

const who = (user: { name?: string; email?: string; id: string }) => user.name ?? user.email ?? user.id;

/** A share's title and description as asked: a title is trimmed (blank is none), a description too. */
const aboutOf = (input: { title?: string; description?: string; remix?: "on" | "off"; license?: License; notes?: string; original?: boolean }): About => ({
  ...(input.title?.trim() ? { title: input.title.trim() } : {}),
  ...(input.description !== undefined ? { description: input.description.trim() } : {}),
  ...(input.remix ? { remix: input.remix === "on" ? "remix" : "off" } : {}),
  ...(input.license ? { license: input.license } : {}),
  ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
  ...(input.original ? { original: true } : {}),
});

/** What a share says about remixes: who may, under what, and what goes with it. */
function remixLines(chosen: { remix: RemixPolicy; license: License }, origin: Origin | undefined, source?: { files: number; bytes: number }): string[] {
  const lines = [];
  if (origin) lines.push(`A remix of "${origin.title}" by ${origin.author.name || "its creator"}: the community shows where it came from and credits them.`);
  if (chosen.remix === "remix") {
    lines.push(`Remixes: on, under ${LICENSE_NAMES[chosen.license]}. Anyone signed in can take a copy of the project's files${source ? ` (${source.files} files, ${formatBytes(source.bytes)})` : ""} and the list of what you asked your agent for (not your chats), and continue it as their own game; yours stays as it is. Assets from libraries keep their own licenses (CREDITS.md).`);
    if (source && source.bytes > MAX_SOURCE_BYTES) lines.push(`The project's files are more than the ${formatBytes(MAX_SOURCE_BYTES)} a remix takes: remove large files, or share with remixes off.`);
  } else lines.push("Remixes: off. People can play it, not take its files.");
  return lines;
}

/** The page address with `name` for the one it has now, when that one ends in its current name. */
function pageAt(url: string, current: string | undefined, name: string): string | undefined {
  if (!current || !url.endsWith(`/${current}`)) return undefined;
  return `${url.slice(0, -current.length)}${name}`;
}

export function shareModule(options: { fetch?: typeof fetch } = {}): EngineModule {
  return ({ home, catalog, config, account, files }) => {
    const cloud = new Cloud(config, account, options.fetch);
    files(PLAY_ROUTE, playRoute(home, config, options.fetch));
    /** A game's community entry, with a link this engine can play. */
    const communityGame = (game: CommunityGame) => listedGame({ ...game, playUrl: playableUrl(home, config, game.playUrl) });
    /** The earlier share, if it was to this cloud by this account. */
    const earlier = async (root: string, publisherId: string, url: string) => {
      const shared = await readShared(root);
      return shared && shared.cloud === url && shared.publisherId === publisherId ? shared : undefined;
    };
    const cloudFailure = (cause: unknown) => (cause instanceof CloudError ? cause.toEngineError() : cause);
    /** Where this project was remixed from, when it was from this cloud. */
    const originHere = async (root: string, url: string) => {
      const origin = await readOrigin(root);
      return origin && origin.cloud === url ? origin : undefined;
    };
    const save = (root: string, state: Shared) => writeStoredAsync(stateFile(root), state);

    /** What `share` would upload, for its preview. */
    const preview = async (cwd: string | undefined, about: About = {}) => {
      const root = await projectRoot(cwd ?? process.cwd());
      const { url, user } = cloud.ready();
      const contents = await gameContents(root, await webBuildOf(home, catalog, root));
      const before = await earlier(root, user.id, url);
      const title = about.title ?? before?.title ?? (await gameTitle(root));
      const description = about.description ?? before?.description ?? "";
      const cover = await shareCover(root);
      const coverLine = cover ? `Cover: ${path.relative(root, cover).split(path.sep).join("/")}` : "No cover: choose a picture in the project's assets, or playtest once (omg play).";
      const rooms = localMultiplayer(await readFile(path.join(contents.folder, "manifest.json"), "utf8").then((text) => JSON.parse(text) as unknown, () => undefined));
      const roomsLine = rooms ? [`Rooms for up to ${rooms.maxClients} players go online with it, on OpenStage's game service.`] : [];
      const head = before
        ? `Shares a new version of "${title}" as ${who(user)}, at ${before.url}.`
        : `Shares "${title}" as ${who(user)} in OpenStage's community: anyone can find it and play it.`;
      const chosen = remixOf(about, before);
      const origin = await originHere(root, url);
      const source = chosen.remix === "remix" ? await remixSource(root, { title, author: who(user), steps: [] }) : undefined;
      return {
        text: [head, coverLine, ...roomsLine, ...remixLines(chosen, origin, source ? { files: source.files.length, bytes: source.bytes } : undefined), describeContents(contents, root)].join("\n"),
        data: { title, description, ...chosen, ...(origin ? { remixedFrom: { gameId: origin.gameId, title: origin.title, author: origin.author.name } } : {}), ...(source ? { remixFiles: source.files.length, remixBytes: source.bytes } : {}), ...(before?.name ? { name: before.name } : {}), ...(before ? { sharedAt: before.sharedAt } : {}), ...(cover ? { coverFrom: (await chosenCover(root)) ? "chosen" : "playtest" } : {}), ...(rooms ? { multiplayer: { mode: rooms.mode, maxClients: rooms.maxClients } } : {}), ...(cover ? { cover: path.relative(root, cover).split(path.sep).join("/") } : {}), ...(before ? { url: before.url, gameId: before.gameId } : {}), source: contents.source, files: contents.files, bytes: contents.bytes, ...(contents.build ? { build: contents.build } : {}) },
      };
    };

    /** Builds and uploads the game as a new version, making the game first if needed, and lists it. */
    const upload = async (cwd: string | undefined, context: CallContext, about: About = {}) => {
      const root = await projectRoot(cwd ?? process.cwd());
      const { url: cloudUrl, user } = cloud.ready();
      const web = await ensureWebBuild(home, catalog, root, context);
      let contents = await gameContents(root, web);
      if (contents.build && !web) {
        await buildGame(root, context.signal, { install: true, progress: context.progress });
        contents = await gameContents(root);
        if (contents.source === "unbuilt") throw new EngineError("failed", `${contents.build} finished without an index.html in dist/, build/ or out/.`);
      }
      const temporary = await mkdtemp(path.join(os.tmpdir(), "omg-share-"));
      let made: string | undefined;
      try {
        const before = await earlier(root, user.id, cloudUrl);
        let game = before ? await cloud.game(before.gameId, context.signal) : undefined;
        const again = !!game;
        const chosen = remixOf(about, before);
        const origin = await originHere(root, cloudUrl);
        let lineageLost = false;
        // A remix names where it came from; the cloud checks it may and records the lineage. When the original can't
        // be named any more (deleted, or remixes turned off since), the remix still shares, and says so.
        const make = async () => {
          const title = about.title ?? (await gameTitle(root));
          if (!origin) return cloud.createGame(title, about.description ?? "", context.signal);
          try {
            return await cloud.createGame(title, about.description ?? "", context.signal, { gameId: origin.gameId, deploymentId: origin.deploymentId });
          } catch (cause) {
            if (!(cause instanceof CloudError) || ![403, 404, 409].includes(cause.status)) throw cause;
            lineageLost = true;
            return cloud.createGame(title, about.description ?? "", context.signal);
          }
        };
        // A game with the SDK's manifest names itself in it, so the game is made before its files are listed.
        const sdk = contents.files.some((entry) => entry.path === "manifest.json");
        if (!game && sdk) made = (game = await make()).id;
        context.progress("Checking the files");
        const replaced = about.original ? {} : await shrinkGame(contents.folder, contents.files, { signal: context.signal, progress: context.progress });
        if (sdk) {
          // Rooms set up on this computer go online with the game, registered as its publisher.
          const register = async (local: MultiplayerManifestConfig, gamesUrl: string) => {
            context.progress("Putting the rooms online");
            return registerDeployment(gamesUrl, game!.id, account, local, context.signal, options.fetch);
          };
          replaced["manifest.json"] = (await sharedManifest(contents.folder, { id: game!.id, cloudUrl, gamesUrl: gameService(config.get("games.url").value), pageUrl: game!.pageUrl }, register))!;
        }
        // The cover goes where the cloud looks for it; without one (or a browser to draw it) the game still shares.
        const coverFile = await shareCover(root);
        const cover = coverFile ? await coverWebp(coverFile, context.signal) : undefined;
        const files = cover ? [...contents.files.filter((entry) => entry.path !== COVER_PATH), { path: COVER_PATH, bytes: cover.length }] : contents.files;
        if (cover) replaced[COVER_PATH] = cover;
        const listed = await uploadFiles(contents.folder, files, replaced);
        const bytes = listed.reduce((total, entry) => total + entry.bytes, 0);
        // For remixes, the project's own files too, with how the game was made.
        let source: { file: string; bytes: number; sha256: string; files: number } | undefined;
        if (chosen.remix === "remix") {
          context.progress("Packing the project's files for remixes");
          const taken = await remixSource(root, { title: about.title ?? before?.title ?? (await gameTitle(root)), author: who(user), steps: await projectSteps(root) });
          if (taken.bytes > MAX_SOURCE_BYTES)
            throw new EngineError("invalid_input", `The project's files are ${formatBytes(taken.bytes)}, more than the ${formatBytes(MAX_SOURCE_BYTES)} a remix takes. Remove large files, or share with --remix off.`);
          const sourceFile = path.join(temporary, "source.zip");
          source = { file: sourceFile, files: taken.files.length, ...(await writeZip(root, taken.files, sourceFile, MAX_SOURCE_BYTES, taken.replaced, "remixing")) };
        }
        if (!game) made = (game = await make()).id;
        context.progress(`Uploading ${formatBytes(bytes + (source?.bytes ?? 0))}`);
        const { game: deployed, deployment } = await cloud.publish(game.id, listed, {
          ...(source ? { source } : {}),
          ...(about.notes ? { notes: about.notes } : {}),
          builtWith: builtWith(root),
          ...(context.signal ? { signal: context.signal } : {}),
          progress: (sent, total) => context.progress(`Uploading ${formatBytes(sent)} of ${formatBytes(total)}`),
        });
        let shared = deployed;
        // Update live title, description, remixes or license only after the new version uploads, keeping the rest as it is.
        const remixChanged = (deployed.remixPolicy ?? "off") !== chosen.remix || (deployed.license ?? "all-rights-reserved") !== chosen.license;
        if ((again && (about.title !== undefined || about.description !== undefined)) || remixChanged) {
          shared = await cloud.updateGame(
            shared.id,
            {
              title: about.title ?? shared.title,
              description: about.description ?? shared.description ?? game.description ?? before?.description ?? "",
              ...(remixChanged ? { remixPolicy: chosen.remix, license: chosen.license } : {}),
            },
            context.signal,
          );
        }
        // Every share is listed, again too: one shared before listing came in, or taken out on the website, goes back.
        context.progress("Listing");
        await cloud.setListing(shared.id, "listed", context.signal);
        made = undefined;
        const link = shared.pageUrl ?? shared.playUrl;
        const description = shared.description ?? game.description ?? about.description ?? before?.description ?? "";
        const name = shared.name ?? game.name;
        const state: Shared = { version: 1, cloud: cloudUrl, publisherId: user.id, gameId: shared.id, title: shared.title, description, ...(name ? { name } : {}), url: link, sharedAt: deployment.publishedAt, ...chosen };
        await save(root, state);
        return { root, state, again, deployment, playUrl: playableUrl(home, config, shared.playUrl), files: contents.files.length, bytes, cover: !!cover, source, origin, lineageLost, remixedFrom: shared.remixedFrom };
      } catch (cause) {
        // A game made for this upload that never got listed goes again: the next try starts clean, and nothing stays unlisted.
        if (made) await cloud.deleteGame(made).catch(() => {});
        throw cloudFailure(cause);
      } finally {
        await rm(temporary, { recursive: true, force: true });
      }
    };

    const result = (uploaded: Awaited<ReturnType<typeof upload>>, verb: string) => {
      const notes = [
        uploaded.state.remix === "remix" ? (uploaded.source ? `Others can remix it, under ${LICENSE_NAMES[uploaded.state.license ?? "all-rights-reserved"]}.` : "") : "",
        uploaded.remixedFrom ? `Shown as a remix of "${uploaded.remixedFrom.title}" by ${uploaded.remixedFrom.authorName || "its creator"}.` : "",
        uploaded.lineageLost && uploaded.origin ? `"${uploaded.origin.title}" can't be named as its origin any more (deleted, or its remixes turned off), so the community doesn't link them; the project still records it.` : "",
      ].filter(Boolean);
      return {
        text: [`${verb} "${uploaded.state.title}" in OpenStage's community: ${uploaded.state.url}`, ...notes].join("\n"),
        links: [uploaded.state.url],
        data: {
          gameId: uploaded.state.gameId,
          deploymentId: uploaded.deployment.id,
          title: uploaded.state.title,
          description: uploaded.state.description ?? "",
          ...(uploaded.state.name ? { name: uploaded.state.name } : {}),
          url: uploaded.state.url,
          playUrl: uploaded.playUrl,
          files: uploaded.files,
          bytes: uploaded.bytes,
          cover: uploaded.cover,
          remix: uploaded.state.remix ?? "off",
          license: uploaded.state.license ?? "all-rights-reserved",
          ...(uploaded.remixedFrom ? { remixedFrom: uploaded.remixedFrom } : {}),
        },
      };
    };

    /** The game this project shared from this account, for unshare. */
    const sharedGame = async (cwd: string | undefined) => {
      const root = await projectRoot(cwd ?? process.cwd());
      const { url, user } = cloud.ready();
      const before = await earlier(root, user.id, url);
      if (!before) throw new EngineError("not_found", "This project hasn't been shared from this account.", { next: "omg share publish" });
      return { root, before };
    };

    /** The projects on this computer that shared from this account, by game. */
    const sharedProjects = async (publisherId: string, url: string): Promise<Map<string, { root: string; shared: Shared }>> => {
      const found = new Map<string, { root: string; shared: Shared }>();
      for (const project of await ProjectRegistry.for(home).list()) {
        if (project.missing) continue;
        const shared = await earlier(project.root, publisherId, url);
        if (shared) found.set(shared.gameId, { root: project.root, shared });
      }
      return found;
    };

    const myGames = async (signal: AbortSignal | undefined): Promise<MyGame[]> => {
      try {
        return (await cloud.myProfile(signal)).games;
      } catch (cause) {
        throw cloudFailure(cause);
      }
    };

    /** A comment's text as it would be posted; throws when it can't be, or nobody is signed in to post it. */
    const commentText = (text: string) => {
      if (!account.user()) throw new EngineError("auth_required", "Commenting needs you signed in to OpenStage.", { next: "omg account login" });
      const trimmed = text.trim();
      if (!trimmed) throw new EngineError("invalid_input", "The comment is empty.");
      if ([...trimmed].length > COMMENT_MAX) throw new EngineError("invalid_input", `A comment is at most ${COMMENT_MAX} characters; this one has ${[...trimmed].length}.`);
      return trimmed;
    };

    /** The shared game `share edit` and `unshare` act on: named by its id from anywhere, else this project's. */
    const sharedTarget = async (game: string | undefined, cwd: string | undefined, signal: AbortSignal | undefined): Promise<{ root?: string; gameId: string; title: string; url: string }> => {
      if (!game) {
        const { root, before } = await sharedGame(cwd);
        return { root, gameId: before.gameId, title: before.title, url: before.url };
      }
      const { url, user } = cloud.ready();
      const local = (await sharedProjects(user.id, url)).get(game);
      if (local) return { root: local.root, gameId: game, title: local.shared.title, url: local.shared.url };
      const listed = (await myGames(signal)).find((each) => each.id === game);
      if (!listed) throw new EngineError("not_found", `You have no shared game ${game}.`, { next: "omg share list" });
      return { gameId: game, title: listed.title, url: listed.pageUrl ?? listed.playUrl };
    };

    /** The game `share edit` changes, and its title and description after: the cloud's now, where the input leaves one out. */
    const edit = async (input: { game?: string; title?: string; description?: string; remix?: "on" | "off"; license?: License }, cwd: string | undefined, signal: AbortSignal | undefined) => {
      const asked = aboutOf(input);
      if (asked.title === undefined && asked.description === undefined && !asked.remix && !asked.license) throw new EngineError("invalid_input", "Nothing to change: give --title, --description, --remix or --license.");
      const target = await sharedTarget(input.game, cwd, signal);
      let now: CloudGame | undefined;
      try {
        now = await cloud.game(target.gameId, signal);
      } catch (cause) {
        throw cloudFailure(cause);
      }
      if (!now) throw new EngineError("not_found", `You have no shared game ${target.gameId}.`, { next: "omg share list" });
      return {
        target,
        about: {
          title: asked.title ?? now.title,
          description: asked.description ?? now.description ?? "",
          ...(asked.remix || asked.license ? { remixPolicy: asked.remix ?? now.remixPolicy ?? "off", license: asked.license ?? now.license ?? "all-rights-reserved" } : {}),
        } as { title: string; description: string; remixPolicy?: RemixPolicy; license?: License },
      };
    };

    catalog.register(gameSdkSetup);
    catalog.register(multiplayerSetup);
    catalog.register(multiplayerTest);
    catalog.register(
      defineEntry({
        name: "share",
        command: ["share", "publish"],
        summary: "Share the game in OpenStage's community, with a link anyone can play",
        description:
          "Uploads the game to OpenStage and lists it in the community, where anyone can find and play it; there are no unlisted shares. With --remix on, it also uploads the project's files (not its chats) so others can remix it: continue it as their own game, which the community shows as a remix crediting you; --license says the terms. A remixed project shares as a remix of its origin. Sharing again uploads a new version behind the same link. `omg share remove` takes it down. A static game shares its folder; a game with package.json is built first and shares dist/, build/ or out/. Never .tibum/, dotfiles, node_modules, tibum.json or agent files. Without --yes it lists what would go, without building or uploading.",
        risk: "public",
        scope: "project",
        input: Type.Object({
          title: Type.Optional(Type.String({ minLength: 1, maxLength: 200, description: "Its title in the community; a new game takes the page's <title>, and one shared before keeps its own" })),
          description: Type.Optional(Type.String({ maxLength: 2000, description: "What the community shows under the title; one shared before keeps its own" })),
          ...remixInput,
          notes: Type.Optional(Type.String({ maxLength: 2000, description: "What changed in this version, shown with it" })),
          original: Type.Optional(Type.Boolean({ description: ORIGINAL_HELP })),
        }),
        preview: (input, context) => preview(context.cwd, aboutOf(input)),
        async run(input, context) {
          const uploaded = await upload(context.cwd, context, aboutOf(input));
          return result(uploaded, uploaded.again ? "Shared a new version of" : "Shared");
        },
      }),
      defineEntry({
        name: "share_name",
        command: ["share", "rename"],
        summary: "Change the end of the shared game's page address",
        description: `Gives the game this project shared a new page name, <site>/g/<name>. ${PAGE_NAME_RULES} The address it had keeps leading to it until it is renamed again. Without --yes it only checks that the name is free.`,
        risk: "public",
        scope: "project",
        positional: ["name"],
        input: Type.Object({ name: Type.String({ minLength: 1, maxLength: 64, description: "The new name" }) }),
        async preview(input, context) {
          const { before } = await sharedGame(context.cwd);
          const name = input.name.trim().toLowerCase();
          if (name === before.name) return { text: `"${before.title}" is already at ${before.url}.`, data: { name, url: before.url, available: true } };
          if (!PAGE_NAME.test(name)) throw new EngineError("invalid_input", PAGE_NAME_RULES);
          let answer: Awaited<ReturnType<Cloud["nameAvailability"]>>;
          try {
            answer = await cloud.nameAvailability(name, before.gameId, context.signal);
          } catch (cause) {
            throw cloudFailure(cause);
          }
          if (!answer.available)
            throw new EngineError(answer.reason === "taken" ? "conflict" : "invalid_input", answer.reason === "taken" ? "Another game has this name." : answer.reason === "reserved" ? "This name is reserved." : PAGE_NAME_RULES);
          const url = pageAt(before.url, before.name, name);
          return { text: `Moves "${before.title}" to ${url ?? `the page name ${name}`}; ${before.url} keeps leading to it until it is renamed again.`, data: { name, available: true, ...(url ? { url } : {}) } };
        },
        async run(input, context) {
          const { root, before } = await sharedGame(context.cwd);
          const name = input.name.trim().toLowerCase();
          if (!PAGE_NAME.test(name)) throw new EngineError("invalid_input", PAGE_NAME_RULES);
          let game: CloudGame;
          try {
            game = await cloud.setName(before.gameId, name, context.signal);
          } catch (cause) {
            if (cause instanceof CloudError) {
              if (cause.cloudCode === "name_taken") throw new EngineError("conflict", "Another game has this name.");
              if (cause.cloudCode === "name_reserved") throw new EngineError("invalid_input", "This name is reserved.");
              if (cause.cloudCode === "name_invalid") throw new EngineError("invalid_input", PAGE_NAME_RULES);
            }
            throw cloudFailure(cause);
          }
          const url = game.pageUrl ?? before.url;
          await save(root, { ...before, name: game.name ?? name, url });
          return { text: `"${before.title}" is now at ${url}`, links: [url], data: { gameId: before.gameId, name: game.name ?? name, url } };
        },
      }),
      defineEntry({
        name: "share_edit",
        command: ["share", "edit"],
        summary: "Change the shared game's title, description, remixes or license",
        description: "Changes what the community shows for the game this project shared (or the one --game names, from anywhere; `omg share list` lists them), without sharing it again. Without --yes it only says what would change.",
        risk: "public",
        scope: "project",
        input: Type.Object({
          game: Type.Optional(Type.String({ minLength: 1, description: "A shared game's id, as `omg share list` lists it; this project's by default" })),
          title: Type.Optional(Type.String({ minLength: 1, maxLength: 200, description: "Its new title" })),
          description: Type.Optional(Type.String({ maxLength: 2000, description: "Its new description; empty for none" })),
          ...remixInput,
        }),
        async preview(input, context) {
          const { target, about } = await edit(input, context.cwd, context.signal);
          const remix = about.remixPolicy
            ? about.remixPolicy === "remix"
              ? ` Others can remix it, under ${LICENSE_NAMES[about.license ?? "all-rights-reserved"]} (a version shared with remixes off has no files to remix: share it again). Remixes already made stay theirs.`
              : " Nobody can start a remix of it any more; remixes already made stay theirs."
            : "";
          return { text: `Shows "${target.title}" in the community as "${about.title}"${about.description ? `: ${about.description}` : ", with no description"}.${remix}`, data: { gameId: target.gameId, ...about } };
        },
        async run(input, context) {
          const { target, about } = await edit(input, context.cwd, context.signal);
          try {
            await cloud.updateGame(target.gameId, about, context.signal);
          } catch (cause) {
            throw cloudFailure(cause);
          }
          const before = target.root ? await readShared(target.root) : undefined;
          const { remixPolicy, license, ...shown } = about;
          if (target.root && before) await save(target.root, { ...before, ...shown, ...(remixPolicy ? { remix: remixPolicy } : {}), ...(license ? { license } : {}) });
          return { text: `"${about.title}" is updated in the community: ${target.url}`, links: [target.url], data: { gameId: target.gameId, ...about, url: target.url } };
        },
      }),
      defineEntry({
        name: "unshare",
        command: ["share", "remove"],
        summary: "Take a shared game down",
        description: "Deletes the game this project shared from OpenStage (or the one --game names, from anywhere; `omg share list` lists them): its link stops working. The project itself is untouched. Without --yes it only says what would go.",
        risk: "public",
        scope: "project",
        input: Type.Object({ game: Type.Optional(Type.String({ minLength: 1, description: "A shared game's id, as `omg share list` lists it; this project's by default" })) }),
        async preview(input, context) {
          const target = await sharedTarget(input.game, context.cwd, context.signal);
          return { text: `Deletes "${target.title}" from OpenStage: ${target.url} stops working.`, data: { gameId: target.gameId, url: target.url } };
        },
        async run(input, context) {
          const target = await sharedTarget(input.game, context.cwd, context.signal);
          try {
            if (await cloud.game(target.gameId, context.signal)) await cloud.deleteGame(target.gameId, context.signal);
          } catch (cause) {
            throw cloudFailure(cause);
          }
          if (target.root) await rm(stateFile(target.root), { force: true });
          return { text: `Deleted "${target.title}". ${target.url} no longer works.`, data: { gameId: target.gameId } };
        },
      }),
      defineEntry({
        name: "share_site",
        command: ["share", "site"],
        summary: "Take a shared game's own address off the web, or put it back",
        description:
          "A shared game is played at its own address, https://<name>.openstage.space, by anyone with a browser and no OpenStage. --no-online takes that address off the web (visitors see that the game isn't there), keeping the game, its versions and its place in the community; --online puts it back. This project's game, or the one --game names (`omg share list` lists them). `omg share remove` deletes the game instead.",
        risk: "public",
        scope: "project",
        input: Type.Object({
          online: Type.Boolean({ description: "true puts the address on the web; false takes it off" }),
          game: Type.Optional(Type.String({ minLength: 1, description: "A shared game's id, as `omg share list` lists it; this project's by default" })),
        }),
        async preview(input, context) {
          const target = await sharedTarget(input.game, context.cwd, context.signal);
          return { text: input.online ? `Puts "${target.title}" back at its own address.` : `Takes "${target.title}" off its own address: visitors there see it isn't online. The game stays shared.`, data: { gameId: target.gameId, online: input.online } };
        },
        async run(input, context) {
          const target = await sharedTarget(input.game, context.cwd, context.signal);
          let game: CloudGame;
          try {
            game = await cloud.setSite(target.gameId, input.online, context.signal);
          } catch (cause) {
            throw cloudFailure(cause);
          }
          const text = input.online ? (game.pageUrl ? `"${target.title}" is online at ${game.pageUrl}` : `"${target.title}" is set to be online; this cloud gives games no address of their own.`) : `"${target.title}" is off its own address; the game stays shared (omg share site --online puts it back).`;
          return { text, data: { gameId: target.gameId, online: input.online, ...(game.pageUrl ? { url: game.pageUrl } : {}) } };
        },
      }),
      defineEntry({
        name: "shares",
        command: ["share", "list"],
        summary: "List the games you've shared, with their links and the projects they came from",
        description: "Every game this account has shared, listed in the community or not, newest change first, and which project on this computer it came from. `omg share remove --game <id>` takes one down.",
        risk: "read",
        scope: "global",
        input: Type.Object({}),
        async run(_input, context) {
          const { url, user } = cloud.ready();
          const [games, local] = await Promise.all([myGames(context.signal), sharedProjects(user.id, url)]);
          const shares = games
            .map((game) => ({
              id: game.id,
              title: game.title,
              url: game.pageUrl ?? game.playUrl,
              listed: game.listingStatus === "listed",
              updatedAt: game.updatedAt,
              ...(game.coverUrl ? { coverUrl: game.coverUrl } : {}),
              ...(local.has(game.id) ? { project: local.get(game.id)!.root } : {}),
            }))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          const text = shares.length
            ? shares.map((share) => `${share.id}  ${share.title}  ${share.listed ? "listed" : "unlisted"}  ${share.url}  ${share.project ? path.basename(share.project) : "(not from a project here)"}`).join("\n")
            : "You haven't shared a game yet. `omg share publish` in a project shares it.";
          return { text, data: { shares } };
        },
      }),
      defineEntry({
        name: "community",
        command: ["community"],
        summary: "List the games people have published to OpenStage's community, or show one",
        description: "Every listed game in OpenStage's community, newest first, with who made them, their views and likes, and the link to play each; with a game's id, that game. Anyone can look; signed in, each says whether you like it.",
        risk: "read",
        scope: "global",
        positional: ["id"],
        input: Type.Object({
          id: Type.Optional(Type.String({ minLength: 1, description: "One game's id, to show only it" })),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, description: "Only the newest this many, at most 50; all of them when left out" })),
        }),
        async run(input, context) {
          if (input.id) {
            let game: ReturnType<typeof listedGame>;
            try {
              game = communityGame(await cloud.communityGame(input.id, context.signal));
            } catch (cause) {
              throw cause instanceof CloudError && cause.status === 404 ? new EngineError("not_found", `The community has no game ${input.id}.`, { next: "omg community" }) : cloudFailure(cause);
            }
            const counts = game.views === undefined ? "" : `\n${game.views} views, ${game.likes} likes${game.liked ? " (you like it)" : ""}${game.comments === undefined ? "" : `, ${game.comments} comment${game.comments === 1 ? "" : "s"}`}`;
            // Its remixes are a part of its page; a cloud without them leaves the list out.
            const remixes = (await cloud.remixes(input.id, context.signal).catch(() => [] as CommunityGame[])).map(communityGame);
            const lineage = game.lineage?.length ? `\nA remix of ${game.lineage.map((each) => `"${each.title}" by ${each.authorName || "its creator"}`).join(", which remixed ")}` : "";
            const remixLine =
              game.remixes === undefined || (!game.remixable && !game.remixes)
                ? ""
                : `\n${game.remixable ? `Can be remixed (\`omg remix ${game.id}\`), under ${LICENSE_NAMES[game.license]}` : "Can't be remixed"}; ${game.remixes} remix${game.remixes === 1 ? "" : "es"} published${remixes.length ? `: ${remixes.map((each) => `"${each.title}" by ${each.author}`).join(", ")}` : ""}`;
            const made = game.builtWith?.length ? `\nMade with ${game.builtWith.map((each) => each.label).join(", ")}` : "";
            return { text: `${game.title}  by ${game.author}${counts}${made}${lineage}${remixLine}${game.description ? `\n${game.description}` : ""}\n${game.url}`, data: { game, remixes } };
          }
          let listed: Awaited<ReturnType<Cloud["community"]>>;
          try {
            listed = await cloud.community(input.limit, context.signal);
          } catch (cause) {
            throw cloudFailure(cause);
          }
          const games = (Array.isArray(listed) ? listed : []).map(communityGame);
          const text = games.length
            ? games.map((game) => `${game.title}  by ${game.author}${game.views === undefined ? "" : `  ${game.views} views, ${game.likes} likes`}  ${game.url}`).join("\n")
            : "No games in the community yet. `omg share publish` in a project puts yours there.";
          return { text, data: { games } };
        },
      }),
      defineEntry({
        name: "community_like",
        command: ["like"],
        agents: false,
        summary: "Like a game in OpenStage's community, or take the like back with --off",
        description: "Likes count once per account, so it needs you signed in.",
        risk: "write",
        scope: "global",
        positional: ["id"],
        input: Type.Object({ id: Type.String({ minLength: 1, description: "The game's id" }), off: Type.Boolean({ default: false, description: "Take your like back" }) }),
        async run(input, context) {
          if (!account.user()) throw new EngineError("auth_required", "Liking a game needs you signed in to OpenStage.", { next: "omg account login" });
          let stats: Awaited<ReturnType<Cloud["like"]>>;
          try {
            stats = await cloud.like(input.id, !input.off, context.signal);
          } catch (cause) {
            throw cause instanceof CloudError && cause.status === 404 ? new EngineError("not_found", `The community has no game ${input.id}.`, { next: "omg community" }) : cloudFailure(cause);
          }
          const liked = stats.liked ?? !input.off;
          return { text: `${liked ? "You like it" : "Took your like back"}: ${stats.likeCount} like${stats.likeCount === 1 ? "" : "s"}.`, data: { id: input.id, liked, likes: stats.likeCount, views: stats.viewCount } };
        },
      }),
      defineEntry({
        name: "community_remix",
        command: ["remix"],
        agents: false,
        summary: "Remix a game from OpenStage's community: make its project yours, to continue it",
        description:
          "Makes a new project from a community game whose creator allows remixes: its project's files, as they published them, in a new folder (its name, beside your projects, by default), with where it came from recorded. It is your own copy: change it freely; the original isn't touched, and later versions of it don't change yours. Its agent starts knowing the game and how it was made. Sharing it lists it as a remix, crediting the creators before you. Needs you signed in.",
        risk: "write",
        scope: "global",
        positional: ["id", "folder"],
        input: Type.Object({
          id: Type.String({ minLength: 1, description: "The game's id, from omg community" }),
          folder: Type.Optional(Type.String({ minLength: 1, description: "A new folder for the remix, relative to here or ~/..." })),
        }),
        async run(input, context) {
          if (!account.user()) throw new EngineError("auth_required", "Remixing needs you signed in to OpenStage: the remix is yours, and the creator's files are only for people signed in.", { next: "omg account login" });
          const cloudUrl = cloud.url();
          let start: Awaited<ReturnType<Cloud["remix"]>>;
          try {
            context.progress("Asking for the game's files");
            start = await cloud.remix(input.id, context.signal);
          } catch (cause) {
            if (cause instanceof CloudError) {
              if (cause.status === 404) throw new EngineError("not_found", `The community has no game ${input.id}.`, { next: "omg community" });
              if (cause.cloudCode === "not_remixable") throw new EngineError("unauthorized", "Its creator doesn't let others remix this game. You can still play it.");
              if (cause.cloudCode === "no_source") throw new EngineError("unavailable", cause.message, { retryable: false });
            }
            throw cloudFailure(cause);
          }
          const name = start.game.title.replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim().slice(0, 60) || "remix";
          const given = input.folder?.replace(/^~(?=\/|$)/, process.env.HOME || os.homedir());
          // Where new projects go: Settings' folder, else beside the newest project, else ~/Games.
          const chosenFolder = config.get("projects.folder").value?.replace(/^~(?=\/|$)/, process.env.HOME || os.homedir());
          const newest = (await ProjectRegistry.for(home).list()).find((each) => !each.missing)?.root;
          const parent = chosenFolder ?? (newest ? path.dirname(newest) : path.join(process.env.HOME || os.homedir(), "Games"));
          let folder = given ? path.resolve(context.cwd ?? process.cwd(), given) : path.join(parent, `${name} remix`);
          if (!given) for (let number = 2; (await readdir(folder).catch(() => [])).length; number++) folder = path.join(parent, `${name} remix ${number}`);
          context.progress(`Getting "${start.game.title}" (${formatBytes(start.sourceBytes)})`);
          const origin = await makeRemix(start, folder, cloudUrl, options.fetch, context.signal);
          await ProjectRegistry.for(home).record(folder, { force: true });
          const credit = [origin, ...origin.lineage.map((each) => ({ title: each.title, author: { name: each.authorName } }))].map((each) => `"${each.title}" by ${each.author.name || "its creator"}`).join(", which remixed ");
          return {
            text: `Remixed ${credit} into ${folder}. It's your own copy: ask its agent for what you want to change, and share it when it's ready (it shows as a remix, crediting them). License: ${LICENSE_NAMES[origin.license]}.`,
            data: { root: folder, origin },
          };
        },
      }),
      defineEntry({
        name: "project_origin",
        command: ["project", "origin"],
        summary: "Say which community game this project is a remix of",
        description: "A remix records the game it was made from, its creators before and its license (`omg remix`); this says them. A project that isn't a remix says so.",
        risk: "read",
        scope: "project",
        input: Type.Object({}),
        async run(_input, context) {
          const origin = await readOrigin(await projectRoot(context.cwd ?? process.cwd()));
          if (!origin) return { text: "This project isn't a remix.", data: { origin: null } };
          const chain = [{ title: origin.title, authorName: origin.author.name }, ...origin.lineage].map((each) => `"${each.title}" by ${each.authorName || "its creator"}`).join(", which remixed ");
          return { text: `A remix of ${chain}, made ${origin.remixedAt.slice(0, 10)}. License: ${LICENSE_NAMES[origin.license] ?? origin.license}.`, data: { origin } };
        },
      }),
      defineEntry({
        name: "community_creator",
        command: ["creator"],
        summary: "List one maker's games in OpenStage's community, or yours",
        description: "A maker's listed games, newest first, with the likes they have in all; their id is in `omg community --json` (authorId). Without one, the games you shared, listed or not, which needs you signed in.",
        risk: "read",
        scope: "global",
        positional: ["id"],
        input: Type.Object({ id: Type.Optional(Type.String({ minLength: 1, description: "The maker's id; yours when left out" })) }),
        async run(input, context) {
          const mine = !input.id || input.id === account.user()?.id;
          if (mine && !account.user()) throw new EngineError("auth_required", "Your games need you signed in to OpenStage.", { next: "omg account login" });
          let profile: CloudProfile;
          let local: Map<string, { root: string; shared: Shared }> | undefined;
          try {
            if (mine) {
              const { url, user } = cloud.ready();
              [profile, local] = await Promise.all([cloud.myProfile(context.signal), sharedProjects(user.id, url)]);
            } else {
              profile = await cloud.author(input.id!, context.signal);
            }
          } catch (cause) {
            throw cause instanceof CloudError && cause.status === 404 ? new EngineError("not_found", `No one with the id ${input.id} has a game in the community.`, { next: "omg community" }) : cloudFailure(cause);
          }
          const games = profile.games
            .map((game) => ({
              ...communityGame({ ...game, author: profile.author, publishedAt: game.publishedAt ?? game.updatedAt }),
              ...(mine ? { listed: game.listingStatus === "listed", ...(local?.has(game.id) ? { project: local.get(game.id)!.root } : {}) } : {}),
            }))
            .sort((a, b) => (b.firstListedAt ?? b.publishedAt).localeCompare(a.firstListedAt ?? a.publishedAt));
          const name = profile.author.displayName || (mine ? "You" : input.id!);
          const text = [
            `${name}: ${games.length} game${games.length === 1 ? "" : "s"}, ${profile.totalLikes} like${profile.totalLikes === 1 ? "" : "s"}`,
            ...games.map((game) => `${game.id}  ${game.title}${"listed" in game && !game.listed ? "  (not listed)" : ""}  ${game.url}`),
          ].join("\n");
          return { text, data: { author: { id: profile.author.id, name: profile.author.displayName, ...(profile.author.avatarUrl ? { avatarUrl: profile.author.avatarUrl } : {}) }, likes: profile.totalLikes, mine, games } };
        },
      }),
      defineEntry({
        name: "community_comment_list",
        command: ["comment", "list"],
        summary: "Read the comments on a game in OpenStage's community, newest first",
        description: "Twenty at a time; `--cursor` with the nextCursor an answer gave reads the older ones. Anyone can read them.",
        risk: "read",
        scope: "global",
        positional: ["id"],
        input: Type.Object({
          id: Type.String({ minLength: 1, description: "The game's id" }),
          cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 200, description: "Where the last page ended (nextCursor)" })),
        }),
        async run(input, context) {
          let page: Awaited<ReturnType<Cloud["comments"]>>;
          try {
            page = await cloud.comments(input.id, input.cursor, context.signal);
          } catch (cause) {
            throw cause instanceof CloudError && cause.status === 404 ? new EngineError("not_found", `The community has no game ${input.id}.`, { next: "omg community" }) : cloudFailure(cause);
          }
          const comments = page.comments.map(comment);
          const text = comments.length
            ? `${comments.map((each) => `${each.author} (${each.createdAt}, ${each.id}):\n  ${each.body.replaceAll("\n", "\n  ")}`).join("\n")}${page.nextCursor ? `\nOlder: omg comment list ${input.id} --cursor ${page.nextCursor}` : ""}`
            : "No comments yet.";
          return { text, data: { comments, ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) } };
        },
      }),
      defineEntry({
        name: "community_comment_add",
        command: ["comment", "add"],
        agents: false,
        summary: "Comment on a game in OpenStage's community",
        description: `Plain text, at most ${COMMENT_MAX} characters, shown with your name to everyone; it needs you signed in. Without --yes it shows what would be posted.`,
        risk: "public",
        scope: "global",
        positional: ["id", "text"],
        input: Type.Object({
          id: Type.String({ minLength: 1, description: "The game's id" }),
          text: Type.String({ minLength: 1, maxLength: COMMENT_MAX * 2, description: `The comment, at most ${COMMENT_MAX} characters` }),
        }),
        preview: async (input) => {
          const text = commentText(input.text);
          return { text: `Posts this comment on ${input.id} for everyone to read, under your name:\n${text}`, data: { id: input.id, text } };
        },
        async run(input, context) {
          const text = commentText(input.text);
          let added: Awaited<ReturnType<Cloud["addComment"]>>;
          try {
            added = await cloud.addComment(input.id, text, context.signal);
          } catch (cause) {
            if (cause instanceof CloudError && cause.status === 404) throw new EngineError("not_found", `The community has no game ${input.id}.`, { next: "omg community" });
            if (cause instanceof CloudError && cause.status === 429) throw new EngineError("unavailable", "Too many comments: try again in a while.", { retryable: true });
            throw cloudFailure(cause);
          }
          return { text: `Commented (${added.commentCount} comment${added.commentCount === 1 ? "" : "s"} now).`, data: { comment: comment(added.comment), comments: added.commentCount } };
        },
      }),
      defineEntry({
        name: "community_comment_remove",
        command: ["comment", "remove"],
        agents: false,
        summary: "Delete one of your comments in OpenStage's community",
        description: "Its id is in `omg comment list <game>`. Only your own; it needs you signed in.",
        risk: "write",
        scope: "global",
        positional: ["id"],
        input: Type.Object({ id: Type.String({ minLength: 1, description: "The comment's id" }) }),
        async run(input, context) {
          if (!account.user()) throw new EngineError("auth_required", "Deleting a comment needs you signed in to OpenStage.", { next: "omg account login" });
          try {
            await cloud.deleteComment(input.id, context.signal);
          } catch (cause) {
            throw cause instanceof CloudError && cause.status === 404 ? new EngineError("not_found", `You have no comment ${input.id}.`) : cloudFailure(cause);
          }
          return { text: "Deleted the comment.", data: { id: input.id } };
        },
      }),
    );
    return { stop: async () => {} };
  };
}

/** The cloud's limit on a comment, in characters (COMMUNITY_COMMENT_MAX_LENGTH). */
const COMMENT_MAX = 500;

/** A comment as `omg comment list` gives it. */
function comment(each: CloudComment) {
  return { id: each.id, body: each.body, createdAt: each.createdAt, author: each.author.displayName, authorId: each.author.id, ...(each.author.avatarUrl ? { avatarUrl: each.author.avatarUrl } : {}) };
}

/** A community game as `omg community` gives it: its page, maker, counts and, signed in, whether it is liked. */
function listedGame(game: CommunityGame) {
  return {
    id: game.id,
    title: game.title,
    author: game.author?.displayName ?? "",
    authorId: game.author?.id ?? "",
    url: game.pageUrl ?? game.playUrl,
    /** The bare game, to play it in a page of one's own. */
    playUrl: game.playUrl,
    ...(game.coverUrl ? { coverUrl: game.coverUrl } : {}),
    ...(game.author?.avatarUrl ? { avatarUrl: game.author.avatarUrl } : {}),
    ...(game.stats ? { views: game.stats.viewCount, likes: game.stats.likeCount } : {}),
    ...(game.stats?.liked ? { liked: true } : {}),
    ...(game.stats?.commentCount !== undefined ? { comments: game.stats.commentCount } : {}),
    publishedAt: game.publishedAt,
    // The page filters by when a game was first listed and finds it by its description, as OpenStage's does.
    ...(game.firstListedAt ? { firstListedAt: game.firstListedAt } : {}),
    ...(game.description ? { description: game.description } : {}),
    // Remixes: whether it can be, under what, how many there are, and where it came from.
    remixable: game.remixable ?? false,
    license: game.license ?? "all-rights-reserved",
    ...(game.remixCount !== undefined ? { remixes: game.remixCount, remixStarts: game.remixStarts ?? 0 } : {}),
    ...(game.remixedFrom ? { remixedFrom: game.remixedFrom } : {}),
    ...(game.lineage?.length ? { lineage: game.lineage } : {}),
    ...(game.versionNotes ? { versionNotes: game.versionNotes } : {}),
    // Each with the words it is shown in, the same in every frontend.
    ...(game.builtWith?.length ? { builtWith: game.builtWith.map((each) => ({ ...each, label: builtLabel(each) })) } : {}),
  };
}
