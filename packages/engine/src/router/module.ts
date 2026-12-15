// Tibum Engine: the free model router behind the gateway. An agent asks the gateway for `tibum-free` (or
// `tibum-free-fast`) in OpenAI's Chat Completions format; the router picks a model the person can use for free with
// their own key (Gemini, Groq, OpenRouter's `:free` models, NVIDIA, Z.ai), sends the request there, and when a provider
// is rate-limited, down or refuses the key, moves on to the next provider before any of the answer has been sent.
//
// One key per person per provider, always theirs: the router never pools keys or makes accounts, and a 429 moves to
// another provider, never to another key. Model ids drift every month, so routes are not fixed ids: each provider lists
// patterns in order of preference, matched against its live `/models` list (newest version first).
import type { ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { piProvider, setPiProvider } from "../providers/custom.ts";
import { providerKeys } from "../providers/module.ts";

/** Pi's provider for the router's models, beside `tibum` (the account's relay). */
export const FREE_PROVIDER = "tibum-free";

/** The models the gateway answers with the router: best quality first, or fastest first. */
// `tibum-free-deep` prefers the biggest reasoning model a provider has (Nemotron 3 Ultra), slower and steadier.
export const FREE_MODELS = { "tibum-free": "quality", "tibum-free-fast": "fast", "tibum-free-deep": "deep" } as const;
export type FreeModel = keyof typeof FREE_MODELS;
export const isFreeModel = (model: unknown): model is FreeModel => typeof model === "string" && Object.hasOwn(FREE_MODELS, model);

export interface FreeProvider {
  /** The id its key is kept under in the provider keys. */
  id: string;
  baseUrl: string;
  /** Which of its models may be used for free: all, or only these. */
  free?: (model: string) => boolean;
  /**
   * Patterns in order of preference, for each kind of request: a request with a picture in it is for `vision`;
   * `deep`, when a provider has no such model, falls back to `quality`.
   */
  prefer: Record<"quality" | "fast" | "vision", RegExp[]> & { deep?: RegExp[] };
  /** The request as this provider takes it, when it differs from OpenAI's. */
  adapt?: (body: Record<string, unknown>) => Record<string, unknown>;
}

/** Providers in the order the router tries them (see docs/decisions.md for why this order). */
export const FREE_PROVIDERS: FreeProvider[] = [
  {
    id: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    free: (model) => model.endsWith(":free"),
    prefer: {
      quality: [/nemotron-[\d.]+-super-vl/, /\/glm-[\d.]+:free$/, /nemotron-3-ultra/, /gemma-4-31b/, /nemotron(?!.*(embed|safety|guard|reward))/],
      deep: [/nemotron-3-ultra/, /nemotron-[\d.]+-super-vl/],
      fast: [/nemotron-[\d.]+-lightning/, /gemma-4-26b/, /lfm/],
      vision: [/nemotron-[\d.]+-super-vl/, /gemma-4-31b/, /gemma-4-26b/],
    },
  },
  {
    id: "nvidia",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    prefer: { quality: [/nemotron-[\d.]+-super-vl/, /nemotron-3-ultra/, /nemotron(?!.*(embed|safety|guard|reward))/], deep: [/nemotron-3-ultra/, /nemotron-[\d.]+-super-vl/], fast: [/nemotron.*(nano|lightning)/, /nemotron(?!.*(embed|safety|guard|reward))/], vision: [/nemotron-[\d.]+-super-vl/, /nemotron.*(vl|omni)/] },
  },
  {
    id: "google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    // compat: since 0.0.0-beta.6, remove from 0.0.0-beta.8 and 2027-01-15. Gemini's OpenAI endpoint refuses fields and pictures Pi sends.
    adapt: (body) => geminiBody(body),
    prefer: {
      quality: [/^(models\/)?gemini-[\d.]+-flash$/, /^(models\/)?gemma-4-31b/],
      fast: [/^(models\/)?gemini-[\d.]+-flash-lite$/, /^(models\/)?gemini-[\d.]+-flash$/],
      vision: [/^(models\/)?gemini-[\d.]+-flash$/, /^(models\/)?gemini-[\d.]+-flash-lite$/],
    },
  },
  { id: "groq", baseUrl: "https://api.groq.com/openai/v1", adapt: (body) => withoutReasoning(body), prefer: { quality: [/gpt-oss-120b/, /qwen3/], fast: [/gpt-oss-20b/, /qwen3/], vision: [/llama-4-(scout|maverick)/] } },
  { id: "zai", baseUrl: "https://api.z.ai/api/paas/v4", prefer: { quality: [/^glm-[\d.]+-flash$/], fast: [/^glm-[\d.]+-flash$/], vision: [/^glm-[\d.]+v-flash$/] } },
];

const MAX_ATTEMPTS = 4;
const BUDGET_MS = 45_000;
/**
 * How long a model may take to start answering before the next is tried: a streamed answer starts at once when the
 * model is serving (NVIDIA's free endpoints sometimes take a request and say nothing for minutes); a whole one
 * arrives only when written.
 */
const ANSWER_MS = { streamed: 60_000, whole: 300_000 } as const;
/**
 * The longest the router waits for a resting provider to come back when every provider rests: NVIDIA's free models
 * answer 429 when busy, at any pace, and take requests again within a minute, so a request waits rather than fails.
 */
const WAIT_MS = 60_000;
const MODELS_TTL_MS = 6 * 60 * 60_000;
/** How long a provider rests after a failure, unless it says how long itself (`retry-after`). */
const REST_MS = { limited: 60_000, refused: 10 * 60_000, failed: 30_000, silent: 5 * 60_000 } as const;
const DROPPED_RESPONSE = new Set(["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive", "set-cookie"]);

/** A model id's version numbers, for picking the newest of the ones a pattern matches. */
function version(model: string): number[] {
  return (model.match(/\d+(?:\.\d+)*/g) ?? []).flatMap((part) => part.split(".").map(Number));
}
function newer(a: string, b: string): number {
  const [x, y] = [version(a), version(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  return a.localeCompare(b);
}

/** The model of `models` a provider prefers for `kind`, or none. */
export function pickModel(provider: FreeProvider, models: string[], kind: keyof FreeProvider["prefer"], skip: (model: string) => boolean = () => false): string | undefined {
  const usable = (provider.free ? models.filter(provider.free) : models).filter((model) => !skip(model.replace(/^models\//, "")));
  for (const pattern of provider.prefer[kind] ?? provider.prefer.quality) {
    const matches = usable.filter((model) => pattern.test(model)).sort(newer);
    if (matches[0]) return matches[0].replace(/^models\//, "");
  }
  return undefined;
}

/** A request without the reasoning other models wrote in earlier answers (`reasoning_content`), which Groq refuses (400). */
export function withoutReasoning(body: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(body.messages)) return body;
  const drop = ({ reasoning_content: _reasoning, ...rest }: Record<string, unknown>) => rest;
  return { ...body, messages: body.messages.map((message) => (message && typeof message === "object" ? drop(message as Record<string, unknown>) : message)) };
}

/** A duration as Groq writes it in its rate-limit headers ("14m24s", "7.66s", "840ms"), in milliseconds. */
export function headerMs(value: string | null): number | undefined {
  if (!value) return undefined;
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value) * 1000;
  const parts = [...value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)];
  if (!parts.length) return undefined;
  return parts.reduce((sum, [, amount, unit]) => sum + Number(amount) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[unit as "ms"], 0);
}

/** About how many tokens a request's messages take, at four characters a token. */
function tokensOf(body: Record<string, unknown>): number {
  return Math.ceil(JSON.stringify(body.messages ?? []).length / 4);
}

/**
 * A request as Gemini's OpenAI endpoint takes it: it answers 400 to `store`, `prompt_cache_key` and `metadata`
 * ("Unknown name"), to a picture in a tool's answer ("Invalid content part type: image_url"), and to a tool call with
 * no thought signature ("Function call is missing a thought_signature"), as every call made by another provider's
 * model is: those get the placeholder Gemini takes in place of one.
 */
export function geminiBody({ store: _store, prompt_cache_key: _cache, metadata: _metadata, ...body }: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(body.messages)) return body;
  const signed = (call: Record<string, unknown>) =>
    (call.extra_content as { google?: { thought_signature?: unknown } } | undefined)?.google?.thought_signature
      ? call
      : { ...call, extra_content: { ...(call.extra_content as object), google: { ...(call.extra_content as { google?: object } | undefined)?.google, thought_signature: "skip_thought_signature_validator" } } };
  const messages = picturesFromPerson(body.messages).map((message) => {
    const calls = (message as { tool_calls?: unknown }).tool_calls;
    return Array.isArray(calls) ? { ...(message as object), tool_calls: calls.map((call) => signed(call as Record<string, unknown>)) } : message;
  });
  return { ...body, messages };
}

/**
 * The conversation with every picture a tool returned moved into a message of the person's right after that run of
 * tools' answers (which must stay together after the call that asked for them), each answer saying where it went.
 */
function picturesFromPerson(messages: unknown[]): unknown[] {
  const isPicture = (part: unknown) => (part as { type?: unknown })?.type === "image_url";
  const out: unknown[] = [];
  let held: unknown[] = [];
  const release = () => {
    if (held.length) out.push({ role: "user", content: [{ type: "text", text: "The pictures the tools above returned:" }, ...held] });
    held = [];
  };
  for (const message of messages) {
    const { role, content } = (message ?? {}) as { role?: unknown; content?: unknown };
    if (role !== "tool") release();
    if (role === "tool" && Array.isArray(content) && content.some(isPicture)) {
      held.push(...content.filter(isPicture));
      const text = content.filter((part) => !isPicture(part));
      out.push({ ...(message as object), content: [...text, { type: "text", text: "(Its picture follows in the next message.)" }] });
      continue;
    }
    out.push(message);
  }
  release();
  return out;
}

/** What the gateway's caller gets when no provider answered: what was tried, and what to add. */
function noRoute(tried: string[]): string {
  if (!tried.length) return "Tibum Engine has no free provider to use. Add a free key in Settings → Providers (Gemini, Groq or OpenRouter take two minutes).";
  return `Every free provider Tibum Engine tried is unavailable right now (${tried.join("; ")}). Wait a minute, or add another free key in Settings → Providers.`;
}

export class FreeRouter {
  readonly #home: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #log: (message: string) => void;
  readonly #providers: FreeProvider[];
  readonly #ms: { streamed: number; whole: number; wait: number };
  /** Until when each provider rests. */
  readonly #resting = new Map<string, number>();
  /** The tokens a minute each provider said it takes, where it says (Groq's free keys take 8000). */
  readonly #tokens = new Map<string, number>();
  readonly #models = new Map<string, { at: number; key: string; models: string[] }>();

  constructor(options: { home: string; fetch: typeof fetch; now?: () => number; providers?: FreeProvider[]; log?: (message: string) => void; routerMs?: { streamed: number; whole: number; wait: number } }) {
    this.#home = options.home;
    this.#fetch = options.fetch;
    this.#now = options.now ?? Date.now;
    this.#log = options.log ?? (() => {});
    this.#providers = options.providers ?? FREE_PROVIDERS;
    this.#ms = options.routerMs ?? { ...ANSWER_MS, wait: WAIT_MS };
  }

  /** The providers the person has a key for, in order. */
  usable(): { provider: FreeProvider; key: string }[] {
    const keys = providerKeys(this.#home).read();
    return this.#providers.flatMap((provider) => (keys[provider.id] ? [{ provider, key: keys[provider.id]! }] : []));
  }

  async #list(provider: FreeProvider, key: string, signal: AbortSignal): Promise<string[]> {
    const cached = this.#models.get(provider.id);
    if (cached && cached.key === key && this.#now() - cached.at < MODELS_TTL_MS) return cached.models;
    const answer = await this.#fetch(`${provider.baseUrl}/models`, { headers: { authorization: `Bearer ${key}` }, signal });
    if (!answer.ok) throw Object.assign(new Error(`${provider.id} listed no models (${answer.status})`), { status: answer.status });
    const body = (await answer.json()) as { data?: { id?: unknown }[]; models?: { name?: unknown }[] };
    const models = [...(body.data ?? []).map((model) => model.id), ...(body.models ?? []).map((model) => model.name)].filter((id): id is string => typeof id === "string");
    this.#models.set(provider.id, { at: this.#now(), key, models });
    return models;
  }

  #rest(provider: string, ms: number): void {
    this.#resting.set(provider, this.#now() + ms);
  }

  /**
   * What a provider's answer says of its limits (Groq: x-ratelimit-*-requests and -tokens; OpenRouter:
   * x-ratelimit-remaining and -reset): one with no requests left rests until they come back, before it answers 429.
   */
  #heed(provider: string, headers: Headers): void {
    const tokens = Number(headers.get("x-ratelimit-limit-tokens"));
    if (tokens > 0) this.#tokens.set(provider, tokens);
    const left = headers.get("x-ratelimit-remaining-requests") ?? headers.get("x-ratelimit-remaining");
    if (left === null || Number(left) > 0) return;
    const groq = headerMs(headers.get("x-ratelimit-reset-requests"));
    const reset = Number(headers.get("x-ratelimit-reset"));
    const until = groq ?? (Number.isFinite(reset) && reset > 0 ? (reset > 1e12 ? reset : reset * 1000) - this.#now() : undefined);
    this.#rest(provider, until && until > 0 ? until : REST_MS.limited);
  }

  /** Answers one Chat Completions request on `response`, trying providers in order until one takes it. */
  async handle(body: Record<string, unknown>, response: ServerResponse, signal: AbortSignal): Promise<void> {
    // A picture in the conversation (a playtest's screenshot) needs a model that sees: other requests choose by name.
    const kind = seesPictures(body) ? "vision" : (FREE_MODELS[body.model as FreeModel] ?? "quality");
    const started = this.#now();
    const tried: string[] = [];
    let attempts = 0;
    // Time spent on a silent model or waiting for a resting one isn't held against the budget, which is for retrying
    // the ones that answer "no".
    let silence = 0;
    let waited = 0;
    const size = tokensOf(body);
    for (;;) {
      for (const { provider, key } of this.usable()) {
        if (attempts >= MAX_ATTEMPTS || this.#now() - started - silence - waited > BUDGET_MS || signal.aborted) break;
        if ((this.#resting.get(provider.id) ?? 0) > this.#now()) {
          tried.push(`${provider.id}: resting`);
          continue;
        }
        // Bigger than all a provider takes in a minute: it would only answer 413 or 429.
        const most = this.#tokens.get(provider.id);
        if (most && size > most) {
          tried.push(`${provider.id}: the request (about ${size} tokens) is more than its ${most} tokens a minute`);
          continue;
        }
        attempts++;
        let models: string[];
        try {
          models = await this.#list(provider, key, signal);
        } catch (cause) {
          if (signal.aborted) return;
          const status = (cause as { status?: number }).status;
          this.#rest(provider.id, status === 401 || status === 403 ? REST_MS.refused : REST_MS.failed);
          tried.push(`${provider.id}: ${cause instanceof Error ? cause.message : String(cause)}`);
          continue;
        }
        // A model that failed on its own (a server error) rests alone: the provider's next one is tried before moving on.
        let model: string | undefined;
        let upstream: Response | undefined;
        while ((model = pickModel(provider, models, kind, (each) => (this.#resting.get(`${provider.id}/${each}`) ?? 0) > this.#now()))) {
          // Aborted with the request, or when the model says nothing in time; once it answers, only with the request.
          const waiting = new AbortController();
          const forward = () => waiting.abort();
          signal.addEventListener("abort", forward);
          const patience = body.stream ? this.#ms.streamed : this.#ms.whole;
          const silent = setTimeout(() => waiting.abort(), patience);
          try {
            upstream = await this.#fetch(`${provider.baseUrl}/chat/completions`, {
              method: "POST",
              headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
              body: JSON.stringify({ ...(provider.adapt ? provider.adapt(body) : body), model }),
              signal: waiting.signal,
            });
          } catch (cause) {
            if (signal.aborted) return;
            if (waiting.signal.aborted) {
              // Silent: that model rests a while (a provider that holds one request tends to hold the next, so the next
              // provider is tried rather than its other models).
              this.#rest(`${provider.id}/${model}`, REST_MS.silent);
              tried.push(`${provider.id}/${model}: no answer in ${Math.round(patience / 1000)} s`);
              silence += patience;
              upstream = undefined;
              break;
            }
            this.#rest(provider.id, REST_MS.failed);
            tried.push(`${provider.id}/${model}: ${cause instanceof Error ? cause.message : String(cause)}`);
            break;
          } finally {
            // The listener stays: the answer's body still stops when the request does.
            clearTimeout(silent);
          }
          this.#heed(provider.id, upstream.headers);
          if (upstream.ok) break;
          // A refused request says why, the one failure the next request may repeat: its first words go in the log.
          const why = upstream.status === 400 || upstream.status === 422 ? (await upstream.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 240) : (await upstream.body?.cancel().catch(() => {}), "");
          tried.push(`${provider.id}/${model}: HTTP ${upstream.status}${why ? ` (${why})` : ""}`);
          const status = upstream.status;
          if (status >= 500) {
            this.#rest(`${provider.id}/${model}`, REST_MS.failed);
            if (++attempts >= MAX_ATTEMPTS || this.#now() - started - silence - waited > BUDGET_MS) break;
            continue;
          }
          // A request this provider won't take (400, 413, 422) says nothing about the next one: no rest.
          if (status !== 429 && status !== 401 && status !== 402 && status !== 403 && status !== 404) break;
          const retryAfter = Number(upstream.headers.get("retry-after"));
          // OpenRouter's daily free quota says when it comes back (x-ratelimit-reset, epoch milliseconds or seconds).
          const reset = Number(upstream.headers.get("x-ratelimit-reset"));
          const untilReset = Number.isFinite(reset) && reset > 0 ? (reset > 1e12 ? reset : reset * 1000) - this.#now() : 0;
          this.#rest(
            provider.id,
            status === 429
              ? Number.isFinite(retryAfter) && retryAfter > 0
                ? retryAfter * 1000
                : untilReset > 0
                  ? untilReset
                  : REST_MS.limited
              : status === 404
                ? (this.#models.delete(provider.id), REST_MS.failed)
                : REST_MS.refused,
          );
          break;
        }
        if (!upstream?.ok || !model) {
          if (!upstream && !tried.some((each) => each.startsWith(`${provider.id}/`))) tried.push(`${provider.id}: no free model ${kind === "vision" ? "that sees pictures" : "fits"}`);
          continue;
        }
        // Taken: the answer goes back as it comes, saying which model answered.
        const back: Record<string, string> = { "x-tibum-route": `${provider.id}/${model}` };
        // Which model answered, in the engine's log: a free agent's work is only as good as the model it got.
        this.#log(`tibum-free (${kind}): ${provider.id}/${model}${tried.length ? `, after ${tried.join("; ")}` : ""}`);
        upstream.headers.forEach((value, name) => DROPPED_RESPONSE.has(name) || (back[name] = value));
        response.writeHead(upstream.status, back);
        if (!upstream.body) return void response.end();
        const stream = Readable.fromWeb(upstream.body as never);
        stream.on("error", () => response.destroy());
        stream.pipe(response);
        await new Promise<void>((resolve) => response.on("close", resolve));
        return;
      }
      // Every provider failed or rests: when one comes back soon (a busy model's 429), wait for it rather than fail.
      const now = this.#now();
      const soonest = Math.min(...this.usable().map(({ provider }) => this.#resting.get(provider.id) ?? 0).filter((until) => until > now));
      if (signal.aborted || !Number.isFinite(soonest) || waited + (soonest - now) > this.#ms.wait) break;
      tried.push(`waited ${Math.round((soonest - now) / 1000)} s`);
      await new Promise<void>((resolve) => {
        const done = () => (clearTimeout(timer), resolve());
        const timer = setTimeout(done, soonest - now);
        signal.addEventListener("abort", done, { once: true });
      });
      waited += soonest - now;
      attempts = 0;
    }
    if (signal.aborted) return;
    this.#log(`tibum-free (${kind}): no route; ${tried.join("; ")}`);
    // No free model that sees is up: one that reads answers without the pictures, told why, rather than none at all.
    if (kind === "vision" && !signal.aborted) return this.handle(withoutPictures(body), response, signal);
    response.writeHead(503, { "content-type": "application/json" });
    response.end(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: noRoute(tried) } }));
  }
}

/** The request with each picture in it replaced by a note that it couldn't be shown. */
function withoutPictures(body: Record<string, unknown>): Record<string, unknown> {
  const note = { type: "text", text: "(A picture was here, but no free model that sees pictures is available right now: go by the text, such as omg play's errors and its Look and Level lines, and look again later.)" };
  const messages = (body.messages as { content?: unknown }[]).map((message) =>
    Array.isArray(message.content) && message.content.some((part: { type?: unknown }) => part?.type === "image_url")
      ? { ...message, content: message.content.map((part: { type?: unknown }) => (part?.type === "image_url" ? note : part)) }
      : message,
  );
  return { ...body, messages };
}

/** Whether a Chat Completions request has a picture in any message. */
function seesPictures(body: Record<string, unknown>): boolean {
  const messages = Array.isArray(body.messages) ? (body.messages as { content?: unknown }[]) : [];
  return messages.some((message) => Array.isArray(message.content) && message.content.some((part: { type?: unknown }) => part?.type === "image_url"));
}

/**
 * Keeps Pi's `tibum-free` provider in step: the router's models at this engine's gateway while the person has a key
 * for one of the free providers, else none. True when it changed.
 */
export function syncFreePi(router: FreeRouter, home: string, engineUrl: string, gatewayPath: string, keyVariable: string): boolean {
  const before = JSON.stringify(piProvider(home, FREE_PROVIDER) ?? null);
  setPiProvider(
    home,
    FREE_PROVIDER,
    router.usable().length
      ? { name: "Tibum Engine", baseUrl: `${engineUrl}${gatewayPath}/v1`, api: "openai-completions", apiKey: `$${keyVariable}`, models: Object.keys(FREE_MODELS).map((id) => ({ id, input: ["text", "image"] })) }
      : undefined,
  );
  return JSON.stringify(piProvider(home, FREE_PROVIDER) ?? null) !== before;
}
