// OpenStage's cloud, the parts sharing uses: the publish v1 API that OpenStage
// already calls (POST /v1/games, POST /v1/games/:id/deployments, …). Signed in
// with the engine's account; nothing here changes the cloud.
import type { BuiltWith } from "./built.ts";
import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fetchWithTokenRetry, type AccountAccess } from "../account/module.ts";
import type { Config } from "../core/config.ts";
import { EngineError } from "../core/errors.ts";
import { netFetch } from "../core/network.ts";

export interface CloudGame {
  id: string;
  publisherId: string;
  title: string;
  /** What the community shows under the title; older clouds leave it out. */
  description?: string;
  /** The end of its page's address, `<site>/g/<name>`; older clouds leave it out. */
  name?: string;
  /** The bare game. */
  playUrl: string;
  /** The page to send people to: the game's own address while it is online; older clouds leave it out. */
  pageUrl?: string;
  /** Whether its own address (https://<name>.openstage.space) serves it; clouds without addresses leave it out. */
  siteOnline?: boolean;
  currentDeploymentId: string | null;
  /** Whether others may remix it, and under which license; clouds without remixes leave both out. */
  remixPolicy?: RemixPolicy;
  license?: License;
  remixedFrom?: Ancestor;
  lineage?: Ancestor[];
}

export type RemixPolicy = "off" | "remix";
/** The licenses a game can be shared under; the files of others (assets from libraries) keep their own. */
export const LICENSES = ["all-rights-reserved", "CC-BY-4.0", "CC-BY-SA-4.0", "CC-BY-NC-4.0", "CC0-1.0", "MIT"] as const;
export type License = (typeof LICENSES)[number];

/** A game a remix came from, as it was when remixed; `available` false once it is gone from the community. */
export interface Ancestor {
  gameId: string;
  deploymentId: string;
  title: string;
  authorId: string;
  authorName: string;
  license: License;
  remixedAt: string;
  available?: boolean;
}

export interface CloudDeployment {
  id: string;
  gameId: string;
  publishedAt: string;
}

/** One of the account's shared games, as `GET /v1/me/games` lists it (the cloud's ManagedCommunityGame). */
export interface MyGame extends Omit<CommunityGame, "publishedAt" | "author"> {
  listingStatus: "listed" | "unlisted";
  publishedAt?: string;
  updatedAt: string;
}

/** A maker's games and the likes they have in all, as `GET /v1/community/authors/:id` and `GET /v1/me/games` give them. */
export interface CloudProfile {
  author: { id: string; displayName: string; avatarUrl?: string };
  games: MyGame[];
  totalLikes: number;
}

/** A comment on a listed game: plain text, as its writer was named when they wrote it. */
export interface CloudComment {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; displayName: string; avatarUrl?: string };
}

/** A game listed in OpenStage's community, as `GET /v1/community/games` gives it (the cloud's PublishCommunityGame). */
export interface CommunityGame {
  id: string;
  title: string;
  description?: string;
  playUrl: string;
  pageUrl?: string;
  coverUrl?: string;
  publishedAt: string;
  /** When it first went on the community; a new version keeps it. */
  firstListedAt?: string;
  author: { id: string; displayName: string; avatarUrl?: string };
  /** `liked`: whether the account signed in likes it, when one is. */
  stats?: { viewCount: number; likeCount: number; liked?: boolean; commentCount?: number };
  remixPolicy?: RemixPolicy;
  license?: License;
  /** Its creator lets others remix it, and its version carries the project's files. */
  remixable?: boolean;
  /** Listed remixes of it, and people who started one. */
  remixCount?: number;
  remixStarts?: number;
  remixedFrom?: Ancestor;
  lineage?: Ancestor[];
  /** What its creator said changed in this version. */
  versionNotes?: string;
  /** The agents and models this version was made with, as the publisher's chats recorded them. */
  builtWith?: BuiltWith[];
}

