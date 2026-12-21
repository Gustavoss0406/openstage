// A game's parameters (docs/decisions.md, "Games are tuned by parameters"): params.json beside the game's page keeps
// the values it is tuned by, with how each may change, and tibum-params.js, which the game loads before its scripts,
// gives the game those values and, in OpenStage's preview, the ones changed live. These entries are how the Parameters
// panel and agents read and change them; the game and its agent define them by writing params.json.
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { Type } from "typebox";
import { defineEntry } from "../core/entry.ts";
import { EngineError } from "../core/errors.ts";
import type { EngineModule } from "../core/module.ts";
import { keyedLock, parseStored, refuseUnreadable, writeStoredAsync } from "../core/stored.ts";
import { projectRoot } from "../project/paths.ts";
import { installRuntime, relative, scenePlaces } from "../scene/module.ts";

export const PARAMS_RUNTIME = "tibum-params.js";
export const PARAMS_FILE = "params.json";
const RUNTIME_SOURCE = path.join(import.meta.dirname, PARAMS_RUNTIME);
const MAX_PARAMS = 200;
const NAME = /^[A-Za-z_][\w.-]{0,63}$/;
const COLOR = /^#[0-9a-f]{6}$/i;

export type ParamValue = number | boolean | string;
/** A parameter as params.json keeps it. */
export interface Param {
  value: ParamValue;
  /** The value the game was made with, kept once the value is changed, for going back. */
  default?: ParamValue;
  label?: string;
  description?: string;
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  /** For a text value: the choices. */
  options?: string[];
  /** The game takes a new value while it runs (tibumParams.on); otherwise on its next start. */
  live?: boolean;
}
export type ParamKind = "number" | "toggle" | "choice" | "color" | "text";
interface ParamsData {
  version: 1;
  params: Record<string, Param>;
}

const exists = (file: string) => access(file).then(() => true, () => false);
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export const kindOf = (param: Param): ParamKind =>
  typeof param.value === "number" ? "number" : typeof param.value === "boolean" ? "toggle" : param.options ? "choice" : COLOR.test(param.value) ? "color" : "text";

/** What is wrong with a parameter as written, or undefined when the panel can show it. */
function problemOf(name: string, value: unknown): string | undefined {
  if (!NAME.test(name)) return `${name}: a name is a letter, then letters, digits, "_", "." or "-", up to 64.`;
  if (!isRecord(value)) return `${name}: not an object with a value.`;
  const param = value as Partial<Param>;
  if (!["number", "boolean", "string"].includes(typeof param.value) || (typeof param.value === "number" && !Number.isFinite(param.value))) return `${name}: value must be a number, true or false, or text.`;
  for (const key of ["label", "description", "group"] as const) if (param[key] !== undefined && typeof param[key] !== "string") return `${name}: ${key} must be text.`;
  if (param.live !== undefined && typeof param.live !== "boolean") return `${name}: live must be true or false.`;
  if (param.default !== undefined && typeof param.default !== typeof param.value) return `${name}: default must be of the value's type.`;
  if (typeof param.value === "number") {
    for (const key of ["min", "max", "step"] as const) if (param[key] !== undefined && (typeof param[key] !== "number" || !Number.isFinite(param[key]))) return `${name}: ${key} must be a number.`;
    if (param.min !== undefined && param.max !== undefined && param.min >= param.max) return `${name}: min must be under max.`;
    if (param.step !== undefined && param.step <= 0) return `${name}: step must be over 0.`;
  } else if (param.min !== undefined || param.max !== undefined || param.step !== undefined) return `${name}: min, max and step are for numbers.`;
  if (param.options !== undefined) {
    if (typeof param.value !== "string" || !Array.isArray(param.options) || !param.options.length || param.options.some((option) => typeof option !== "string")) return `${name}: options are a list of texts, for a text value.`;
    if (!param.options.includes(param.value)) return `${name}: value must be one of its options.`;
  }
  return undefined;
}

function paramsOf(value: Record<string, unknown>): ParamsData | undefined {
  if (value.version !== 1 || !isRecord(value.params)) return undefined;
  return { version: 1, params: value.params as Record<string, Param> };
}

