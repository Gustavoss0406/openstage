// The cloud side of project sync, straight on Supabase with the signed-in person's own token: their linked projects
// (`cloud_projects`) and revisions in Postgres, which row level security keeps theirs alone, the one function that
// moves a project forward (`push_project_revision`, compare-and-set on the head), and file contents by hash in their
// private folder of the `project-blobs` bucket. See supabase/migrations.
import { fetchWithTokenRetry, type AccountAccess } from "../account/module.ts";
import type { Config } from "../core/config.ts";
import { EngineError } from "../core/errors.ts";
import { netFetch } from "../core/network.ts";
import type { ManifestEntry } from "./local.ts";

const TIMEOUT_MS = 30_000;
const BLOB_TIMEOUT_MS = 10 * 60_000;

export interface CloudProject {
  id: string;
  name: string;
  syncEnabled: boolean;
  headRevision: number;
  updatedAt: string;
}

export interface CloudRevision {
  revision: number;
  parent: number | null;
  device: string;
  files: number;
  bytes: number;
  createdAt: string;
}

export type PushResult = { revision: number } | { conflict: true; head: number } | { missing: string[] };

const project = (row: Record<string, any>): CloudProject => ({ id: row.id, name: row.name, syncEnabled: row.sync_enabled, headRevision: row.head_revision, updatedAt: row.updated_at });

export class SyncRemote {
  readonly #config: Config;
  readonly #account: AccountAccess;
  readonly #fetch: typeof fetch;

  constructor(config: Config, account: AccountAccess, fetcher: typeof fetch = netFetch) {
    this.#config = config;
    this.#account = account;
    this.#fetch = fetcher;
  }

  /** The service and the signed-in account; refuses before anything else when either is missing. */
  ready(why: string): { url: string; key: string; userId: string; email?: string } {
    const url = this.#config.get("auth.url").value?.replace(/\/+$/, "");
    const key = this.#config.get("auth.key").value;
    if (!url || !key) throw new EngineError("unavailable", "Sync isn't set up on this engine: it needs OpenStage's sign-in service.", { next: "omg config set auth.url <url> && omg config set auth.key <key>", retryable: false });
    const user = this.#account.user();
    if (!user) throw new EngineError("auth_required", `${why} needs you signed in to OpenStage. Your projects stay on this computer either way; the account only adds the cloud copy.`, { next: "omg account login" });
    return { url, key, userId: user.id, ...(user.email ? { email: user.email } : {}) };
  }

  /** The service's address, signed in or not (the link remembers it). */
  service(): string | undefined {
    return this.#config.get("auth.url").value?.replace(/\/+$/, "");
  }

  async projects(signal?: AbortSignal): Promise<CloudProject[]> {
    const rows = await this.#rest<Record<string, any>[]>("GET", "cloud_projects?select=*&order=updated_at.desc", undefined, signal);
    return rows.map(project);
  }

  async project(id: string, signal?: AbortSignal): Promise<CloudProject | undefined> {
    const rows = await this.#rest<Record<string, any>[]>("GET", `cloud_projects?select=*&id=eq.${encodeURIComponent(id)}`, undefined, signal);
    return rows[0] ? project(rows[0]) : undefined;
  }

  async link(name: string, signal?: AbortSignal): Promise<CloudProject> {
    const rows = await this.#rest<Record<string, any>[]>("POST", "cloud_projects?select=*", { name: name.slice(0, 200) || "Untitled", sync_enabled: false }, signal);
    return project(rows[0]!);
  }

  async setSync(id: string, on: boolean, signal?: AbortSignal): Promise<CloudProject | undefined> {
    const rows = await this.#rest<Record<string, any>[]>("PATCH", `cloud_projects?select=*&id=eq.${encodeURIComponent(id)}`, { sync_enabled: on }, signal);
    return rows[0] ? project(rows[0]) : undefined;
  }

  async rename(id: string, name: string, signal?: AbortSignal): Promise<void> {
    await this.#rest("PATCH", `cloud_projects?id=eq.${encodeURIComponent(id)}`, { name: name.slice(0, 200) }, signal);
  }

  /** Removes the cloud copy and every revision of it; nothing on any computer is touched. */
  async remove(id: string, signal?: AbortSignal): Promise<void> {
    await this.#rest("DELETE", `cloud_projects?id=eq.${encodeURIComponent(id)}`, undefined, signal);
  }

  async revisions(id: string, signal?: AbortSignal): Promise<CloudRevision[]> {
    const rows = await this.#rest<Record<string, any>[]>("GET", `cloud_project_revisions?select=revision,parent,device,files,bytes,created_at&project_id=eq.${encodeURIComponent(id)}&order=revision.desc&limit=100`, undefined, signal);
    return rows.map((row) => ({ revision: row.revision, parent: row.parent, device: row.device, files: row.files, bytes: Number(row.bytes), createdAt: row.created_at }));
  }