/** A remix just started: the version's project files, behind a short-lived link. */
export interface RemixStart {
  game: CommunityGame;
  deploymentId: string;
  sourceUrl: string;
  sourceSha256: string;
  sourceBytes: number;
}

const UPLOAD_TIMEOUT_MS = 10 * 60_000;
const UPLOAD_TRIES = 4;
const UPLOADS_AT_ONCE = 6;
/** The cloud takes at most 100 MB in one request: a larger file goes in parts of this. */
const UPLOAD_PART_BYTES = 50 * 1024 * 1024;

/** A file of a version: `from` a path on this computer, or the bytes themselves. */
export interface UploadFile {
  path: string;
  bytes: number;
  sha256: string;
  from: string | Buffer;
}

export class Cloud {
  readonly #config: Config;
  readonly #account: AccountAccess;
  readonly #fetch: typeof fetch;

  constructor(config: Config, account: AccountAccess, fetcher: typeof fetch = netFetch) {
    this.#config = config;
    this.#account = account;
    this.#fetch = fetcher;
  }

  /** The cloud's address; throws when there is none. */
  url(): string {
    const url = this.#config.get("cloud.url").value?.replace(/\/+$/, "");
    if (!url) throw new EngineError("unavailable", "OpenStage's cloud isn't set up on this engine.", { next: "omg config set cloud.url <url>", retryable: false });
    return url;
  }

  /** The community's games, newest listed first (all of them without a limit), with their counts; anyone may look. */
  community(limit: number | undefined, signal?: AbortSignal): Promise<CommunityGame[]> {
    return this.#request(`/v1/community/games?metrics=true${limit ? `&limit=${limit}` : ""}`, { signal, anonymous: true });
  }

  /** A maker's listed games. */
  author(id: string, signal?: AbortSignal): Promise<CloudProfile> {
    return this.#request(`/v1/community/authors/${encodeURIComponent(id)}`, { signal, anonymous: true });
  }

  /** A listed game's comments, newest first, a page at a time: `nextCursor` reads the older ones. */
  comments(gameId: string, cursor: string | undefined, signal?: AbortSignal): Promise<{ comments: CloudComment[]; nextCursor?: string }> {
    return this.#request(`/v1/community/games/${encodeURIComponent(gameId)}/comments${cursor ? `?${new URLSearchParams({ cursor })}` : ""}`, { signal, anonymous: true });
  }

  addComment(gameId: string, body: string, signal?: AbortSignal): Promise<{ comment: CloudComment; commentCount: number }> {
    return this.#request(`/v1/community/games/${encodeURIComponent(gameId)}/comments`, { method: "POST", json: { body }, signal });
  }

  /** The account's own comment; anyone else's answers 404, as a missing one does. */
  async deleteComment(id: string, signal?: AbortSignal): Promise<void> {
    await this.#request(`/v1/community/comments/${encodeURIComponent(id)}`, { method: "DELETE", signal });
  }

  /** One listed game, as the community has it. */
  communityGame(id: string, signal?: AbortSignal): Promise<CommunityGame> {
    return this.#request(`/v1/community/games/${encodeURIComponent(id)}?metrics=true`, { signal, anonymous: true });
  }

