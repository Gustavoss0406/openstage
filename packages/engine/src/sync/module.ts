// Project sync: a person's projects on their other computers, local-first. A project is a folder on this computer and
// works with no account; linking it to the signed-in account (`omg sync link`) makes the account know it, and keeping
// its files in the cloud (`omg sync on`) is a second choice. Sync is never publishing: the cloud copy is private to
// its owner (row level security), and the community sees only what `omg share publish` lists.
//
// Each sync compares three manifests: the base (what this computer and the cloud last agreed on), this computer's
// files now, and the cloud's head. A change on one side only goes to the other; changes to different files on both
// sides merge; the same file changed differently on both is a conflict that waits for the person (`omg sync resolve`),
// and nothing is replaced meanwhile. The cloud moves forward only from the head it is at (compare-and-set), so two
// computers can't replace each other's work, and it keeps every revision, so anything a sync replaced can come back
// (`omg sync get <id> --revision <n>`). Signing out, switching accounts or going offline leaves every file here as it
// is; a project linked to one account is never synced as another's.
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Type } from "typebox";
import type { AccountAccess } from "../account/module.ts";
import type { Config } from "../core/config.ts";
import { defineEntry, type Entry } from "../core/entry.ts";
import { EngineError } from "../core/errors.ts";
import { relativePath } from "../core/relative.ts";
import { writeAtomicAsync } from "../core/stored.ts";
import { chosenTitle, projectRoot } from "../project/paths.ts";
import { ProjectRegistry } from "../project/registry.ts";
import {
  byPath,
  changedPaths,
  localManifest,
  merge,
  readBase,
  readLink,
  removeLink,
  safePath,
  sameManifest,
  SYNC_FOLDER,
  writeBase,
  writeLink,
  type ManifestEntry,
  type SyncLink,
} from "./local.ts";
import { SyncRemote, type CloudProject } from "./remote.ts";

export type SyncState =
  /** Only on this computer. */
  | "local"
  /** The account knows it; its files stay here. */
  | "linked"
  | "synced"
  /** Changed here since the last sync. */
  | "pending"
  /** The cloud has a newer revision (from another computer). */
  | "behind"
  /** Changed here and in the cloud: a sync merges them, or finds a conflict. */
  | "diverged"
  | "conflict"
  /** Linked to an account other than the one signed in (or nobody is). */
  | "other-account";

export interface SyncStatus {
  state: SyncState;
  projectId?: string;
  sync?: boolean;
  baseRevision?: number;
  headRevision?: number;
  lastSyncedAt?: string;
  /** Files changed here since the last sync. */
  changed?: string[];
  conflict?: { paths: string[]; head: number };
  /** Files over the cloud's 50 MB that stay on this computer only. */
  tooLarge?: string[];
  /** Whether the cloud was asked (else this is what this computer knows, offline). */
  checked: boolean;
  owner?: { id: string; email?: string };
}

