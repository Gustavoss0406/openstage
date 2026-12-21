// OpenStage's own eyes: a vision model OpenStage installs, runs and checks by itself, so every game it makes is looked
// at whatever agent builds it, whatever model that agent runs, and whatever the person has installed. It is llama.cpp's
// `llama-server` (an official release build for this computer) with a vision model sized for it, both downloaded from
// pinned releases and checked by SHA-256, kept in `<home>/vision/`, run on loopback with a key of its own, started
// when something needs to look and stopped when idle. It counts as ready only after it has looked at two pictures
// OpenStage draws and named what is in them; on a computer whose GPU path fails that check, it runs on the CPU.
// Settings choose how much it can do (`vision.performance`) and which model (`vision.model`), never whether it looks.
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { type ChildProcess } from "node:child_process";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import type { Config } from "../core/config.ts";
import { EngineError } from "../core/errors.ts";
import { netFetch } from "../core/network.ts";
import { extractTarGz, killProcessTree, spawnProgram } from "../core/process.ts";
import { readStored, writeStored } from "../core/stored.ts";
import { encodePng } from "../image/cutout.ts";
import { LOCAL_CONTEXT_TOKENS, type OwnEyes } from "./seer.ts";

export interface Download {
  url: string;
  sha256: string;
  bytes: number;
}

/** A llama.cpp release build for one platform; `gpu` is how it uses a graphics card, if it can. */
export interface RuntimeBuild {
  id: string;
  build: string;
  gpu: "metal" | "vulkan" | "none";
  archive: Download & { zip?: boolean };
}

/** A vision model OpenStage can install: the weights, the image encoder, and what a computer needs to run it well. */
export interface VisionTier {
  id: string;
  title: string;
  /** The computer's memory, in GB, from which it is chosen. */
  memoryGB: number;
  /** Too slow without a GPU: a computer that runs on the CPU gets a smaller one. */
  needsGpu: boolean;
  license: string;
  model: Download;
  mmproj: Download;
}

export interface VisionCatalog {
  /** Raised when a build or model changes: installs older than it are updated. */
  version: number;
  /** By `<platform>-<arch>`, the build to try first first. */
  runtimes: Record<string, RuntimeBuild[]>;
  /** Largest first. */
  tiers: VisionTier[];
}

const LLAMA = "https://github.com/ggml-org/llama.cpp/releases/download/b13413";
const llama = (id: string, gpu: RuntimeBuild["gpu"], name: string, bytes: number, sha256: string): RuntimeBuild => ({ id, build: "b13413", gpu, archive: { url: `${LLAMA}/${name}`, bytes, sha256, ...(name.endsWith(".zip") ? { zip: true } : {}) } });
const hf = (repo: string, revision: string, file: string, bytes: number, sha256: string): Download => ({ url: `https://huggingface.co/${repo}/resolve/${revision}/${file}`, bytes, sha256 });
const QWEN2 = ["Qwen/Qwen3-VL-2B-Instruct-GGUF", "52d6c8ffea26cc873ac5ad116f8631268d7eb503"] as const;
const QWEN4 = ["Qwen/Qwen3-VL-4B-Instruct-GGUF", "1cd86afb9a95c410a6038ab3b40d8b578c892266"] as const;
const QWEN8 = ["Qwen/Qwen3-VL-8B-Instruct-GGUF", "f982a07559d4a2f6c8744d840bf6fccab30eea96"] as const;

/**
 * What OpenStage installs. The tiers are a first choice from measurements on one computer (docs/decisions.md):
 * `omg vision benchmark` measures more, and the thresholds move with what it finds.
 */
