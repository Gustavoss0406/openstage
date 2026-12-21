// Model runtimes on this computer (Ollama, LM Studio, vLLM, llama.cpp's server): found by asking each one's own API on
// its usual local address, never by reading its files. A runtime that runs becomes a custom provider (no key) that Pi's
// chats use; the agents with models of their own keep theirs. Adding one is a row in RUNTIMES.
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { findProgram, isFound } from "../chat/driver.ts";
import { execProgram, openProgram } from "../core/process.ts";

/** What a local model can do, as its runtime says; a field the runtime doesn't report stays absent (unknown). */
export interface LocalModel {
  id: string;
  /** Bytes on disk, when the runtime says. */
  size?: number;
  /** "8B", "Q4_K_M": what the runtime calls its size and quantization. */
  parameters?: string;
  quantization?: string;
  vision?: boolean;
  /** Takes tool calls: an agent needs them to read and change a game's files. */
  tools?: boolean;
  /** The most tokens it can take, as the model was made (the runtime may run it with fewer). */
  contextWindow?: number;
  /** Only makes embeddings: no use for chats. */
  embedding?: boolean;
  /** Loaded in memory right now (LM Studio says). */
  loaded?: boolean;
}

export interface LocalRuntime {
  id: string;
  title: string;
  /** Its OpenAI-compatible address, with /v1: what a provider for it is given. */
  url: string;
  /** Its program or app is on this computer. */
  installed: boolean;
  /** It answered at `url`. */
  running: boolean;
  /** OpenStage can start it (its program is here and has a way to start without a model named). */
  startable: boolean;
  models: LocalModel[];
  /** The official page to get it. */
  site: string;
  /** Why it didn't answer, when it is installed but didn't. */
  problem?: string;
  /** Known limits of using it through OpenStage, as codes a page words (`settings.local.note.<code>`) with English here. */
  notes: { code: string; text: string }[];
}

interface RuntimeSpec {
  id: string;
  title: string;
  site: string;
  /** Its address without /v1, from the runtime's own setting when it has one. */
  base(env: NodeJS.ProcessEnv): string;
  program?: { name: string; setting: string; folders(): string[]; apps?(): string[] };
  /** How its program starts the service: `serve` stays running (detached), `exits` returns once it is up. */
  start?: { args: string[]; mode: "serve" | "exits" };
  /** Its models, or throws when what answers isn't this runtime or nothing answers. */
  probe(base: string, signal: AbortSignal): Promise<LocalModel[]>;
  notes: { code: string; text: string }[];
}

const home = () => os.homedir();
const localAppData = () => process.env.LOCALAPPDATA ?? path.join(home(), "AppData", "Local");

/** `0.0.0.0:11434` or `http://host:port/` as an address to call: a listen-everywhere host is called on loopback. */
export function runtimeBase(value: string | undefined, fallback: string): string {
  const raw = value?.trim() || fallback;
  const url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`);
  if (url.hostname === "0.0.0.0" || url.hostname === "[::]") url.hostname = "127.0.0.1";
  return `${url.protocol}//${url.host}`;
}