/** A game's params.json: the parameters the panel can show, and what is wrong with the others. */
export async function readParams(root: string) {
  const { folder, page } = await scenePlaces(root);
  const file = path.join(folder, PARAMS_FILE);
  const text = await readFile(file, "utf8").catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT") return undefined;
    throw cause;
  });
  const stored = parseStored<ParamsData>(text, { version: 1, params: {} }, paramsOf);
  const params: Record<string, Param & { kind: ParamKind }> = {};
  const problems: string[] = [];
  for (const [name, param] of Object.entries(stored.value.params)) {
    const problem = problemOf(name, param);
    if (problem) problems.push(problem);
    else params[name] = { ...param, kind: kindOf(param) };
  }
  const html = await readFile(page, "utf8").catch(() => "");
  return { file, stored, params, problems, found: text !== undefined, loaded: html.includes(PARAMS_RUNTIME) };
}

/** The value `text` gives `param`, as its kind takes it, or why it can't. */
function valueFor(name: string, param: Param, text: string): ParamValue {
  switch (kindOf(param)) {
    case "number": {
      const number = Number(text.trim().replace(",", "."));
      if (!text.trim() || !Number.isFinite(number)) throw new EngineError("invalid_input", `${name} takes a number.`);
      if ((param.min !== undefined && number < param.min) || (param.max !== undefined && number > param.max)) throw new EngineError("invalid_input", `${name} goes from ${param.min ?? "any"} to ${param.max ?? "any"}.`);
      return number;
    }
    case "toggle":
      if (text !== "true" && text !== "false") throw new EngineError("invalid_input", `${name} takes true or false.`);
      return text === "true";
    case "choice":
      if (!param.options!.includes(text)) throw new EngineError("invalid_input", `${name} takes one of ${param.options!.join(", ")}.`);
      return text;
    case "color":
      if (!COLOR.test(text)) throw new EngineError("invalid_input", `${name} takes a colour as #rrggbb.`);
      return text.toLowerCase();
    case "text":
      return text;
  }
}

const describe = (name: string, param: Param & { kind: ParamKind }) => {
  const range = param.kind === "number" && (param.min !== undefined || param.max !== undefined) ? ` (${param.min ?? ""}–${param.max ?? ""})` : param.kind === "choice" ? ` (${param.options!.join(" | ")})` : "";
  const changed = param.default !== undefined && param.default !== param.value ? `, made with ${JSON.stringify(param.default)}` : "";
  return `${param.group ? `${param.group} / ` : ""}${name} = ${JSON.stringify(param.value)}${range}  ${param.live ? "live" : "on restart"}${changed}${param.label ? `  ${param.label}` : ""}`;
};