export const VISION_CATALOG: VisionCatalog = {
  version: 1,
  runtimes: {
    "darwin-arm64": [llama("macos-arm64", "metal", "llama-b13413-bin-macos-arm64.tar.gz", 17717685, "90c8f9424e4936a8277a5a9523ea711b665ded054f88229995ca2dc28145cd73")],
    "linux-x64": [
      llama("ubuntu-vulkan-x64", "vulkan", "llama-b13413-bin-ubuntu-vulkan-x64.tar.gz", 29187217, "122e45419e8c7bd04f3bb5491df1ef05fb400bcc5a644277f069437d3304641e"),
      llama("ubuntu-x64", "none", "llama-b13413-bin-ubuntu-x64.tar.gz", 24616845, "2e0a573c6cd740e6a10cdd3b6accde95363b73ea7470706fc0134a09785f719f"),
    ],
    "linux-arm64": [
      llama("ubuntu-vulkan-arm64", "vulkan", "llama-b13413-bin-ubuntu-vulkan-arm64.tar.gz", 24564940, "8254570f2d984f6af79acbca3c636ec40454bb14e5f9ceb266249e4a1aa9c269"),
      llama("ubuntu-arm64", "none", "llama-b13413-bin-ubuntu-arm64.tar.gz", 20017552, "2fe690eb887c4969c55c5706949dd9fbc6fff284404d7a87f30bd8cc5f4a9275"),
    ],
    "win32-x64": [
      llama("win-vulkan-x64", "vulkan", "llama-b13413-bin-win-vulkan-x64.zip", 30859151, "0589eba026e63050fb002850e841696dae23fc83a18f3f1f5596470d373217fd"),
      llama("win-cpu-x64", "none", "llama-b13413-bin-win-cpu-x64.zip", 27547084, "45d96dc05c6401bf543b2434da79616cd6bd4bfc51f573853abae9520df5641c"),
    ],
    "win32-arm64": [
      llama("win-vulkan-arm64", "vulkan", "llama-b13413-bin-win-vulkan-arm64.zip", 19051335, "67f68bf22b19d3a35b137b0021933f1734b268a1dfc063ba816386a2390a858f"),
      llama("win-cpu-arm64", "none", "llama-b13413-bin-win-cpu-arm64.zip", 15383801, "8d0b1e8c5997104b69850640116d3330d1545ed5a919693998d3142a1636ceea"),
    ],
  },
  tiers: [
    {
      id: "qwen3-vl-8b",
      title: "Qwen3-VL 8B",
      memoryGB: 24,
      needsGpu: true,
      license: "Apache-2.0",
      model: hf(...QWEN8, "Qwen3VL-8B-Instruct-Q4_K_M.gguf", 5027784800, "67d1659bfe71b89d50b45a4ad1a9e5b997e5bb16ce5da66a6a6167abd569e9e2"),
      mmproj: hf(...QWEN8, "mmproj-Qwen3VL-8B-Instruct-Q8_0.gguf", 752289728, "c6ba85508d82f42590e6eb77d5340369ab6fecf107a7561d809523d8aa5f3bfd"),
    },
    {
      id: "qwen3-vl-4b",
      title: "Qwen3-VL 4B",
      memoryGB: 12,
      needsGpu: true,
      license: "Apache-2.0",
      model: hf(...QWEN4, "Qwen3VL-4B-Instruct-Q4_K_M.gguf", 2497281664, "66358cb18bb6b3b1b6675aa412c7a88ef01d228f481184d13668e5201c730a0a"),
      mmproj: hf(...QWEN4, "mmproj-Qwen3VL-4B-Instruct-Q8_0.gguf", 453974304, "30ba2c7dd3127a4561b6cba9d13d0f711c91bdb38742e2f56d73c8cb596bd06d"),
    },
    {
      id: "qwen3-vl-2b",
      title: "Qwen3-VL 2B",
      memoryGB: 6,
      needsGpu: false,
      license: "Apache-2.0",
      model: hf(...QWEN2, "Qwen3VL-2B-Instruct-Q4_K_M.gguf", 1107409952, "089d75c52f4b7ffc56ba998ffc50aae89fcafc755f9e7208aacca281dca6c2ae"),
      mmproj: hf(...QWEN2, "mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf", 445053216, "f9a68fabba69c3b81e153367b2c7521030b0fa8bb0de400c9599c8e6725f9c82"),
    },
  ],
};

export type Performance = "light" | "balanced" | "quality";
export const PERFORMANCES: Performance[] = ["light", "balanced", "quality"];

export interface Hardware {
  platform: string;
  arch: string;
  memoryGB: number;
  cpus: number;
  /** How a build here can use a GPU; whether it really can is known once one has run (`OwnState.accel`). */
  gpu: RuntimeBuild["gpu"];
}

export function hardware(catalog: VisionCatalog = VISION_CATALOG): Hardware {
  const builds = catalog.runtimes[`${process.platform}-${process.arch}`] ?? [];
  return { platform: process.platform, arch: process.arch, memoryGB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10, cpus: os.cpus().length, gpu: builds[0]?.gpu ?? "none" };
}