const TIMEOUT = 2500;
async function getJson(url: string, signal: AbortSignal, init?: RequestInit): Promise<any> {
  // Local addresses: the person's proxy setting (netFetch) is for the internet, never for these.
  const response = await fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** An OpenAI-compatible `/v1/models` that says it is `owner`'s (vLLM, llama.cpp): its ids and context lengths. */
async function openAiModels(base: string, owner: string, signal: AbortSignal): Promise<LocalModel[]> {
  const body = await getJson(`${base}/v1/models`, signal);
  const items: any[] = Array.isArray(body?.data) ? body.data : [];
  if (!items.length || !items.every((item) => item?.owned_by === owner)) throw new Error(`what answers there isn't ${owner}`);
  return items.flatMap((item): LocalModel[] => {
    if (typeof item.id !== "string") return [];
    const context = item.max_model_len ?? item.meta?.n_ctx_train;
    return [{ id: item.id, ...(typeof context === "number" ? { contextWindow: context } : {}) }];
  });
}

const RUNTIMES: RuntimeSpec[] = [
  {
    id: "ollama",
    title: "Ollama",
    site: "https://ollama.com/download",
    base: (env) => runtimeBase(env.OLLAMA_HOST, "127.0.0.1:11434"),
    program: {
      name: "ollama",
      setting: "OMG_OLLAMA",
      folders: () => [path.join(localAppData(), "Programs", "Ollama"), "/Applications/Ollama.app/Contents/Resources"],
      apps: () => ["/Applications/Ollama.app", path.join(localAppData(), "Programs", "Ollama")],
    },
    start: { args: ["serve"], mode: "serve" },
    async probe(base, signal) {
      const tags = await getJson(`${base}/api/tags`, signal);
      const listed: any[] = Array.isArray(tags?.models) ? tags.models : [];
      // `/api/show` says what each one can do; asked together, a few at most, so a long list stays quick.
      return Promise.all(
        listed.slice(0, 60).map(async (item): Promise<LocalModel> => {
          const id = String(item.name ?? item.model);
          const model: LocalModel = {
            id,
            ...(typeof item.size === "number" ? { size: item.size } : {}),
            ...(item.details?.parameter_size ? { parameters: String(item.details.parameter_size) } : {}),
            ...(item.details?.quantization_level ? { quantization: String(item.details.quantization_level) } : {}),
          };
          const shown = await getJson(`${base}/api/show`, signal, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: id }) }).catch(() => undefined);
          const can: unknown = shown?.capabilities;
          if (Array.isArray(can)) {
            model.vision = can.includes("vision");
            model.tools = can.includes("tools");
            if (can.includes("embedding") && !can.includes("completion")) model.embedding = true;
          }
          const info = shown?.model_info ?? {};
          const context = Object.entries(info).find(([key]) => key.endsWith(".context_length"))?.[1];
          if (typeof context === "number") model.contextWindow = context;
          return model;
        }),
      );
    },
    notes: [
      {
        code: "ollamaContext",
        text: "Ollama runs a model with its own context length setting (OLLAMA_CONTEXT_LENGTH), often shorter than the model takes; agent chats need a long one (32K or more).",
      },
    ],
  },
  {
    id: "lmstudio",
    title: "LM Studio",
    site: "https://lmstudio.ai/download",
    base: (env) => runtimeBase(env.OMG_LMSTUDIO_URL, "127.0.0.1:1234"),
    program: {
      name: "lms",
      setting: "OMG_LMS",
      folders: () => [path.join(home(), ".lmstudio", "bin"), path.join(home(), ".cache", "lm-studio", "bin")],
      apps: () => ["/Applications/LM Studio.app", path.join(localAppData(), "Programs", "LM Studio")],
    },
    start: { args: ["server", "start"], mode: "exits" },
    async probe(base, signal) {
      // Its REST API says each model's kind, state and context; older versions have only the OpenAI one.
      const rich = await getJson(`${base}/api/v0/models`, signal).catch(() => undefined);
      if (Array.isArray(rich?.data))
        return rich.data.flatMap((item: any): LocalModel[] =>
          typeof item?.id === "string"
            ? [
                {
                  id: item.id,
                  ...(item.type === "embeddings" ? { embedding: true } : {}),
                  vision: item.type === "vlm",
                  ...(Array.isArray(item.capabilities) ? { tools: item.capabilities.includes("tool_use") } : {}),
                  ...(typeof item.max_context_length === "number" ? { contextWindow: item.max_context_length } : {}),
                  ...(item.quantization ? { quantization: String(item.quantization) } : {}),
                  loaded: item.state === "loaded",
                },
              ]
            : [],
        );
      const body = await getJson(`${base}/v1/models`, signal);
      if (!Array.isArray(body?.data)) throw new Error("what answers there isn't LM Studio");
      return body.data.flatMap((item: any) => (typeof item?.id === "string" ? [{ id: item.id, ...(/embed/i.test(item.id) ? { embedding: true } : {}) }] : []));
    },
    notes: [{ code: "lmstudioLoad", text: "LM Studio loads a model when it is first asked, which can take a while; its server must be on (Developer › Start server, or OpenStage starts it)." }],
  },
  {
    id: "vllm",
    title: "vLLM",
    site: "https://docs.vllm.ai/en/latest/getting_started/installation/",
    base: (env) => runtimeBase(env.OMG_VLLM_URL, "127.0.0.1:8000"),
    program: { name: "vllm", setting: "OMG_VLLM", folders: () => [] },
    probe: (base, signal) => openAiModels(base, "vllm", signal),
    notes: [{ code: "vllmServe", text: "vLLM serves the model it was started with (vllm serve <model>, with --enable-auto-tool-choice for agents); OpenStage doesn't start it." }],
  },
  {
    id: "llamacpp",
    title: "llama.cpp",
    site: "https://github.com/ggml-org/llama.cpp",
    base: (env) => runtimeBase(env.OMG_LLAMACPP_URL, "127.0.0.1:8080"),
    program: { name: "llama-server", setting: "OMG_LLAMA_SERVER", folders: () => [] },
    probe: (base, signal) => openAiModels(base, "llamacpp", signal),
    notes: [{ code: "llamacppServe", text: "llama-server serves the model it was started with (llama-server -m <file> --jinja for tool calls); OpenStage doesn't start it." }],
  },
];