const device = () => os.hostname().replace(/\.local$/, "").slice(0, 100);
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export class Sync {
  readonly remote: SyncRemote;
  readonly #account: AccountAccess;
  readonly #home: string;
  /** One sync at a time per project. */
  readonly #running = new Map<string, Promise<unknown>>();

  constructor(home: string, config: Config, account: AccountAccess, fetcher?: typeof fetch) {
    this.#home = home;
    this.#account = account;
    this.remote = new SyncRemote(config, account, fetcher);
  }

  #exclusive<T>(root: string, work: () => Promise<T>): Promise<T> {
    if (this.#running.has(root)) throw new EngineError("conflict", "This project is already syncing.", { retryable: true });
    const running = work().finally(() => this.#running.delete(root));
    this.#running.set(root, running);
    return running;
  }

  /** The link, when it belongs to the account signed in on this service; why not, otherwise. */
  #own(link: SyncLink | undefined): SyncLink {
    if (!link) throw new EngineError("invalid_input", "This project is only on this computer. Link it to your account first.", { next: "omg sync link" });
    const user = this.#account.user();
    const service = this.remote.service();
    if (service && link.service !== service) throw new EngineError("conflict", "This project is linked to another OpenStage cloud. Unlink it here to link it to this one.", { next: "omg sync unlink" });
    if (!user) throw new EngineError("auth_required", "Syncing needs you signed in to OpenStage. Your project stays on this computer either way.", { next: "omg account login" });
    if (user.id !== link.ownerId)
      throw new EngineError("conflict", `This project is linked to another account${link.ownerEmail ? ` (${link.ownerEmail})` : ""}. Sign in as that one to sync it, or unlink it here first; nothing of it goes to the account signed in now.`, { next: "omg sync unlink" });
    return link;
  }

  async status(root: string, check: boolean, signal?: AbortSignal): Promise<SyncStatus> {
    const link = await readLink(root);
    if (!link) return { state: "local", checked: false };
    const user = this.#account.user();
    const owner = { id: link.ownerId, ...(link.ownerEmail ? { email: link.ownerEmail } : {}) };
    const common = { projectId: link.projectId, sync: link.sync, baseRevision: link.baseRevision, ...(link.lastSyncedAt ? { lastSyncedAt: link.lastSyncedAt } : {}), owner };
    if (!user || user.id !== link.ownerId || (this.remote.service() && this.remote.service() !== link.service)) return { state: "other-account", ...common, checked: false };
    if (!link.sync) return { state: "linked", ...common, checked: false };
    const { manifest, tooLarge } = await localManifest(root);
    const changed = changedPaths(await readBase(root), manifest);
    const extra = { ...(changed.length ? { changed } : {}), ...(tooLarge.length ? { tooLarge } : {}) };
    if (link.conflict) return { state: "conflict", ...common, ...extra, conflict: { paths: link.conflict.paths, head: link.conflict.head }, checked: false };
    let head: number | undefined;
    if (check) {
      const cloud = await this.remote.project(link.projectId, signal);
      if (!cloud) throw new EngineError("not_found", "The cloud copy of this project is gone (removed from another computer). Your files here are untouched: unlink it, then link it again to keep a new cloud copy.", { next: "omg sync unlink" });
      head = cloud.headRevision;
    }
    const behind = head !== undefined && head !== link.baseRevision;
    const state: SyncState = behind ? (changed.length ? "diverged" : "behind") : changed.length ? "pending" : "synced";
    return { state, ...common, ...(head !== undefined ? { headRevision: head } : {}), ...extra, checked: check };
  }

  /** Makes the project the signed-in account's: the cloud knows it, its files stay here until sync is on. */
  async link(root: string, signal?: AbortSignal): Promise<{ link: SyncLink; already: boolean }> {
    const { userId, email } = this.remote.ready("Linking a project to your account");
    const existing = await readLink(root);
    if (existing) return { link: this.#own(existing), already: true };
    const cloud = await this.remote.link(await chosenTitle(root).catch(() => undefined) || path.basename(root), signal);
    const link: SyncLink = { version: 1, service: this.remote.service()!, ownerId: userId, ...(email ? { ownerEmail: email } : {}), projectId: cloud.id, linkedAt: new Date().toISOString(), sync: false, baseRevision: 0 };
    await writeLink(root, link);
    await writeBase(root, []);
    return { link, already: false };
  }

  async setSync(root: string, on: boolean, signal?: AbortSignal): Promise<SyncLink> {
    const link = this.#own(await readLink(root));
    const cloud = await this.remote.setSync(link.projectId, on, signal);
    if (!cloud) throw new EngineError("not_found", "The cloud copy of this project is gone. Unlink it here, then link it again.", { next: "omg sync unlink" });
    const next = { ...link, sync: on };
    await writeLink(root, next);
    return next;
  }

  /** Brings this computer and the cloud to the same files, or stops at a conflict without changing anything. */
  sync(root: string, progress: (message: string) => void, signal?: AbortSignal, resolve?: "mine" | "cloud"): Promise<{ status: SyncStatus; pushed?: number; pulled: string[]; kept?: string }> {
    return this.#exclusive(root, async () => {
      let link = this.#own(await readLink(root));
      if (!link.sync) throw new EngineError("invalid_input", "This project is linked but doesn't sync its files. Turn sync on to keep them in the cloud.", { next: "omg sync on" });
      if (resolve && !link.conflict) throw new EngineError("invalid_input", "There is no conflict to resolve.", { next: "omg sync now" });
      const pulled: string[] = [];
      let kept: string | undefined;
      // A push that finds the cloud moved on (another computer synced meanwhile) starts over from the new head.
      for (let attempt = 0; attempt < 4; attempt++) {
        progress("Comparing with the cloud");
        const cloud = await this.remote.project(link.projectId, signal);
        if (!cloud) throw new EngineError("not_found", "The cloud copy of this project is gone (removed from another computer). Your files here are untouched: unlink it, then link it again to keep a new cloud copy.", { next: "omg sync unlink" });
        if (!cloud.syncEnabled) throw new EngineError("invalid_input", "Sync was turned off for this project (on another computer). Turn it on again to sync.", { next: "omg sync on" });
        const base = await readBase(root);
        const { manifest: local } = await localManifest(root);
        const remote = cloud.headRevision === link.baseRevision ? base : await this.remote.manifest(link.projectId, cloud.headRevision, signal);
        const { merged, conflicts } = merge(base, local, remote);
        let target = merged;
        if (conflicts.length) {
          if (!resolve) {
            link = { ...link, conflict: { head: cloud.headRevision, paths: conflicts, at: new Date().toISOString() } };
            await writeLink(root, link);
            return { status: await this.status(root, false), pulled };
          }
          // Resolved: the chosen side's version of each conflicting file. The other is kept: the cloud's in its history,
          // this computer's in .tibum/sync/kept/.
          const mine = byPath(local);
          const theirs = byPath(remote);
          const chosen = resolve === "mine" ? mine : theirs;
          target = [...merged, ...conflicts.flatMap((each) => (chosen.get(each) ? [chosen.get(each)!] : []))].sort((a, b) => (a.path < b.path ? -1 : 1));
          if (resolve === "cloud") kept = await this.#keepLocal(root, conflicts.filter((each) => mine.has(each)));
        }
        // This computer takes what the target has that it doesn't.
        const here = byPath(local);
        const wanted = byPath(target);
        for (const entry of target) {
          if (here.get(entry.path)?.sha256 === entry.sha256) continue;
          if (!safePath(entry.path)) throw new EngineError("failed", `The cloud copy has a file this project can't take (${entry.path}).`);
          progress(`Getting ${entry.path}`);
          const bytes = await this.remote.download(entry.sha256, signal);
          if (sha256(bytes) !== entry.sha256) throw new EngineError("failed", `${entry.path} came back from the cloud damaged; nothing was changed. Sync again.`, { retryable: true });
          await writeAtomicAsync(path.join(root, entry.path), bytes);
          pulled.push(entry.path);
        }
        for (const entry of local) {
          if (wanted.has(entry.path)) continue;
          await rm(path.join(root, entry.path), { force: true });
          pulled.push(entry.path);
        }
        // The cloud takes what the target has that its head doesn't.
        if (sameManifest(target, remote)) {
          link = { ...link, baseRevision: cloud.headRevision, lastSyncedAt: new Date().toISOString() };
          delete link.conflict;
          await writeBase(root, target);
          await writeLink(root, link);
          return { status: await this.status(root, false), pulled, ...(kept ? { kept } : {}) };
        }
        const pushed = await this.#push(root, link, cloud, target, progress, signal);
        if (pushed === undefined) continue;
        link = { ...link, baseRevision: pushed, lastSyncedAt: new Date().toISOString() };
        delete link.conflict;
        await writeBase(root, target);
        await writeLink(root, link);
        return { status: await this.status(root, false), pushed, pulled, ...(kept ? { kept } : {}) };
      }
      throw new EngineError("unavailable", "The cloud kept changing while this synced (another computer is syncing it too). Sync again in a moment.", { retryable: true });
    });
  }

  /** A new revision on top of `cloud`'s head, uploading the files it lacks; undefined when the head moved meanwhile. */
  async #push(root: string, link: SyncLink, cloud: CloudProject, target: ManifestEntry[], progress: (message: string) => void, signal?: AbortSignal): Promise<number | undefined> {
    for (let round = 0; round < 3; round++) {
      const result = await this.remote.push(link.projectId, cloud.headRevision, target, device(), signal);
      if ("revision" in result) return result.revision;
      if ("conflict" in result) return undefined;
      const files = new Map(target.map((entry) => [entry.sha256, entry]));
      for (const hash of result.missing) {
        const entry = files.get(hash);
        if (!entry) continue;
        progress(`Keeping ${entry.path} in the cloud`);
        const bytes = new Uint8Array(await readFile(path.join(root, entry.path)));
        // Read again now: a file changed while syncing must not go up under the old hash.
        if (sha256(bytes) !== entry.sha256) throw new EngineError("conflict", `${entry.path} changed while syncing. Sync again when the edits settle.`, { retryable: true });
        await this.remote.upload(hash, bytes, signal);
      }
    }
    throw new EngineError("unavailable", "The cloud didn't take this project's files. Sync again.", { retryable: true });
  }

  /** Copies this computer's versions of `paths` aside before the cloud's replace them. */
  async #keepLocal(root: string, paths: string[]): Promise<string | undefined> {
    if (!paths.length) return undefined;
    const folder = path.join(SYNC_FOLDER, "kept", new Date().toISOString().replace(/[:.]/g, "-"));
    for (const each of paths) {
      const bytes = await readFile(path.join(root, each));
      await mkdir(path.dirname(path.join(root, folder, each)), { recursive: true });
      await writeAtomicAsync(path.join(root, folder, each), bytes);
    }
    return relativePath(root, path.join(root, folder));
  }

  /** Forgets the link here (and, when asked, the cloud copy with all its revisions); no file here changes. */
  async unlink(root: string, forgetCloud: boolean, signal?: AbortSignal): Promise<{ removedCloud: boolean }> {
    const link = await readLink(root);
    if (!link) throw new EngineError("invalid_input", "This project isn't linked to an account.");
    let removedCloud = false;
    if (forgetCloud) {
      this.#own(link);
      await this.remote.remove(link.projectId, signal);
      removedCloud = true;
    }
    await removeLink(root);
    return { removedCloud };
  }

  /** The account's cloud projects, with the folder each is in on this computer when it is. */
  async list(signal?: AbortSignal): Promise<(CloudProject & { root?: string })[]> {
    this.remote.ready("Seeing your synced projects");
    const projects = await this.remote.projects(signal);
    const here = new Map<string, string>();
    for (const record of await ProjectRegistry.for(this.#home).list()) {
      if (record.missing) continue;
      const link = await readLink(record.root);
      if (link) here.set(link.projectId, record.root);
    }
    return projects.map((each) => ({ ...each, ...(here.has(each.id) ? { root: here.get(each.id)! } : {}) }));
  }

  /** Makes a cloud project a folder on this computer (a revision of it, else its latest), linked and syncing. */
  async get(id: string, folder: string, revision: number | undefined, progress: (message: string) => void, signal?: AbortSignal): Promise<{ root: string; revision: number; files: number }> {
    const { userId, email } = this.remote.ready("Getting a project from the cloud");
    const cloud = await this.remote.project(id, signal);
    if (!cloud) throw new EngineError("not_found", "Your account has no such project in the cloud.", { next: "omg sync list" });
    const at = revision ?? cloud.headRevision;
    if (at < 1 || at > cloud.headRevision) throw new EngineError("invalid_input", cloud.headRevision ? `Revisions of this project go from 1 to ${cloud.headRevision}.` : "This project has no files in the cloud yet: sync it from the computer that has it.");
    const root = path.resolve(folder);
    if ((await readdir(root).catch(() => [])).length) throw new EngineError("conflict", `${root} isn't empty. Choose a new folder: nothing on this computer is replaced.`);
    const manifest = await this.remote.manifest(id, at, signal);
    for (const entry of manifest) {
      if (!safePath(entry.path)) continue;
      progress(`Getting ${entry.path}`);
      const bytes = await this.remote.download(entry.sha256, signal);
      if (sha256(bytes) !== entry.sha256) throw new EngineError("failed", `${entry.path} came back from the cloud damaged. Try again.`, { retryable: true });
      await writeAtomicAsync(path.join(root, entry.path), bytes);
    }
    // A past revision comes as its own copy, not linked: syncing it would replace the newer work in the cloud.
    if (revision === undefined || revision === cloud.headRevision) {
      await writeLink(root, { version: 1, service: this.remote.service()!, ownerId: userId, ...(email ? { ownerEmail: email } : {}), projectId: id, linkedAt: new Date().toISOString(), sync: cloud.syncEnabled, baseRevision: at, lastSyncedAt: new Date().toISOString() });
      await writeBase(root, manifest);
    }
    await ProjectRegistry.for(this.#home).record(root, { force: true });
    return { root, revision: at, files: manifest.length };
  }
}

const STATE_TEXT: Record<SyncState, string> = {
  local: "Only on this computer. `omg sync link` links it to your account (it stays private), and `omg sync on` keeps its files in the cloud for your other computers.",
  linked: "Linked to your account; its files stay on this computer only. `omg sync on` keeps them in the cloud too.",
  synced: "Synced: the cloud has the same files as this computer.",
  pending: "Changed here since the last sync: `omg sync now` sends the changes.",
  behind: "The cloud has newer changes (from another computer): `omg sync now` gets them.",
  diverged: "Changed here and in the cloud: `omg sync now` merges the two, or stops at files changed on both.",
  conflict: "Changed here and on another computer in the same files. Choose which to keep: `omg sync resolve mine` or `omg sync resolve cloud` (the other version is kept, nothing is lost).",
  "other-account": "Linked to another account than the one signed in, so it isn't synced; its files here are untouched.",
};

function describe(status: SyncStatus): string {
  const lines = [STATE_TEXT[status.state]];
  if (status.state === "other-account" && status.owner?.email) lines.push(`Its account: ${status.owner.email}.`);
  if (status.changed?.length && status.state !== "local") lines.push(`Changed here: ${status.changed.slice(0, 10).join(", ")}${status.changed.length > 10 ? ` and ${status.changed.length - 10} more` : ""}.`);
  if (status.conflict) lines.push(`In conflict: ${status.conflict.paths.join(", ")}.`);
  if (status.tooLarge?.length) lines.push(`Over 50 MB, so on this computer only: ${status.tooLarge.join(", ")}.`);
  if (status.lastSyncedAt) lines.push(`Last synced ${status.lastSyncedAt}${status.baseRevision ? ` (revision ${status.baseRevision})` : ""}.`);
  if (!status.checked && status.sync && status.state !== "conflict") lines.push("Not checked with the cloud: `omg sync status --check` asks it.");
  return lines.join("\n");
}

export function syncEntries(sync: Sync): Entry[] {
  const rootOf = (cwd: string | undefined) => projectRoot(cwd ?? process.cwd());
  return [
    defineEntry({
      name: "sync_status",
      command: ["sync", "status"],
      summary: "Show whether this project is local, linked or synced, and what changed",
      description: "Works offline: without --check it tells what this computer knows (changes since the last sync, conflicts); with --check it also asks the cloud whether another computer synced newer changes.",
      risk: "read",
      scope: "project",
      input: Type.Object({ check: Type.Optional(Type.Boolean({ description: "Ask the cloud for its latest revision" })) }),
      async run(input, context) {
        const status = await sync.status(await rootOf(context.cwd), input.check ?? false, context.signal);
        return { text: describe(status), data: status };
      },
    }),
    defineEntry({
      name: "sync_link",
      command: ["sync", "link"],
      summary: "Link this project to your OpenStage account (private; its files stay here)",
      description: "Makes the project your account's, so it is listed on your other computers. Nothing is published and no file leaves this computer: `omg sync on` is the separate choice to keep its files in the cloud. A project linked to one account is never synced as another's.",
      risk: "write",
      scope: "project",
      agents: false,
      input: Type.Object({}),
      async run(_input, context) {
        const { link, already } = await sync.link(await rootOf(context.cwd), context.signal);
        return { text: already ? "Already linked to your account." : "Linked to your account. Its files stay on this computer; `omg sync on` keeps them in the cloud for your other computers.", data: { projectId: link.projectId, sync: link.sync } };
      },
    }),
    defineEntry({
      name: "sync_on",
      command: ["sync", "on"],
      summary: "Keep this project's files in the cloud, private to you, and sync them",
      description: "Links the project first if it isn't, then sends its files to your account's private cloud copy (never public: publishing is `omg share publish`).",
      risk: "write",
      scope: "project",
      agents: false,
      input: Type.Object({}),
      async run(_input, context) {
        const root = await rootOf(context.cwd);
        await sync.link(root, context.signal);
        await sync.setSync(root, true, context.signal);
        const done = await sync.sync(root, (message) => context.progress(message), context.signal);
        return { text: `Sync is on. ${describe(done.status)}`, data: { ...done.status, pushed: done.pushed ?? null } };
      },
    }),
    defineEntry({
      name: "sync_off",
      command: ["sync", "off"],
      summary: "Stop syncing this project's files (the cloud copy and its history stay)",
      risk: "write",
      scope: "project",
      agents: false,
      input: Type.Object({}),
      async run(_input, context) {
        await sync.setSync(await rootOf(context.cwd), false, context.signal);
        return { text: "Sync is off: this project's files stay on this computer, and the cloud keeps the copy it has. `omg sync on` starts again.", data: { sync: false } };
      },
    }),
    defineEntry({
      name: "sync_now",
      command: ["sync", "now"],
      summary: "Sync this project with the cloud now",
      description: "Sends what changed here and gets what changed on your other computers; changes to different files merge. Files changed differently on both sides are left as they are, for `omg sync resolve`.",
      risk: "write",
      scope: "project",
      agents: false,
      input: Type.Object({}),
      async run(_input, context) {
        const done = await sync.sync(await rootOf(context.cwd), (message) => context.progress(message), context.signal);
        const moved = [done.pushed ? `sent revision ${done.pushed}` : "", done.pulled.length ? `got ${done.pulled.length} file${done.pulled.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
        return { text: `${moved ? `${moved[0]!.toUpperCase()}${moved.slice(1)}. ` : ""}${describe(done.status)}`, data: { ...done.status, pushed: done.pushed ?? null, pulled: done.pulled } };
      },
    }),
    defineEntry({
      name: "sync_resolve",
      command: ["sync", "resolve"],
      summary: "Settle a sync conflict: keep this computer's version or the cloud's",
      description: "`mine` keeps this computer's version of each conflicting file (the cloud's stays in its history); `cloud` takes the cloud's (this computer's is copied to .tibum/sync/kept/ first). Either way nothing is lost.",
      risk: "write",
      scope: "project",
      agents: false,
      positional: ["keep"],
      input: Type.Object({ keep: Type.Union([Type.Literal("mine"), Type.Literal("cloud")], { description: "mine or cloud" }) }),
      async run(input, context) {
        const done = await sync.sync(await rootOf(context.cwd), (message) => context.progress(message), context.signal, input.keep);
        return { text: `${done.kept ? `This computer's versions are kept in ${done.kept}. ` : ""}${describe(done.status)}`, data: { ...done.status, ...(done.kept ? { kept: done.kept } : {}) } };
      },
    }),
    defineEntry({
      name: "sync_unlink",
      command: ["sync", "unlink"],
      summary: "Unlink this project from your account here (its files stay)",
      description: "Only forgets the link on this computer; with --forget-cloud it also deletes the cloud copy and its history (your other computers keep their files). Published games are not touched.",
      risk: "write",
      scope: "project",
      agents: false,
      input: Type.Object({ forgetCloud: Type.Optional(Type.Boolean({ description: "Also delete the cloud copy and all its revisions" })) }),
      async run(input, context) {
        const { removedCloud } = await sync.unlink(await rootOf(context.cwd), input.forgetCloud ?? false, context.signal);
        return { text: removedCloud ? "Unlinked, and the cloud copy is deleted. The files here are as they were." : "Unlinked on this computer. The files here are as they were; the cloud copy stays.", data: { removedCloud } };
      },
    }),
    defineEntry({
      name: "sync_history",
      command: ["sync", "history"],
      summary: "List the revisions the cloud keeps of this project",
      risk: "read",
      scope: "project",
      input: Type.Object({}),
      async run(_input, context) {
        const link = await readLink(await rootOf(context.cwd));
        if (!link) throw new EngineError("invalid_input", "This project isn't linked to an account.", { next: "omg sync link" });
        const revisions = await sync.remote.revisions(link.projectId, context.signal);
        return {
          text: revisions.length ? revisions.map((each) => `${each.revision}  ${each.createdAt}  ${each.device || "unknown computer"}  ${each.files} files`).join("\n") : "The cloud has no revision of this project yet.",
          data: { projectId: link.projectId, revisions },
        };
      },
    }),
    defineEntry({
      name: "sync_list",
      command: ["sync", "list"],
      summary: "List your account's projects in the cloud, and which are on this computer",
      risk: "read",
      scope: "global",
      input: Type.Object({}),
      async run(_input, context) {
        const projects = await sync.list(context.signal);
        return {
          text: projects.length
            ? projects.map((each) => `${each.id}  ${each.name}  ${each.syncEnabled ? `revision ${each.headRevision}` : "linked, files not synced"}  ${each.root ? `here: ${each.root}` : "not on this computer"}`).join("\n")
            : "Your account has no projects in the cloud yet. In a project, `omg sync on` adds it.",
          data: { projects },
        };
      },
    }),
    defineEntry({
      name: "sync_get",
      command: ["sync", "get"],
      summary: "Get one of your cloud projects onto this computer",
      description: "Downloads the project's latest revision into a new folder, linked and syncing; with --revision, that past revision as a separate copy (not linked, so it can't replace newer work).",
      risk: "write",
      scope: "global",
      agents: false,
      positional: ["id", "folder"],
      input: Type.Object({
        id: Type.String({ description: "The project's id from omg sync list" }),
        folder: Type.Optional(Type.String({ description: "A new folder for it, relative to here or ~/... (default: its name, here)" })),
        revision: Type.Optional(Type.Integer({ minimum: 1, description: "A past revision instead of the latest" })),
      }),
      async run(input, context) {
        const cloud = await sync.remote.project(input.id, context.signal);
        const name = (cloud?.name ?? input.id).replace(/[\\/:*?"<>|]/g, "-").trim() || input.id;
        const given = input.folder?.replace(/^~(?=\/|$)/, process.env.HOME || os.homedir());
        const folder = path.resolve(context.cwd ?? process.cwd(), given ?? (input.revision ? `${name} (revision ${input.revision})` : name));
        const got = await sync.get(input.id, folder, input.revision, (message) => context.progress(message), context.signal);
        return { text: `Got ${got.files} file${got.files === 1 ? "" : "s"} (revision ${got.revision}) into ${got.root}.`, data: got };
      },
    }),
  ];
}