/** Which model this computer gets: by its memory, whether it ran on a GPU, and the performance chosen. */
export function chooseTier(catalog: VisionCatalog, machine: Hardware, options: { performance?: Performance; tier?: string; cpuOnly?: boolean } = {}): { tier?: VisionTier; why: string } {
  const gpu = machine.gpu !== "none" && !options.cpuOnly;
  const fits = (tier: VisionTier, slack = 1) => machine.memoryGB >= tier.memoryGB * slack && (gpu || !tier.needsGpu);
  if (!catalog.runtimes[`${machine.platform}-${machine.arch}`]?.length) return { why: `llama.cpp has no build for ${machine.platform} on ${machine.arch}.` };
  if (options.tier) {
    const chosen = catalog.tiers.find((tier) => tier.id === options.tier);
    if (!chosen) return { why: `There is no vision model ${options.tier}; there are ${catalog.tiers.map((tier) => tier.id).join(", ")}.` };
    return fits(chosen, 0.75) ? { tier: chosen, why: `${chosen.title}, as chosen.` } : { why: `${chosen.title} needs ${chosen.memoryGB} GB of memory${chosen.needsGpu ? " and a GPU" : ""}; this computer has ${machine.memoryGB} GB${gpu ? "" : " and runs it on the CPU"}.` };
  }
  const balanced = catalog.tiers.findIndex((tier) => fits(tier));
  if (balanced < 0) {
    const smallest = catalog.tiers.at(-1)!;
    return { why: `${smallest.title}, the smallest vision model OpenStage installs, needs ${smallest.memoryGB} GB of memory; this computer has ${machine.memoryGB} GB.` };
  }
  const index =
    options.performance === "light"
      ? Math.min(balanced + 1, catalog.tiers.length - 1)
      : options.performance === "quality"
        ? Math.max(0, catalog.tiers.findIndex((tier) => fits(tier, 0.75)))
        : balanced;
  const tier = catalog.tiers[index]!;
  return { tier, why: `${tier.title}, for ${machine.memoryGB} GB of memory${gpu ? "" : " on the CPU"}${options.performance && options.performance !== "balanced" ? ` (${options.performance})` : ""}.` };
}

export type OwnStatus = "missing" | "installing" | "ready" | "failed" | "unsupported" | "off";

/** What is installed, as `<home>/vision/state.json` keeps it. */
export interface OwnState {
  catalog: number;
  runtime: { id: string; build: string; server: string };
  tier: string;
  files: { model: string; mmproj: string };
  /** Whether it ran on a GPU when checked. */
  accel: "gpu" | "cpu";
  checkedAt: string;
  /** Seconds the check's two pictures took, for the person and for benchmarks. */
  seconds: number;
}

export interface OwnProgress {
  step: string;
  done?: number;
  total?: number;
}

/** The two pictures every install is checked with, and what a model that sees names in each. */
export function probes(): { png: Buffer; colour: string; shape: string }[] {
  const draw = (inside: (x: number, y: number) => boolean, colour: [number, number, number]) => {
    const size = 256;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const at = (y * size + x) * 4;
        const [r, g, b] = inside(x, y) ? colour : [255, 255, 255];
        data[at] = r;
        data[at + 1] = g;
        data[at + 2] = b;
        data[at + 3] = 255;
      }
    return encodePng({ width: size, height: size, data });
  };
  return [
    { png: draw((x, y) => (x - 128) ** 2 + (y - 128) ** 2 < 70 ** 2, [220, 30, 30]), colour: "red", shape: "circle" },
    { png: draw((x, y) => x > 68 && x < 188 && y > 68 && y < 188, [30, 60, 220]), colour: "blue", shape: "square" },
  ];
}
const PROBE_QUESTION = "Look at the picture. Name the colour of the shape and whether it is a circle or a square, in two words, like: green triangle";

const IDLE_MS = 10 * 60_000;
const START_MS = 240_000;
const FREE_MARGIN = 512 * 1024 * 1024;

/** The setting `vision.model` names one of OpenStage's own models (a tier id), not a model of another runtime. */
export const isTierId = (value: string | undefined): value is string => !!value && !value.includes("/");