export const LOCAL_RUNTIME_IDS = RUNTIMES.map((runtime) => runtime.id);

function programOf(spec: RuntimeSpec, env: NodeJS.ProcessEnv): string | undefined {
  if (!spec.program) return undefined;
  const found = findProgram(spec.program.name, env[spec.program.setting], spec.program.folders(), env);
  return isFound(found) ? found : undefined;
}

async function describe(spec: RuntimeSpec, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<LocalRuntime> {
  const base = spec.base(env);
  const program = programOf(spec, env);
  const installed = Boolean(program) || Boolean(spec.program?.apps?.().some((app) => existsSync(app)));
  let models: LocalModel[] = [];
  let running = false;
  let problem: string | undefined;
  try {
    models = await spec.probe(base, signal);
    running = true;
  } catch (cause) {
    problem = cause instanceof Error ? (cause.name === "TimeoutError" ? "it didn't answer in time" : (cause.cause as Error | undefined)?.message ?? cause.message) : String(cause);
  }
  return {
    id: spec.id,
    title: spec.title,
    url: `${base}/v1`,
    // Something answering means it is here, wherever its program is.
    installed: installed || running,
    running,
    startable: Boolean(program && spec.start),
    models,
    site: spec.site,
    ...(installed && !running && problem ? { problem } : {}),
    notes: spec.notes,
  };
}

/** Every runtime this computer could have, asked at once. */
export function localRuntimes(signal: AbortSignal, env: NodeJS.ProcessEnv = process.env): Promise<LocalRuntime[]> {
  return Promise.all(RUNTIMES.map((spec) => describe(spec, env, signal)));
}

export async function localRuntime(id: string, signal: AbortSignal, env: NodeJS.ProcessEnv = process.env): Promise<LocalRuntime | undefined> {
  const spec = RUNTIMES.find((each) => each.id === id);
  return spec ? describe(spec, env, signal) : undefined;
}

/** Starts a runtime's service with its own program and waits up to `wait` ms for it to answer. */
export async function startRuntime(id: string, signal: AbortSignal, wait = 20_000, env: NodeJS.ProcessEnv = process.env): Promise<LocalRuntime> {
  const spec = RUNTIMES.find((each) => each.id === id);
  if (!spec) throw new Error(`No local runtime ${id}`);
  const program = programOf(spec, env);
  if (!program || !spec.start) throw new Error(`${spec.title} ${program ? "starts only with the model to serve" : "isn't on this computer"}: see ${spec.site}`);
  if (spec.start.mode === "serve") await openProgram(program, spec.start.args);
  else {
    const ran = await execProgram(program, spec.start.args, { timeout: wait, signal });
    if (ran.code !== 0) throw new Error(`${spec.title} didn't start: ${(ran.stderr || ran.stdout).trim().split("\n").at(-1) ?? `it exited with ${ran.code}`}`);
  }
  const until = Date.now() + wait;
  for (;;) {
    const now = await describe(spec, env, signal);
    if (now.running || Date.now() > until) return now;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** Whether a local model can be a coding agent's: why not, as a code and English, or undefined when it can (or isn't known not to). */
export function unfitForAgents(model: LocalModel): { code: "embedding" | "noTools"; text: string } | undefined {
  if (model.embedding) return { code: "embedding", text: "only makes embeddings" };
  if (model.tools === false) return { code: "noTools", text: "doesn't take tool calls, so it can't change a game's files" };
  return undefined;
}