export function paramsModule(): EngineModule {
  return ({ catalog }) => {
    const lock = keyedLock();
    const change = async (cwd: string | undefined, edit: (params: Record<string, Param>, readable: Awaited<ReturnType<typeof readParams>>) => string) => {
      const root = await projectRoot(cwd ?? process.cwd());
      return lock(root, async () => {
        const read = await readParams(root);
        refuseUnreadable(read.stored, relative(root, read.file));
        if (!read.found) throw new EngineError("not_found", `This game has no ${PARAMS_FILE}: run \`omg params setup\`, then define its parameters there.`);
        const params = { ...read.stored.value.params };
        const text = edit(params, read);
        await writeStoredAsync(read.file, { version: 1, params });
        const after = await readParams(root);
        return { text, data: { file: relative(root, read.file), loaded: after.loaded, params: after.params, problems: after.problems } };
      });
    };
    const known = (read: Awaited<ReturnType<typeof readParams>>, name: string) => {
      const param = read.params[name];
      if (param) return param;
      const problem = read.problems.find((each) => each.startsWith(`${name}:`));
      throw new EngineError(problem ? "invalid_input" : "not_found", problem ?? `There is no parameter ${name}${Object.keys(read.params).length ? `; there are ${Object.keys(read.params).join(", ")}` : ""}.`);
    };

    catalog.register(
      defineEntry({
        name: "params_setup",
        command: ["params", "setup"],
        summary: "Let a game be tuned in OpenStage's Parameters panel",
        description: [
          `Copies ${PARAMS_RUNTIME} into the game (public/ for a game with a build script), loads it from index.html before the game's scripts, and makes an empty ${PARAMS_FILE} beside it (kept when there is one).`,
          `Then define the parameters in ${PARAMS_FILE}: {"version": 1, "params": {"speed": {"value": 4, "min": 1, "max": 10, "step": 0.5, "label": "Player speed", "description": "…", "group": "Player", "live": true}}}.`,
          'A value is a number (min, max, step: a slider), true or false (a switch), a text with "options" (a choice) or "#rrggbb" (a colour). "live": the game takes a new value as it runs; otherwise on its next start.',
          'In the game: `await tibumParams.ready; let speed = tibumParams.get("speed", 4); tibumParams.on("speed", (value) => (speed = value));` (the `on` only for live ones).',
          "Expose what a person would tune (speeds, sizes, counts, colours, difficulty), named in their words, a handful per group.",
        ].join(" "),
        risk: "write",
        scope: "project",
        input: Type.Object({}),
        async run(_input, context) {
          const root = await projectRoot(context.cwd ?? process.cwd());
          const { folder, runtime } = await installRuntime(root, RUNTIME_SOURCE);
          const file = path.join(folder, PARAMS_FILE);
          const made = !(await exists(file));
          if (made) await writeStoredAsync(file, { version: 1, params: {} });
          return {
            text: `The Parameters panel can tune this game: ${relative(root, runtime)} (loaded by index.html) and ${relative(root, file)}${made ? "" : " (kept)"}. Define the parameters in ${relative(root, file)} and read them with tibumParams.get and tibumParams.on.`,
            data: { runtime: relative(root, runtime), file: relative(root, file), made },
          };
        },
      }),
      defineEntry({
        name: "params_list",
        command: ["params", "list"],
        summary: "List a game's parameters",
        description: `What ${PARAMS_FILE} defines: each parameter's value, range or choices, whether it changes live or on restart, and the value the game was made with when it was changed. Parameters the panel can't show are listed with why.`,
        risk: "read",
        scope: "project",
        input: Type.Object({}),
        async run(_input, context) {
          const root = await projectRoot(context.cwd ?? process.cwd());
          const read = await readParams(root);
          const lines = Object.entries(read.params).map(([name, param]) => describe(name, param));
          const state = read.stored.unreadable
            ? `${relative(root, read.file)} is from another version of OpenStage or damaged, so it was left as it is.`
            : !read.found
              ? "This game has no parameters yet: `omg params setup`."
              : !read.loaded
                ? `The game doesn't load ${PARAMS_RUNTIME}: run \`omg params setup\`.`
                : undefined;
          return {
            text: [lines.length ? lines.join("\n") : "No parameters yet.", ...read.problems.map((problem) => `Can't show ${problem}`), ...(state ? [state] : [])].join("\n"),
            data: { file: relative(root, read.file), found: read.found, loaded: read.loaded, ...(read.stored.unreadable ? { unreadable: true } : {}), params: read.params, problems: read.problems },
          };
        },
      }),
      defineEntry({
        name: "params_set",
        command: ["params", "set"],
        summary: "Change a game's parameter",
        description: "Keeps the new value in params.json, checked against the parameter's kind and range; the value the game was made with is kept beside it, for omg params reset. A live parameter shows in a running preview through the Parameters panel; others on the game's next start.",
        risk: "write",
        scope: "project",
        positional: ["name", "value"],
        input: Type.Object({
          name: Type.String({ minLength: 1, maxLength: 64, description: "The parameter's name" }),
          value: Type.String({ maxLength: 1000, description: "The new value: a number, true or false, one of its options, or #rrggbb" }),
        }),
        run: (input, context) =>
          change(context.cwd, (params, read) => {
            const param = known(read, input.name);
            const value = valueFor(input.name, param, input.value);
            const { kind: _kind, ...kept } = param;
            params[input.name] = { ...kept, value, default: kept.default ?? kept.value };
            return `${input.name} = ${JSON.stringify(value)}${param.live ? "" : " (on the game's next start)"}.`;
          }),
      }),
      defineEntry({
        name: "params_reset",
        command: ["params", "reset"],
        summary: "Give parameters back the values the game was made with",
        description: "Puts back each parameter's value from before it was changed, or every one with --all.",
        risk: "write",
        scope: "project",
        positional: ["names"],
        input: Type.Object({
          names: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 64 }), { maxItems: MAX_PARAMS, description: "The parameters" })),
          all: Type.Optional(Type.Boolean({ description: "Every parameter" })),
        }),
        run: (input, context) => {
          if (!input.all && !input.names?.length) throw new EngineError("invalid_input", "Name the parameters to reset, or use --all.");
          return change(context.cwd, (params, read) => {
            const names = input.all ? Object.keys(read.params) : input.names!;
            const reset: string[] = [];
            for (const name of names) {
              const { kind: _kind, default: made, ...kept } = known(read, name);
              if (made === undefined) continue;
              params[name] = { ...kept, value: made };
              reset.push(name);
            }
            return reset.length ? `Reset ${reset.length === 1 ? reset[0] : `${reset.length} parameters`}.` : "Nothing to reset: those parameters have the values the game was made with.";
          });
        },
      }),
    );
    return { stop: async () => {} };
  };
}