export class OwnVision implements OwnEyes {
  readonly #folder: string;
  readonly #config: Config;
  readonly #fetch: typeof fetch;
  readonly #log: (message: string) => void;
  readonly #source: string | undefined;
  #catalog: VisionCatalog | undefined;
  #installing: Promise<OwnState> | undefined;
  #progress: OwnProgress | undefined;
  #failure: string | undefined;
  #server: { child: ChildProcess; url: string; key: string; tier: string; exited: boolean; stderr: string } | undefined;
  #starting: Promise<{ url: string; key: string }> | undefined;
  #idle: NodeJS.Timeout | undefined;
  #stopped = false;

  constructor(home: string, config: Config, options: { fetch?: typeof fetch; log: (message: string) => void; source?: string }) {
    this.#folder = path.join(home, "vision");
    this.#config = config;
    this.#fetch = options.fetch ?? netFetch;
    this.#log = options.log;
    this.#source = options.source ?? process.env.OMG_VISION_SOURCE;
  }

  /** Whether this environment turned OpenStage's own vision off (`OMG_VISION_SOURCE=off`: tests, and nothing else). */
  get off(): boolean {
    return this.#source === "off";
  }

  async catalog(signal?: AbortSignal): Promise<VisionCatalog> {
    if (this.#catalog) return this.#catalog;
    if (!this.#source || this.off) return (this.#catalog = VISION_CATALOG);
    // A mirror's catalog, in the same form: for networks that can't reach GitHub or Hugging Face, and for tests.
    const response = await this.#fetch(this.#source, signal ? { signal } : {});
    if (!response.ok) throw new EngineError("unavailable", `The vision catalog at ${this.#source} answered ${response.status}.`, { retryable: true });
    return (this.#catalog = (await response.json()) as VisionCatalog);
  }

  state(): OwnState | undefined {
    const stored = readStored<OwnState | undefined>(path.join(this.#folder, "state.json"), undefined, ({ version, ...value }) => (version === 1 ? (value as unknown as OwnState) : undefined));
    const state = stored.value;
    return state && existsSync(state.runtime.server) && existsSync(state.files.model) && existsSync(state.files.mmproj) ? state : undefined;
  }

  #preferences(): { performance: Performance; tier?: string } {
    const performance = this.#config.get("vision.performance").value as Performance | undefined;
    const model = this.#config.get("vision.model").value;
    return { performance: performance ?? "balanced", ...(isTierId(model) ? { tier: model } : {}) };
  }

  /** What is installed, what is being done, and what this computer should have. */
  async status(signal?: AbortSignal): Promise<{ status: OwnStatus; state?: OwnState; progress?: OwnProgress; error?: string; hardware: Hardware; plan: { tier?: VisionTier; why: string }; outdated: boolean }> {
    const catalog = await this.catalog(signal).catch(() => VISION_CATALOG);
    const machine = hardware(catalog);
    const state = this.state();
    const plan = chooseTier(catalog, machine, { ...this.#preferences(), ...(state?.accel === "cpu" ? { cpuOnly: true } : {}) });
    const outdated = !!state && (state.catalog !== catalog.version || (!!plan.tier && plan.tier.id !== state.tier));
    const status: OwnStatus = this.off ? "off" : this.#installing ? "installing" : state ? "ready" : !plan.tier ? "unsupported" : this.#failure ? "failed" : "missing";
    return { status, ...(state ? { state } : {}), ...(this.#progress && this.#installing ? { progress: this.#progress } : {}), ...(this.#failure && !state ? { error: this.#failure } : {}), hardware: machine, plan, outdated };
  }

  /** Installs, repairs or updates by itself in the background: on the first start, and when the catalog changed. */
  autoInstall(): void {
    if (this.off || this.#installing) return;
    void this.status()
      .then(({ status, outdated }) => {
        if (status === "missing" || status === "failed" || outdated) return this.install({}, AbortSignal.timeout(6 * 3600_000), () => {});
      })
      .catch((cause: unknown) => this.#log(`vision: ${cause instanceof Error ? cause.message : String(cause)}`));
  }

  /** Installs the model this computer should have (or `tier`), checked by eye before it counts; joins one under way. */
  install(options: { tier?: string }, signal: AbortSignal, progress: (progress: OwnProgress) => void): Promise<OwnState> {
    if (this.off) return Promise.reject(new EngineError("unavailable", "OpenStage's own vision is turned off here (OMG_VISION_SOURCE=off)."));
    const report = (next: OwnProgress) => {
      this.#progress = next;
      progress(next);
    };
    if (this.#installing) {
      const timer = setInterval(() => this.#progress && progress(this.#progress), 1000);
      return this.#installing.finally(() => clearInterval(timer));
    }
    this.#failure = undefined;
    this.#installing = this.#install(options, signal, report)
      .catch((cause: unknown) => {
        this.#failure = cause instanceof Error ? cause.message : String(cause);
        this.#log(`vision: install failed: ${this.#failure}`);
        throw cause;
      })
      .finally(() => {
        this.#installing = undefined;
        this.#progress = undefined;
      });
    return this.#installing;
  }

  async #install(options: { tier?: string }, signal: AbortSignal, report: (progress: OwnProgress) => void): Promise<OwnState> {
    const catalog = await this.catalog(signal);
    const machine = hardware(catalog);
    const builds = catalog.runtimes[`${machine.platform}-${machine.arch}`] ?? [];
    const before = this.state();
    let cpuOnly = before?.accel === "cpu";
    const preferences = { ...this.#preferences(), ...(options.tier ? { tier: options.tier } : {}) };
    for (const build of builds) {
      if (build.gpu === "none" && builds.length > 1) cpuOnly = true;
      const plan = chooseTier(catalog, machine, { ...preferences, cpuOnly });
      if (!plan.tier) throw new EngineError("unavailable", plan.why);
      const tier = plan.tier;
      await this.#roomFor([build.archive, tier.model, tier.mmproj]);
      const server = await this.#runtime(build, signal, report);
      const files = { model: await this.#get(tier.model, path.join(this.#folder, "models", tier.id), `${tier.title}`, signal, report), mmproj: await this.#get(tier.mmproj, path.join(this.#folder, "models", tier.id), `${tier.title}'s image encoder`, signal, report) };
      // On the GPU when the build has one, else (or when that fails the check) on the CPU.
      for (const accel of build.gpu === "none" || cpuOnly ? (["cpu"] as const) : (["gpu", "cpu"] as const)) {
        report({ step: `Checking that ${tier.title} sees${accel === "cpu" ? " (on the CPU)" : ""}` });
        const checked = await this.#check(server, files, accel, signal).catch((cause: unknown) => {
          this.#log(`vision: ${tier.title} on ${build.id} (${accel}) failed its check: ${cause instanceof Error ? cause.message : String(cause)}`);
          return undefined;
        });
        if (!checked) continue;
        // A model that needs a GPU, on a computer that only ran it on the CPU: the right one for the CPU instead.
        if (accel === "cpu" && tier.needsGpu && !options.tier) {
          cpuOnly = true;
          const smaller = chooseTier(catalog, machine, { ...preferences, cpuOnly: true });
          if (smaller.tier && smaller.tier.id !== tier.id) return this.#install({ tier: smaller.tier.id }, signal, report);
        }
        const state: OwnState = { catalog: catalog.version, runtime: { id: build.id, build: build.build, server }, tier: tier.id, files, accel, checkedAt: new Date().toISOString(), seconds: checked.seconds };
        await this.#stopServer();
        writeStored(path.join(this.#folder, "state.json"), { version: 1, ...state });
        await this.#tidy(state);
        this.#log(`vision: ${tier.title} ready on ${build.id} (${accel}), checked in ${checked.seconds} s`);
        return state;
      }
      if (build.gpu === "none") break;
    }
    throw new EngineError("failed", "The vision model didn't name what was in OpenStage's test pictures on this computer, on the GPU or the CPU. omg vision setup tries again.", { retryable: true });
  }

  async #roomFor(downloads: Download[]): Promise<void> {
    await mkdir(this.#folder, { recursive: true });
    const needed = (await Promise.all(downloads.map(async (each) => (existsSync(this.#target(each)) ? 0 : each.bytes)))).reduce((sum, bytes) => sum + bytes, 0);
    const free = await statfs(this.#folder).then((info) => info.bavail * info.bsize, () => Number.POSITIVE_INFINITY);
    if (needed + FREE_MARGIN > free) throw new EngineError("unavailable", `The vision model needs ${gigabytes(needed)} free on this disk, and ${gigabytes(free)} is free. Free some space; OpenStage tries again on its next start, or run omg vision setup.`);
  }

  #target(download: Download, folder?: string): string {
    return path.join(folder ?? path.join(this.#folder, "downloads"), path.basename(new URL(download.url).pathname));
  }

  /** A download checked by size and SHA-256, resumed from where a stopped one ended; kept once checked. */
  async #get(download: Download, folder: string, label: string, signal: AbortSignal, report: (progress: OwnProgress) => void): Promise<string> {
    const file = this.#target(download, folder);
    if (existsSync(file) && (await stat(file)).size === download.bytes && (await readFile(`${file}.sha256`, "utf8").catch(() => "")).trim() === download.sha256) return file;
    await mkdir(folder, { recursive: true });
    const part = `${file}.part`;
    let have = await stat(part).then((info) => info.size, () => 0);
    if (have > download.bytes) {
      await rm(part, { force: true });
      have = 0;
    }
    let hash = createHash("sha256");
    if (have) for await (const chunk of createReadStream(part)) hash.update(chunk as Buffer);
    if (have < download.bytes) {
      const response = await this.#fetch(download.url, { headers: have ? { range: `bytes=${have}-` } : {}, signal, redirect: "follow" }).catch((cause: unknown) => {
        throw new EngineError("unavailable", `Couldn't download ${label} (${cause instanceof Error ? cause.message : String(cause)}). OpenStage tries again on its next start; omg vision setup tries now.`, { retryable: true });
      });
      if (!response.ok || !response.body) throw new EngineError("unavailable", `Downloading ${label} got ${response.status}. OpenStage tries again on its next start.`, { retryable: true });
      // A server that won't resume sends it all again.
      if (have && response.status !== 206) {
        have = 0;
        hash = createHash("sha256");
      }
      let done = have;
      let shown = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, next) {
          hash.update(chunk);
          done += chunk.length;
          if (done - shown > 4 * 1024 * 1024 || done === download.bytes) {
            shown = done;
            report({ step: `Downloading ${label}`, done, total: download.bytes });
          }
          next(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), counter, createWriteStream(part, { flags: have ? "a" : "w" }), { signal });
    }
    const size = (await stat(part)).size;
    const digest = hash.digest("hex");
    if (size !== download.bytes || digest !== download.sha256) {
      await rm(part, { force: true });
      throw new EngineError("failed", `${label} came down damaged (its size or SHA-256 doesn't match the release's). OpenStage downloads it again on its next start.`, { retryable: true });
    }
    await rename(part, file);
    await writeFile(`${file}.sha256`, `${download.sha256}\n`);
    return file;
  }

  /** The build's llama-server, unpacked once into a folder of its own. */
  async #runtime(build: RuntimeBuild, signal: AbortSignal, report: (progress: OwnProgress) => void): Promise<string> {
    const folder = path.join(this.#folder, "runtime", `${build.build}-${build.id}`);
    const found = await findServer(folder);
    if (found) return found;
    const archive = await this.#get(build.archive, path.join(this.#folder, "downloads"), "the vision runtime (llama.cpp)", signal, report);
    report({ step: "Unpacking the vision runtime" });
    const staging = `${folder}.unpacking`;
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    await extractTarGz(archive, staging, { label: "llama.cpp's release", maxEntries: 2_000, maxBytes: 2 * 1024 ** 3, zip: !!build.archive.zip, siblingLinks: true });
    await rm(folder, { recursive: true, force: true });
    await rename(staging, folder);
    await rm(archive, { force: true });
    await rm(`${archive}.sha256`, { force: true });
    const server = await findServer(folder);
    if (!server) throw new EngineError("failed", "llama.cpp's release has no llama-server.");
    return server;
  }

  /** Runs the model and has it name what is in the two test pictures; the seconds it took, or throws. */
  async #check(server: string, files: OwnState["files"], accel: "gpu" | "cpu", signal: AbortSignal): Promise<{ seconds: number }> {
    await this.#stopServer();
    try {
      const running = await this.#startServer(server, files, accel, "check", signal);
      const started = Date.now();
      for (const probe of probes()) {
        const answer = (await askOwn(running, [{ type: "image_url", image_url: { url: `data:image/png;base64,${probe.png.toString("base64")}` } }, { type: "text", text: PROBE_QUESTION }], 20, signal)).toLowerCase();
        if (!answer.includes(probe.colour) || !answer.includes(probe.shape)) throw new Error(`it said "${answer.trim().slice(0, 80)}" for a ${probe.colour} ${probe.shape}`);
      }
      return { seconds: Math.round((Date.now() - started) / 100) / 10 };
    } catch (cause) {
      await this.#stopServer();
      throw cause;
    }
  }

  async #startServer(server: string, files: OwnState["files"], accel: "gpu" | "cpu", tier: string, signal?: AbortSignal): Promise<{ url: string; key: string }> {
    const port = await freePort();
    const key = randomBytes(24).toString("hex");
    const folder = path.dirname(server);
    const args = ["-m", files.model, "--mmproj", files.mmproj, "--host", "127.0.0.1", "--port", String(port), "-c", String(LOCAL_CONTEXT_TOKENS), "-np", "1", "--no-ui", "--api-key", key, "-ngl", accel === "gpu" ? "99" : "0"];
    const env = { ...process.env, ...(process.platform === "linux" ? { LD_LIBRARY_PATH: [folder, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } : {}) };
    const child = spawnProgram(server, args, { cwd: folder, env, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    const running = { child, url: `http://127.0.0.1:${port}`, key, tier, exited: false, stderr: "" };
    child.stderr?.on("data", (chunk: Buffer) => {
      running.stderr = (running.stderr + chunk.toString()).slice(-4_000);
    });
    child.once("exit", () => {
      running.exited = true;
      if (this.#server === running) this.#server = undefined;
    });
    child.once("error", () => (running.exited = true));
    this.#server = running;
    const deadline = Date.now() + START_MS;
    while (Date.now() < deadline) {
      if (signal?.aborted) break;
      if (running.exited) throw new Error(`llama-server stopped while starting: ${lastLine(running.stderr)}`);
      const ok = await fetch(`${running.url}/health`, { signal: AbortSignal.timeout(2_000) }).then((response) => response.ok, () => false);
      if (ok) return running;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await this.#stopServer();
    throw new Error(signal?.aborted ? "cancelled" : "llama-server didn't start in time");
  }

  async #stopServer(): Promise<void> {
    const running = this.#server;
    this.#server = undefined;
    clearTimeout(this.#idle);
    if (running && !running.exited) await killProcessTree(running.child, { graceMs: 3_000 }).catch(() => {});
  }

  /** The model, running: started when needed (and stopped after a while without use). Undefined when not installed. */
  async ready(signal: AbortSignal): Promise<{ url: string; key: string; title: string; model: string } | undefined> {
    if (this.off || this.#stopped) return undefined;
    const state = this.state();
    if (!state) return undefined;
    const tier = (await this.catalog(signal).catch(() => VISION_CATALOG)).tiers.find((each) => each.id === state.tier);
    const title = `${tier?.title ?? state.tier} (OpenStage Visual Intelligence)`;
    const touch = () => {
      clearTimeout(this.#idle);
      this.#idle = setTimeout(() => void this.#stopServer(), IDLE_MS);
      this.#idle.unref();
    };
    if (this.#server && !this.#server.exited && this.#server.tier === state.tier) {
      touch();
      return { url: this.#server.url, key: this.#server.key, title, model: state.tier };
    }
    // One installed since (an update, or the check's own run): the one in use now.
    if (this.#server && !this.#starting) await this.#stopServer();
    this.#starting ??= this.#startServer(state.runtime.server, state.files, state.accel, state.tier, signal).finally(() => (this.#starting = undefined));
    const running = await this.#starting;
    touch();
    return { url: running.url, key: running.key, title, model: state.tier };
  }

  /** Why it doesn't look yet, and what would make it: for the person, and for the check's note. */
  async missing(signal?: AbortSignal): Promise<{ why: string; suggest: string }> {
    const now = await this.status(signal);
    const step = now.progress ? `${now.progress.step}${now.progress.total ? `, ${Math.floor(((now.progress.done ?? 0) / now.progress.total) * 100)}%` : ""}` : "";
    switch (now.status) {
      case "installing":
        return { why: `OpenStage's own vision model is still installing${step ? ` (${step})` : ""}.`, suggest: "It is ready by itself; omg vision status says how far along it is." };
      case "failed":
        return { why: `OpenStage's own vision model couldn't be installed: ${now.error}`, suggest: "omg vision setup tries again." };
      case "unsupported":
        return { why: `This computer can't run OpenStage's own vision model: ${now.plan.why}`, suggest: "Build with an agent whose model reads pictures (Claude Code or Codex on their own accounts), or run a vision model in Ollama or LM Studio." };
      case "off":
        return { why: "OpenStage's own vision model is off here (OMG_VISION_SOURCE=off).", suggest: "" };
      case "ready":
        return { why: "OpenStage's own vision model didn't start.", suggest: "omg vision setup checks it again." };
      default:
        return { why: "OpenStage's own vision model isn't installed yet.", suggest: "OpenStage installs it by itself; omg vision setup does it now." };
    }
  }

  /** Times the installed model on the test pictures: how long each took, its speed, and whether it named them. */
  async benchmark(runs: number, signal: AbortSignal): Promise<{ tier: string; accel: string; hardware: Hardware; runs: { seconds: number; promptMs: number; tokensPerSecond: number; right: boolean }[] }> {
    const running = await this.ready(signal);
    const state = this.state();
    if (!running || !state) throw new EngineError("unavailable", "OpenStage's vision model isn't installed yet.", { next: "omg vision setup" });
    const results = [];
    for (let run = 0; run < runs; run++)
      for (const probe of probes()) {
        const started = Date.now();
        const body = await askOwnRaw(running, [{ type: "image_url", image_url: { url: `data:image/png;base64,${probe.png.toString("base64")}` } }, { type: "text", text: PROBE_QUESTION }], 20, signal);
        const answer = String(body.choices?.[0]?.message?.content ?? "").toLowerCase();
        results.push({ seconds: (Date.now() - started) / 1000, promptMs: Math.round(body.timings?.prompt_ms ?? 0), tokensPerSecond: Math.round((body.timings?.predicted_per_second ?? 0) * 10) / 10, right: answer.includes(probe.colour) && answer.includes(probe.shape) });
      }
    const result = { tier: state.tier, accel: state.accel, hardware: hardware(), runs: results };
    const file = path.join(this.#folder, "benchmarks.json");
    const kept = JSON.parse(await readFile(file, "utf8").catch(() => "[]")) as unknown[];
    await writeFile(file, `${JSON.stringify([...kept.slice(-49), { at: new Date().toISOString(), ...result }], null, 2)}\n`);
    return result;
  }

  /** Removes runtimes and models the installed one doesn't use, and leftovers of stopped downloads. */
  async #tidy(state: OwnState): Promise<void> {
    const keep = new Set([path.dirname(state.runtime.server), path.dirname(state.files.model)]);
    for (const kind of ["runtime", "models"]) {
      const folder = path.join(this.#folder, kind);
      for (const name of await readdir(folder).catch(() => [])) {
        const full = path.join(folder, name);
        if (![...keep].some((kept) => kept === full || kept.startsWith(`${full}${path.sep}`))) await rm(full, { recursive: true, force: true });
      }
    }
  }

  async close(): Promise<void> {
    this.#stopped = true;
    await this.#stopServer();
  }
}

async function findServer(folder: string): Promise<string | undefined> {
  const name = process.platform === "win32" ? "llama-server.exe" : "llama-server";
  const walk = async (dir: string, depth: number): Promise<string | undefined> => {
    const items = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const file = items.find((item) => item.isFile() && item.name === name);
    if (file) return path.join(dir, file.name);
    if (depth > 2) return undefined;
    for (const item of items) if (item.isDirectory()) {
      const found = await walk(path.join(dir, item.name), depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  return walk(folder, 0);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

const lastLine = (text: string) => text.trim().split(/\r?\n/).at(-1)?.slice(0, 300) ?? "it said nothing";
const gigabytes = (bytes: number) => (Number.isFinite(bytes) ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : "plenty");

type Content = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

async function askOwnRaw(running: { url: string; key: string }, content: Content[], maxTokens: number, signal: AbortSignal): Promise<{ choices?: { message?: { content?: unknown } }[]; timings?: { prompt_ms?: number; predicted_per_second?: number } }> {
  const response = await fetch(`${running.url}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${running.key}` },
    body: JSON.stringify({ temperature: 0, max_tokens: maxTokens, messages: [{ role: "user", content }] }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
  });
  if (!response.ok) throw new Error(`llama-server answered ${response.status}`);
  return (await response.json()) as never;
}

async function askOwn(running: { url: string; key: string }, content: Content[], maxTokens: number, signal: AbortSignal): Promise<string> {
  const body = await askOwnRaw(running, content, maxTokens, signal);
  const text = body.choices?.[0]?.message?.content;
  if (typeof text !== "string") throw new Error("llama-server gave no answer");
  return text;
}