  /** A listed game's listed remixes, newest first. */
  async remixes(id: string, signal?: AbortSignal): Promise<CommunityGame[]> {
    return (await this.#request<{ games: CommunityGame[] }>(`/v1/community/games/${encodeURIComponent(id)}/remixes?metrics=true`, { signal, anonymous: true })).games;
  }

  /** Starts remixing a game: refused unless its creator allows it, else a link to its current version's files. */
  remix(id: string, signal?: AbortSignal): Promise<RemixStart> {
    return this.#request(`/v1/community/games/${encodeURIComponent(id)}/remix`, { method: "POST", json: {}, signal });
  }

  /** Likes a listed game, or takes the like back, as the account signed in; its counts after. */
  like(id: string, liked: boolean, signal?: AbortSignal): Promise<{ viewCount: number; likeCount: number; liked?: boolean }> {
    return this.#request(`/v1/community/games/${encodeURIComponent(id)}/like`, { method: "PUT", json: { liked }, signal });
  }

  /** Throws unless both the cloud and a sign-in are there, before anything is built. */
  ready(): { url: string; user: NonNullable<ReturnType<AccountAccess["user"]>> } {
    const url = this.#config.get("cloud.url").value?.replace(/\/+$/, "");
    if (!url) throw new EngineError("unavailable", "Sharing isn't set up on this engine: it needs OpenStage's cloud address.", { next: "omg config set cloud.url <url>", retryable: false });
    const user = this.#account.user();
    if (!user) throw new EngineError("auth_required", "Sharing needs you signed in to OpenStage.", { next: "omg account login" });
    return { url, user };
  }

  /** The game, or undefined when it's gone or isn't this account's. */
  async game(id: string, signal?: AbortSignal): Promise<CloudGame | undefined> {
    try {
      return await this.#request<CloudGame>(`/v1/games/${encodeURIComponent(id)}`, { signal });
    } catch (cause) {
      if (cause instanceof CloudError && (cause.status === 404 || cause.status === 403)) return undefined;
      throw cause;
    }
  }

  /** The account as a maker: every game it has shared, listed or not. */
  async myProfile(signal?: AbortSignal): Promise<CloudProfile> {
    const profile = await this.#request<Partial<CloudProfile> | undefined>("/v1/me/games", { signal });
    return { author: profile?.author ?? { id: this.ready().user.id, displayName: "" }, games: profile?.games ?? [], totalLikes: profile?.totalLikes ?? 0 };
  }

  /** `remixedFrom`: the game and version this one was remixed from; the cloud checks it may be and records its lineage. */
  createGame(title: string, description: string, signal?: AbortSignal, remixedFrom?: { gameId: string; deploymentId: string }): Promise<CloudGame> {
    return this.#request("/v1/games", { method: "POST", json: { title, description, ...(remixedFrom ? { remixedFrom } : {}) }, idempotencyKey: `game-${randomUUID()}`, signal });
  }

  /** Title and description together: the cloud takes a description left out as none. Remix policy and license only when given. */
  updateGame(id: string, about: { title: string; description: string; remixPolicy?: RemixPolicy; license?: License }, signal?: AbortSignal): Promise<CloudGame> {
    return this.#request(`/v1/games/${encodeURIComponent(id)}`, { method: "PUT", json: about, signal });
  }

  /** A new name for the game's page; the one it had keeps leading to it until the next. */
  setName(id: string, name: string, signal?: AbortSignal): Promise<CloudGame> {
    return this.#request(`/v1/games/${encodeURIComponent(id)}/name`, { method: "PUT", json: { name }, signal });
  }

  /** Whether `name` could be the game's: free, or held by this game already. */
  nameAvailability(name: string, gameId: string, signal?: AbortSignal): Promise<{ name: string; available: boolean; reason?: "invalid" | "reserved" | "taken" }> {
    return this.#request(`/v1/game-names/${encodeURIComponent(name)}?${new URLSearchParams({ gameId })}`, { signal });
  }

  /**
   * Publishes the game's files as its new version; the same files again are the same version. They go straight to the
   * cloud's file store with the ticket it gives for this version, and it then checks that all are there. `source`: the
   * project's files as a zip, kept apart from the game for remixes. `notes`: what changed in it.
   */
  async publish(
    gameId: string,
    files: UploadFile[],
    options: { source?: { file: string; bytes: number; sha256: string }; notes?: string; builtWith?: BuiltWith[]; signal?: AbortSignal; progress?: (sent: number, total: number) => void } = {},
  ): Promise<{ game: CloudGame; deployment: CloudDeployment }> {
    const { source, signal } = options;
    const versions = `/v1/games/${encodeURIComponent(gameId)}/versions`;
    const about = { files: files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })), ...(source ? { source: { bytes: source.bytes, sha256: source.sha256 } } : {}) };
    const { versionId, uploadUrl, ticket } = await this.#request<{ versionId: string; uploadUrl: string; ticket: string }>(versions, { method: "POST", json: about, signal });
    const total = files.reduce((sum, file) => sum + file.bytes, source?.bytes ?? 0);
    let sent = 0;
    const waiting = [
      ...files.map((file) => ({ at: `site/${gameId}/${versionId}/${file.path.split("/").map(encodeURIComponent).join("/")}`, from: file.from, sha256: file.sha256 })),
      ...(source ? [{ at: `source/${gameId}/${versionId}`, from: source.file, sha256: source.sha256 }] : []),
    ];
    // One that fails stops the others.
    const stop = new AbortController();
    const until = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
    const send = async () => {
      for (let next = waiting.shift(); next; next = waiting.shift())
        await this.#upload(`${uploadUrl}/${next.at}`, ticket, next, until, (bytes) => options.progress?.((sent += bytes), total));
    };
    try {
      await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, () => send().catch((cause: unknown) => {
        stop.abort();
        throw cause;
      })));
    } catch (cause) {
      if (signal?.aborted) throw new EngineError("cancelled", "Cancelled.");
      throw cause;
    }
    return this.#request(`${versions}/${versionId}/publish`, {
      method: "POST",
      json: { ...about, ...(options.notes ? { notes: options.notes } : {}), ...(options.builtWith?.length ? { builtWith: options.builtWith } : {}) },
      signal,
      timeoutMs: 3 * 60_000,
    });
  }

  /** Puts one file at `url`: whole, or in parts when it is larger than a request may be. */
  async #upload(url: string, ticket: string, file: { from: string | Buffer; sha256: string }, signal: AbortSignal, sent: (bytes: number) => void): Promise<void> {
    const body = typeof file.from === "string" ? await openAsBlob(file.from) : new Blob([new Uint8Array(file.from)]);
    const ask = async <T>(method: string, query: string, content?: Blob | string, headers: Record<string, string> = {}): Promise<T> => {
      for (let attempt = 1; ; attempt++) {
        let failure: CloudError | EngineError;
        try {
          const timeout = AbortSignal.timeout(UPLOAD_TIMEOUT_MS);
          const response = await this.#fetch(`${url}${query}`, { method, headers: { authorization: `Bearer ${ticket}`, ...headers }, ...(content !== undefined ? { body: content } : {}), signal: AbortSignal.any([signal, timeout]) });
          const answer = (await response.json().catch(() => undefined)) as (T & { error?: { message?: string } }) | undefined;
          if (response.ok) return answer as T;
          failure = new CloudError(response.status, answer?.error?.message ?? `The cloud's file store answered ${response.status}.`);
          if (response.status < 500 && response.status !== 429) throw failure;
        } catch (cause) {
          if (signal.aborted || cause instanceof CloudError) throw cause;
          failure = new EngineError("unavailable", `The upload broke off (${cause instanceof Error ? cause.message : String(cause)}). Publish again.`, { retryable: true });
        }
        if (attempt === UPLOAD_TRIES) throw failure;
        await sleep(attempt * 1000, undefined, { signal });
      }
    };
    if (body.size <= UPLOAD_PART_BYTES) {
      await ask("PUT", "", body, { "x-content-sha256": file.sha256 });
      return sent(body.size);
    }
    const { uploadId } = await ask<{ uploadId: string }>("POST", "?uploads");
    const upload = encodeURIComponent(uploadId);
    const parts: { partNumber: number; etag: string }[] = [];
    for (let at = 0; at < body.size; at += UPLOAD_PART_BYTES) {
      const part = body.slice(at, at + UPLOAD_PART_BYTES);
      parts.push(await ask("PUT", `?uploadId=${upload}&partNumber=${parts.length + 1}`, part));
      sent(part.size);
    }
    await ask("POST", `?uploadId=${upload}`, JSON.stringify({ parts }));
  }

  /** Puts the game's own address on the web or takes it off; the game stays published either way. */
  setSite(id: string, online: boolean, signal?: AbortSignal): Promise<CloudGame> {
    return this.#request(`/v1/games/${encodeURIComponent(id)}/site`, { method: "PUT", json: { online }, signal });
  }

  async setListing(id: string, status: "listed" | "unlisted", signal?: AbortSignal): Promise<void> {
    await this.#request(`/v1/games/${encodeURIComponent(id)}/listing`, { method: "PUT", json: { status }, signal });
  }

  async deleteGame(id: string, signal?: AbortSignal): Promise<void> {
    await this.#request(`/v1/games/${encodeURIComponent(id)}`, { method: "DELETE", signal });
  }

  /** `anonymous`: the cloud answers without a sign-in, so one is sent only when there is one. */
  async #request<T>(pathname: string, options: { method?: string; json?: unknown; idempotencyKey?: string; signal?: AbortSignal | undefined; timeoutMs?: number; anonymous?: boolean } = {}): Promise<T> {
    const url = options.anonymous ? this.url() : this.ready().url;
    const authenticated = !options.anonymous || Boolean(this.#account.user());
    const send = async (token?: string) => {
      const headers: Record<string, string> = {};
      if (token) headers.authorization = `Bearer ${token}`;
      if (options.json !== undefined) headers["content-type"] = "application/json";
      if (options.idempotencyKey) headers["idempotency-key"] = options.idempotencyKey;
      const timeout = AbortSignal.timeout(options.timeoutMs ?? 60_000);
      return this.#fetch(`${url}${pathname}`, {
        method: options.method ?? "GET",
        headers,
        ...(options.json !== undefined ? { body: JSON.stringify(options.json) } : {}),
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      });
    };
    let response: Response;
    try {
      if (authenticated && options.anonymous) {
        let inFetch = false;
        try {
          response = await fetchWithTokenRetry(
            this.#account,
            async (token) => {
              inFetch = true;
              const res = await send(token);
              inFetch = false;
              return res;
            },
            { signal: options.signal },
          );
        } catch (cause) {
          if (options.signal?.aborted || (cause instanceof EngineError && cause.code === "cancelled") || inFetch) throw cause;
          response = await send();
        }
        if (response.status === 401) {
          await response.body?.cancel().catch(() => {});
          response = await send();
        }
      } else {
        response = authenticated ? await fetchWithTokenRetry(this.#account, send, { signal: options.signal }) : await send();
      }
    } catch (cause) {
      if (cause instanceof EngineError) throw cause;
      if (options.signal?.aborted) throw new EngineError("cancelled", "Cancelled.");
      throw new EngineError("unavailable", `Couldn't reach OpenStage's cloud (${cause instanceof Error ? cause.message : String(cause)}).`, { retryable: true });
    }
    if (response.status === 204) return undefined as T;
    const body = (await response.json().catch(() => undefined)) as { error?: { code?: string; message?: string } | string } | undefined;
    if (!response.ok) {
      const error = typeof body?.error === "string" ? { code: body.error } : body?.error;
      throw new CloudError(response.status, error?.message ?? `The cloud answered ${response.status}${error?.code ? ` (${error.code})` : ""}.`, error?.code);
    }
    return body as T;
  }
}

export class CloudError extends Error {
  readonly status: number;
  readonly cloudCode?: string;
  constructor(status: number, message: string, cloudCode?: string) {
    super(message);
    this.status = status;
    this.cloudCode = cloudCode;
  }

  toEngineError(): EngineError {
    if (this.status === 401) return new EngineError("auth_required", `OpenStage's cloud didn't take the sign-in: ${this.message}`, { next: "omg account login" });
    if (this.status === 413) return new EngineError("invalid_input", `The game is too large to share: ${this.message}`);
    if (this.status === 429 || this.status >= 500) return new EngineError("unavailable", this.message, { retryable: true });
    if (this.status === 400) return new EngineError("invalid_input", this.message);
    if (this.status === 409) return new EngineError("conflict", this.message);
    return new EngineError("failed", this.message);
  }
}
