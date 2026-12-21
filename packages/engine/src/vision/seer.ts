// Who looks for OpenStage's visual inspection. OpenStage's own vision model (`own.ts`), installed and run by OpenStage
// whatever agent builds the game, unless the person chose a model of another runtime on this computer; while it
// installs, or on a computer too small for it, a vision model the person runs (Ollama, LM Studio...), else the chat's
// agent when its model is known to read pictures. A model counts as seeing only when that is confirmed: OpenStage's own
// after it named what is in two test pictures, a runtime's when it lists "vision" for it, an agent's when its driver
// knows its model reads pictures. A name is never taken for a capability.
import { readFile } from "node:fs/promises";
import { encodePng, readPicture, shrink } from "../image/cutout.ts";
import { type LocalModel, type LocalRuntime, localRuntimes } from "../providers/local.ts";

export type Seer = { kind: "local"; title: string; runtime: string; model: string; url: string; key?: string } | { kind: "agent"; title: string; agent: string; model?: string };

export interface SeerChoice {
  seer?: Seer;
  /** Why it is this one, or why there is none. */
  why: string;
  /** What would give OpenStage eyes here, when nothing does. */
  suggest?: string;
}

/** OpenStage's own model as the choice sees it: running when installed, else why it isn't there yet. */
export interface OwnEyes {
  ready(signal: AbortSignal): Promise<{ url: string; key: string; title: string; model: string } | undefined>;
  /** Why it doesn't look yet ("still installing: 40%"), and what to do. */
  missing(signal: AbortSignal): Promise<{ why: string; suggest: string }>;
}

/** The local vision models this computer runs now, confirmed by their runtime, as `<runtime>/<model>`. */
export function localSeers(runtimes: LocalRuntime[]): { id: string; runtime: LocalRuntime; model: LocalModel }[] {
  return runtimes.filter((runtime) => runtime.running).flatMap((runtime) => runtime.models.filter((model) => model.vision === true).map((model) => ({ id: `${runtime.id}/${model.id}`, runtime, model })));
}

/** Picks who looks: the chosen model, OpenStage's own, a local runtime's, the chat's agent. */
export async function chooseSeer(options: {
  /** `vision.model`: `<runtime>/<model>` of another runtime, or one of OpenStage's own. */
  model?: string;
  own?: OwnEyes;
  agent?: { name: string; title: string; model?: string; sees?: boolean };
  signal: AbortSignal;
  runtimes?: LocalRuntime[];
}): Promise<SeerChoice> {
  const runtimes = options.runtimes ?? (await localRuntimes(options.signal).catch(() => []));
  const local = localSeers(runtimes);
  const asSeer = (chosen: (typeof local)[number]): Seer => ({ kind: "local", title: `${chosen.model.id} in ${chosen.runtime.title}`, runtime: chosen.runtime.id, model: chosen.model.id, url: chosen.runtime.url });
  const named = options.model?.includes("/") ? local.find((each) => each.id === options.model) : undefined;
  if (named) return { seer: asSeer(named), why: "The vision model chosen in vision.model runs on this computer." };
  const own = await options.own?.ready(options.signal).catch(() => undefined);
  if (own) return { seer: { kind: "local", title: own.title, runtime: "openstage", model: own.model, url: `${own.url}/v1`, key: own.key }, why: "OpenStage's own vision model looks, whatever agent builds the game." };
  const missing = (await options.own?.missing(options.signal).catch(() => undefined)) ?? { why: "OpenStage's own vision model isn't installed.", suggest: "omg vision setup installs it." };
  if (local.length) {
    // Until OpenStage's own is ready: the largest the person runs; more parameters see more.
    const chosen = [...local].sort((a, b) => (b.model.size ?? 0) - (a.model.size ?? 0))[0]!;
    return { seer: asSeer(chosen), why: `${missing.why} Meanwhile a vision model on this computer looks.` };
  }
  const agent = options.agent;
  if (agent?.sees === true) return { seer: { kind: "agent", title: agent.title, agent: agent.name, ...(agent.model ? { model: agent.model } : {}) }, why: `${missing.why} Meanwhile ${agent.title}'s model, which reads pictures, looks.` };
  return { why: missing.why, suggest: missing.suggest };
}

const LOCAL_TIMEOUT_MS = 180_000;
/** The context OpenStage's own vision model runs with: the instructions, the request, the pictures and the answer share it. */
export const LOCAL_CONTEXT_TOKENS = 8192;
/** Kept for the answer. */
const ANSWER_TOKENS = 2048;
/** A vision model turns each square of this many pixels into about one token (Qwen-VL's 14 × 2; Qwen3-VL's 16 × 2 gives fewer). */
const PIXELS_PER_TOKEN_SIDE = 28;
/** Below this a picture says too little to send. */
const MIN_IMAGE_TOKENS = 64;

