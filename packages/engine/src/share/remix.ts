// Remixes: a published game whose creator allows it becomes the start of someone else's project. Publishing with
// remixes on also uploads the project's own files (as an export takes them, minus the creator's chats) with a history
// of how the game was made, `.tibum/remix/HISTORY.md`, so the next creator's agent knows the game as well as its
// maker's did. `omg remix <game>` makes those files a project of the person's own: an independent copy, never linked
// to the original's files, that records where it came from in `.tibum/remix.json` (and the cloud records it too, when
// the remix is published). Nothing a remix does changes the game it came from, and nothing the original does later
// changes the remix.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { writeAtomicAsync } from "../core/stored.ts";
import { EngineError } from "../core/errors.ts";
import { netFetch } from "../core/network.ts";
import { unzip } from "../core/zip.ts";
import { projectArchiveFiles } from "../project/archive.ts";
import type { Step } from "../chat/continuity.ts";
import type { Ancestor, License, RemixStart } from "./cloud.ts";
import type { PackFile } from "./pack.ts";

export const ORIGIN_FILE = path.join(".tibum", "remix.json");
export const HISTORY_FILE = ".tibum/remix/HISTORY.md";
/** The creator's conversations with their agents: theirs, never part of what others take. */
const PRIVATE = [".tibum/chats/", ".tibum/remix.json"];
/** What a remixed project can't take over from the copy it came from. */
const NOT_TAKEN = [".tibum/share.json", ".tibum/sync"];
const HISTORY_CHARS = 30_000;
/** The largest project files a remix takes (the cloud's game-sources bucket keeps up to 50 MB a file). */
export const MAX_SOURCE_BYTES = 50 * 1024 * 1024;

export const LICENSE_NAMES: Record<License, string> = {
  "all-rights-reserved": "all rights reserved (others may remix it here, with credit, but not reuse it elsewhere)",
  "CC-BY-4.0": "CC BY 4.0 (reuse anywhere, with credit)",
  "CC-BY-SA-4.0": "CC BY-SA 4.0 (reuse anywhere, with credit, under the same license)",
  "CC-BY-NC-4.0": "CC BY-NC 4.0 (reuse with credit, not commercially)",
  "CC0-1.0": "CC0 (no rights reserved)",
  MIT: "MIT (reuse anywhere, keeping the notice)",
};

/** Where a remixed project came from: the game and version it was made from, and that game's own ancestors. */
export interface Origin {
  version: 1;
  /** The cloud it came from: a remix is published there with its lineage. */
  cloud: string;
  gameId: string;
  deploymentId: string;
  title: string;
  author: { id: string; name: string };
  license: License;
  remixedAt: string;
  /** Every ancestor, nearest first: this game's origin first, its first ancestor last. */
  lineage: Ancestor[];
}

export async function readOrigin(root: string): Promise<Origin | undefined> {
  try {
    const value = JSON.parse(await readFile(path.join(root, ORIGIN_FILE), "utf8")) as Partial<Origin>;
    return value.version === 1 && typeof value.gameId === "string" && typeof value.deploymentId === "string" ? (value as Origin) : undefined;
  } catch {
    return undefined;
  }
}

/** The files a remix takes, and their history (what this project's creator asked for, then the older history). */
export async function remixSource(root: string, about: { title: string; author: string; steps: Step[] }): Promise<{ files: PackFile[]; replaced: Record<string, Buffer>; bytes: number }> {
  const { files: all } = await projectArchiveFiles(root);
  const files: PackFile[] = all.filter((file) => !PRIVATE.some((prefix) => file.path === prefix.replace(/\/$/, "") || file.path.startsWith(prefix)) && file.path !== HISTORY_FILE);
  const older = await readFile(path.join(root, HISTORY_FILE), "utf8").catch(() => "");
  const requests = about.steps.filter((step) => step.request && !step.undone).map((step) => `- ${oneLine(step.request, 300)}`);
  const section = [
    `## ${about.title}, by ${about.author || "its creator"} (published ${new Date().toISOString().slice(0, 10)})`,
    "",
    requests.length ? `What they asked their agent for, oldest first:\n${requests.join("\n")}` : "Their requests aren't recorded.",
  ].join("\n");
  const history = `# How this game was made\n\nNewest creator first. The files are what holds; this says what each creator meant.\n\n${section}\n${older.replace(/^# How this game was made\n+(Newest creator first\.[^\n]*\n+)?/, "\n")}`.slice(0, HISTORY_CHARS);
  const replaced = { [HISTORY_FILE]: Buffer.from(history) };
  const listed = [...files, { path: HISTORY_FILE, bytes: replaced[HISTORY_FILE].length }];
  return { files: listed, replaced, bytes: listed.reduce((total, file) => total + file.bytes, 0) };
}

function oneLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Downloads a remix's files into `folder`, a new one, and makes it the person's own project, recording its origin. */
export async function makeRemix(start: RemixStart, folder: string, cloud: string, fetcher: typeof fetch = netFetch, signal?: AbortSignal): Promise<Origin> {
  if ((await readdir(folder).catch(() => [])).length) throw new EngineError("conflict", `${folder} isn't empty. Choose a new folder: nothing on this computer is replaced.`);
  if (start.sourceBytes > MAX_SOURCE_BYTES) throw new EngineError("failed", "The game's files are larger than a remix takes.");
  let bytes: Buffer;
  try {
    const response = await fetcher(start.sourceUrl, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]) : AbortSignal.timeout(10 * 60_000) });
    if (!response.ok) throw new Error(`the cloud answered ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
  } catch (cause) {
    if (signal?.aborted) throw new EngineError("cancelled", "Cancelled.");
    throw new EngineError("unavailable", `Couldn't get the game's files (${cause instanceof Error ? cause.message : String(cause)}). Nothing was made; try again.`, { retryable: true });
  }
  if (bytes.length !== start.sourceBytes || createHash("sha256").update(bytes).digest("hex") !== start.sourceSha256)
    throw new EngineError("failed", "The game's files came back damaged. Nothing was made; try again.", { retryable: true });
  // Unpacked beside the folder first: a remix that fails halfway leaves nothing behind.
  await mkdir(path.dirname(folder), { recursive: true });
  const staging = await mkdtemp(`${folder}-remixing-`);
  try {
    await unzip(bytes, staging, { maxFiles: 20_000, maxBytes: 8 * MAX_SOURCE_BYTES });
    for (const each of NOT_TAKEN) await rm(path.join(staging, each), { recursive: true, force: true });
    const game = start.game;
    const origin: Origin = {
      version: 1,
      cloud,
      gameId: game.id,
      deploymentId: start.deploymentId,
      title: game.title,
      author: { id: game.author.id, name: game.author.displayName },
      license: game.license ?? "all-rights-reserved",
      remixedAt: new Date().toISOString(),
      lineage: game.lineage ?? [],
    };
    await writeAtomicAsync(path.join(staging, ORIGIN_FILE), `${JSON.stringify(origin, null, 2)}\n`);
    await rm(folder, { recursive: true, force: true });
    await rename(staging, folder);
    return origin;
  } catch (cause) {
    await rm(staging, { recursive: true, force: true });
    throw cause instanceof EngineError ? cause : new EngineError("failed", `The game's files couldn't be unpacked (${cause instanceof Error ? cause.message : String(cause)}). Nothing was made.`);
  }
}

/** The brief's part for a remixed project: what it is a remix of, and how the game was made before. */
export async function remixBrief(root: string): Promise<string | undefined> {
  const origin = await readOrigin(root);
  if (!origin) return undefined;
  const history = await readFile(path.join(root, HISTORY_FILE), "utf8").catch(() => "");
  const chain = [{ title: origin.title, authorName: origin.author.name, license: origin.license }, ...origin.lineage].map((each, index) => `${index ? "  ".repeat(index) + "↳ which remixed " : ""}"${each.title}" by ${each.authorName || "its creator"} (${LICENSE_NAMES[each.license as License] ?? each.license})`);
  return [
    "## This game is a remix",
    "",
    `The person is continuing someone else's game, not starting one: this project is their own copy of ${chain[0]}, made ${origin.remixedAt.slice(0, 10)}.${chain.length > 1 ? `\n${chain.slice(1).join("\n")}` : ""}`,
    "",
    "- Before the first change, learn the game as it is: read the spec and decisions if there are any, the project's structure, its scenes, systems, characters and assets, and play it once. Build on what works; don't rewrite or restart what the request doesn't touch.",
    "- Keep the credits: CREDITS.md and the licenses of assets from libraries stay as they are, and new assets go in them as usual. Don't remove the original creators' names from the game.",
    "- The original game is not here and nothing you do changes it.",
    history.trim() ? `\nHow the game was made before, as its creators left it (${HISTORY_FILE}):\n"""\n${history.trim().slice(0, 8_000)}\n"""` : "",
  ]
    .join("\n")
    .trimEnd();
}