  async manifest(id: string, revision: number, signal?: AbortSignal): Promise<ManifestEntry[]> {
    if (revision === 0) return [];
    const rows = await this.#rest<{ manifest: ManifestEntry[] }[]>("GET", `cloud_project_revisions?select=manifest&project_id=eq.${encodeURIComponent(id)}&revision=eq.${revision}`, undefined, signal);
    if (!rows[0]) throw new EngineError("not_found", `The cloud has no revision ${revision} of this project.`);
    return rows[0].manifest;
  }

  push(id: string, base: number, manifest: ManifestEntry[], device: string, signal?: AbortSignal): Promise<PushResult> {
    return this.#rest<PushResult>("POST", "rpc/push_project_revision", { p_project: id, p_base: base, p_manifest: manifest, p_device: device }, signal);
  }

  /** Keeps a file's content by its hash; one already there is fine (contents never change under a hash). */
  async upload(sha256: string, bytes: Uint8Array, signal?: AbortSignal): Promise<void> {
    const { url, key, userId } = this.ready("Sync");
    const response = await this.#send(
      (token) =>
        this.#fetch(`${url}/storage/v1/object/project-blobs/${userId}/${sha256}`, {
          method: "POST",
          headers: { apikey: key, authorization: `Bearer ${token}`, "content-type": "application/octet-stream", "x-upsert": "false" },
          body: bytes,
          signal: timed(signal, BLOB_TIMEOUT_MS),
        }),
      signal,
    );
    if (response.ok) return;
    const text = await response.text().catch(() => "");
    // Storage answers a file already kept with 400/409 "Duplicate" / "already exists".
    if ((response.status === 409 || response.status === 400) && /duplicate|already exists/i.test(text)) return;
    throw refused(response.status, text, "keep a file in the cloud");
  }

  async download(sha256: string, signal?: AbortSignal): Promise<Uint8Array> {
    const { url, key, userId } = this.ready("Sync");
    const response = await this.#send(
      (token) => this.#fetch(`${url}/storage/v1/object/authenticated/project-blobs/${userId}/${sha256}`, { headers: { apikey: key, authorization: `Bearer ${token}` }, signal: timed(signal, BLOB_TIMEOUT_MS) }),
      signal,
    );
    if (!response.ok) throw refused(response.status, await response.text().catch(() => ""), "read a file from the cloud");
    return new Uint8Array(await response.arrayBuffer());
  }

  async #send(send: (token: string) => Promise<Response>, signal?: AbortSignal): Promise<Response> {
    try {
      return await fetchWithTokenRetry(this.#account, send, { signal });
    } catch (cause) {
      if (cause instanceof EngineError) throw cause;
      if (signal?.aborted) throw new EngineError("cancelled", "Cancelled.");
      throw new EngineError("unavailable", `Couldn't reach OpenStage's cloud (${cause instanceof Error ? cause.message : String(cause)}). Your project is safe on this computer; sync again when you're online.`, { retryable: true });
    }
  }

  async #rest<T>(method: string, pathname: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const { url, key } = this.ready("Sync");
    const response = await this.#send(
      (token) =>
        this.#fetch(`${url}/rest/v1/${pathname}`, {
          method,
          headers: { apikey: key, authorization: `Bearer ${token}`, "content-type": "application/json", ...(method === "POST" || method === "PATCH" ? { prefer: "return=representation" } : {}) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: timed(signal, TIMEOUT_MS),
        }),
      signal,
    );
    const text = await response.text();
    if (!response.ok) throw refused(response.status, text, "sync");
    return (text ? JSON.parse(text) : undefined) as T;
  }
}

function timed(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function refused(status: number, text: string, doing: string): EngineError {
  let said: string | undefined;
  try {
    const body = JSON.parse(text) as { message?: string; error?: string; msg?: string };
    said = body.message ?? body.msg ?? body.error;
  } catch {
    said = text.slice(0, 200) || undefined;
  }
  if (status === 401) return new EngineError("auth_required", "Your sign-in has expired; sign in again to sync.", { next: "omg account login" });
  if (status === 403) return new EngineError("unauthorized", `The cloud refused to ${doing}: this isn't your account's.`);
  if (status === 404) return new EngineError("not_found", `The cloud has no such project${said ? ` (${said})` : ""}.`);
  if (status === 413) return new EngineError("invalid_input", "A file is larger than the cloud keeps (50 MB).");
  return new EngineError("unavailable", `Couldn't ${doing}: the cloud answered ${status}${said ? ` (${said})` : ""}.`, { retryable: status >= 500 || status === 429 });
}