/** About how many tokens a picture of this size costs a vision model. */
export const imageTokens = (width: number, height: number) => Math.ceil(width / PIXELS_PER_TOKEN_SIDE) * Math.ceil(height / PIXELS_PER_TOKEN_SIDE) + 2;

/** The frames as the request carries them, each scaled down, keeping its shape, to cost at most `each` tokens. */
export async function localImages(frames: string[], each: number): Promise<{ images: { type: "image_url"; image_url: { url: string } }[]; tokens: number }> {
  let tokens = 0;
  const images = await Promise.all(
    frames.map(async (file) => {
      // A picture OpenStage can't read (not PNG or JPEG) goes as it is: the model may read it.
      const picture = await readPicture(file).catch(() => undefined);
      let bytes: Buffer;
      if (!picture || imageTokens(picture.width, picture.height) <= each) {
        bytes = await readFile(file);
        tokens += picture ? imageTokens(picture.width, picture.height) : each;
      } else {
        let side = Math.floor(Math.max(picture.width, picture.height) * Math.sqrt(each / imageTokens(picture.width, picture.height)));
        let fitted = shrink(picture, side);
        while (side > PIXELS_PER_TOKEN_SIDE && imageTokens(fitted.width, fitted.height) > each) fitted = shrink(picture, (side -= PIXELS_PER_TOKEN_SIDE));
        bytes = encodePng(fitted);
        tokens += imageTokens(fitted.width, fitted.height);
      }
      return { type: "image_url" as const, image_url: { url: `data:image/png;base64,${bytes.toString("base64")}` } };
    }),
  );
  return { images, tokens };
}

/** Asks a local vision model through its runtime's OpenAI-compatible API: the instructions, the request, the frames. */
export async function askLocal(seer: Extract<Seer, { kind: "local" }>, brief: string, text: string, frames: string[], signal: AbortSignal): Promise<string> {
  // Sent whole, a few large screenshots outgrew the model's context and nobody looked: the pictures share what the
  // text and the answer leave, and when the runtime still says the request is too long (text counts differ between
  // models), they shrink by what it counted over and go again.
  let each = frames.length ? Math.max(MIN_IMAGE_TOKENS, Math.floor((LOCAL_CONTEXT_TOKENS - ANSWER_TOKENS - Math.ceil((brief.length + text.length) / 3)) / frames.length)) : 0;
  for (let attempt = 0; ; attempt++) {
    const { images, tokens } = await localImages(frames, each);
    const response = await sendLocal(seer, brief, text, images, signal);
    if (response.ok) {
      const body = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new Error(`${seer.title} gave no answer.`);
      return content;
    }
    const said = await response.text().catch(() => "");
    const over = tooLong(said);
    if (over && frames.length && attempt < 2) {
      const room = tokens - (over.prompt + ANSWER_TOKENS - over.context) - 64;
      const next = Math.floor(room / frames.length);
      if (next >= MIN_IMAGE_TOKENS && next < each) {
        each = next;
        continue;
      }
    }
    if (over) throw new Error(`${seer.title} can't take this request: it counts ${over.prompt} tokens and holds ${over.context}, with ${frames.length} pictures as small as they can be.`);
    throw new Error(`${seer.title} answered ${response.status}: ${said.slice(0, 200)}`);
  }
}

/** The tokens a runtime counted in a request it refused as longer than its context (llama.cpp says so), if that is why. */
function tooLong(said: string): { prompt: number; context: number } | undefined {
  try {
    const error = (JSON.parse(said) as { error?: { type?: string; n_prompt_tokens?: number; n_ctx?: number } }).error;
    if (error?.type === "exceed_context_size_error" && error.n_prompt_tokens && error.n_ctx) return { prompt: error.n_prompt_tokens, context: error.n_ctx };
  } catch {
    // not JSON
  }
  return undefined;
}

function sendLocal(seer: Extract<Seer, { kind: "local" }>, brief: string, text: string, images: unknown[], signal: AbortSignal): Promise<Response> {
  return fetch(`${seer.url.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(seer.key ? { authorization: `Bearer ${seer.key}` } : {}) },
    body: JSON.stringify({
      model: seer.model,
      temperature: 0,
      stream: false,
      max_tokens: ANSWER_TOKENS,
      messages: [
        { role: "system", content: brief },
        { role: "user", content: [{ type: "text", text }, ...images] },
      ],
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(LOCAL_TIMEOUT_MS)]),
  });
}
