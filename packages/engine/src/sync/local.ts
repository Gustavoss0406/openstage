// What a project's sync knows on this computer, kept in the project's own .tibum/sync/ (never synced, exported or
// shared: see project/archive.ts): which account and cloud project it is linked to, whether its files sync, and the
// base, the manifest both sides last agreed on, which tells a change made here from one made on another computer.
// Also the project's manifest now: every file that moves with the project (as an export takes them) by content hash,
// hashed again only when its size or time changed.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { writeAtomicAsync } from "../core/stored.ts";
import { projectArchiveFiles } from "../project/archive.ts";

export const SYNC_FOLDER = ".tibum/sync";
/** The largest file the cloud keeps (the project-blobs bucket's limit); a larger one stays on this computer. */
export const MAX_BLOB_BYTES = 50 * 1024 * 1024;

export interface ManifestEntry {
  path: string;
  sha256: string;
  bytes: number;
}

export interface SyncLink {
  version: 1;
  /** The sign-in service it belongs to: a link made against another cloud is not this one's. */
  service: string;
  ownerId: string;
  /** Shown when the account signed in isn't the owner, so people know which one to use. */
  ownerEmail?: string;
  projectId: string;
  linkedAt: string;
  /** The person chose to keep its files in the cloud (linking alone doesn't). */
  sync: boolean;
  /** The revision `base.json` holds; 0 before the first sync. */
  baseRevision: number;
  lastSyncedAt?: string;
  /** Paths changed here and on another computer since the base, waiting for `omg sync resolve`. */
  conflict?: { head: number; paths: string[]; at: string };
}

const linkFile = (root: string) => path.join(root, SYNC_FOLDER, "link.json");
const baseFile = (root: string) => path.join(root, SYNC_FOLDER, "base.json");
const hashesFile = (root: string) => path.join(root, SYNC_FOLDER, "hashes.json");

export async function readLink(root: string): Promise<SyncLink | undefined> {
  try {
    const value = JSON.parse(await readFile(linkFile(root), "utf8")) as Partial<SyncLink>;
    return value.version === 1 && typeof value.projectId === "string" && typeof value.ownerId === "string" && typeof value.service === "string" ? (value as SyncLink) : undefined;
  } catch {
    return undefined;
  }
}

export const writeLink = (root: string, link: SyncLink) => writeAtomicAsync(linkFile(root), `${JSON.stringify(link, null, 2)}\n`);

/** Forgets the link here; the project's files are untouched. */
export const removeLink = (root: string) => rm(path.join(root, SYNC_FOLDER), { recursive: true, force: true });

export async function readBase(root: string): Promise<ManifestEntry[]> {
  try {
    const value = JSON.parse(await readFile(baseFile(root), "utf8")) as unknown;
    return Array.isArray(value) ? (value as ManifestEntry[]) : [];
  } catch {
    return [];
  }
}

export const writeBase = (root: string, manifest: ManifestEntry[]) => writeAtomicAsync(baseFile(root), `${JSON.stringify(manifest)}\n`);

type Hashes = Record<string, { bytes: number; mtimeMs: number; sha256: string }>;

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

/**
 * The project's files now, sorted by path, with those too large for the cloud apart. Hashes are remembered by size and
 * modification time, so a status check reads only what changed.
 */
export async function localManifest(root: string): Promise<{ manifest: ManifestEntry[]; tooLarge: string[] }> {
  const { files } = await projectArchiveFiles(root);
  let known: Hashes = {};
  try {
    known = JSON.parse(await readFile(hashesFile(root), "utf8")) as Hashes;
  } catch {
    // None yet.
  }
  const next: Hashes = {};
  const manifest: ManifestEntry[] = [];
  const tooLarge: string[] = [];
  for (const file of files) {
    if (file.path.startsWith(`${SYNC_FOLDER}/`)) continue;
    if (file.bytes > MAX_BLOB_BYTES) {
      tooLarge.push(file.path);
      continue;
    }
    const full = path.join(root, file.path);
    const info = await stat(full);
    const seen = known[file.path];
    const sha256 = seen && seen.bytes === info.size && seen.mtimeMs === info.mtimeMs ? seen.sha256 : await sha256File(full);
    next[file.path] = { bytes: info.size, mtimeMs: info.mtimeMs, sha256 };
    manifest.push({ path: file.path, sha256, bytes: info.size });
  }
  await writeAtomicAsync(hashesFile(root), JSON.stringify(next)).catch(() => {});
  manifest.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { manifest, tooLarge };
}

export function byPath(manifest: ManifestEntry[]): Map<string, ManifestEntry> {
  return new Map(manifest.map((entry) => [entry.path, entry]));
}

export function sameManifest(a: ManifestEntry[], b: ManifestEntry[]): boolean {
  if (a.length !== b.length) return false;
  const other = byPath(b);
  return a.every((entry) => other.get(entry.path)?.sha256 === entry.sha256);
}

/** Paths that differ between two manifests (added, removed or changed). */
export function changedPaths(from: ManifestEntry[], to: ManifestEntry[]): string[] {
  const a = byPath(from);
  const b = byPath(to);
  const paths = new Set([...a.keys(), ...b.keys()]);
  return [...paths].filter((each) => a.get(each)?.sha256 !== b.get(each)?.sha256).sort();
}

/**
 * Merges what changed here and what changed in the cloud since the base, file by file. A file changed on one side
 * only takes that side; changed the same way on both is fine; changed differently on both is a conflict, which this
 * never decides.
 */
export function merge(base: ManifestEntry[], local: ManifestEntry[], remote: ManifestEntry[]): { merged: ManifestEntry[]; conflicts: string[] } {
  const b = byPath(base);
  const l = byPath(local);
  const r = byPath(remote);
  const merged: ManifestEntry[] = [];
  const conflicts: string[] = [];
  for (const each of [...new Set([...b.keys(), ...l.keys(), ...r.keys()])].sort()) {
    const was = b.get(each)?.sha256;
    const here = l.get(each);
    const there = r.get(each);
    let take: ManifestEntry | undefined;
    if (here?.sha256 === there?.sha256) take = here;
    else if (here?.sha256 === was) take = there;
    else if (there?.sha256 === was) take = here;
    else {
      conflicts.push(each);
      continue;
    }
    if (take) merged.push(take);
  }
  return { merged, conflicts };
}

/** A path from the cloud that is safe to write in the project: inside it, and nowhere sync keeps out. */
export function safePath(relative: string): boolean {
  if (!relative || relative.includes("\\") || relative.includes("\0") || path.posix.isAbsolute(relative)) return false;
  const parts = relative.split("/");
  if (parts.some((part) => part === "" || part === "." || part === ".." || part === ".git" || part === "node_modules")) return false;
  return !relative.startsWith(`${SYNC_FOLDER}/`) && relative !== SYNC_FOLDER;
}
