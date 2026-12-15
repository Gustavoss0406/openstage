// A three.js game's scene placements (docs/decisions.md, "The scene editor edits the running game"): scene.json beside
// the code keeps where each named node was put in the scene editor, and tibum-scene.js, which the game loads before its
// modules, puts them there before the first frame that shows them. It also keeps the models put in the scene without
// code (objects): the runtime loads each with the game's own three.js. These entries are how the editor and agents read
// and change them; the editor itself lives in the preview (preview/scene-editor.js).
import { createHash } from "node:crypto";
import { access, copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Type } from "typebox";
import { defineEntry } from "../core/entry.ts";
import { EngineError } from "../core/errors.ts";
import type { EngineModule } from "../core/module.ts";
import { keyedLock, parseStored, refuseUnreadable, writeStoredAsync } from "../core/stored.ts";
import { projectRoot } from "../project/paths.ts";
import { TEMPLATES } from "../project/templates.ts";
import { gameContents } from "../share/pack.ts";

export const RUNTIME = "tibum-scene.js";
export const SCENE_FILE = "scene.json";
export const RUNTIME_SOURCE = path.join(TEMPLATES, "three", RUNTIME);
const MAX_PATH = 500;
const MAX_NODES = 5000;
const MAX_OBJECTS = 500;
const MAX_NAME = 80;
/** Where models brought into a game go, beside scene.json. */
const MODELS = "models";
const MODEL_FILE = /\.(glb|gltf)$/i;
/** What an object's name can't hold, so its name is its path in the scene. */
const NOT_IN_NAME = /[%/[\]]/;

export type Triple = [number, number, number];
export interface Placement {
  position?: Triple;
  /** Degrees, in the node's own rotation order. */
  rotation?: Triple;
  scale?: Triple;
  visible?: boolean;
}
/** A model the scene editor put in the scene, by name: the file (relative to scene.json) and the clip it plays. */
export interface SceneObject {
  model: string;
  clip?: string;
}
export interface SceneData {
  version: 1;
  nodes: Record<string, Placement>;
  objects?: Record<string, SceneObject>;
}

const exists = (file: string) => access(file).then(() => true, () => false);
const triple = (value: unknown): value is Triple => Array.isArray(value) && value.length === 3 && value.every((number) => typeof number === "number" && Number.isFinite(number));

/** A placement as scene.json may hold it: only what this version knows, each well formed. */
function placementOf(value: unknown): Placement | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { position, rotation, scale, visible } = value as Record<string, unknown>;
  if ((position !== undefined && !triple(position)) || (rotation !== undefined && !triple(rotation)) || (scale !== undefined && !triple(scale)) || (visible !== undefined && typeof visible !== "boolean")) return undefined;
  return { ...(position ? { position } : {}), ...(rotation ? { rotation } : {}), ...(scale ? { scale } : {}), ...(visible === undefined ? {} : { visible }) };
}

const nameProblem = (name: string) =>
  !name.trim() || name !== name.trim() ? "An object's name can't be empty or start or end with a space." : name.length > MAX_NAME ? `An object's name has up to ${MAX_NAME} characters.` : NOT_IN_NAME.test(name) ? 'An object\'s name can\'t hold "/", "[", "]" or "%".' : undefined;
/** A model's path as scene.json keeps it: relative, inside the game, a .glb or .gltf. */
const modelProblem = (model: string) => (!MODEL_FILE.test(model) || model.startsWith("/") || model.includes("\\") || model.split("/").some((part) => !part || part === "." || part === "..") ? `${model} isn't a .glb or .gltf in the game.` : undefined);

function objectOf(value: unknown): SceneObject | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { model, clip } = value as Record<string, unknown>;
  if (typeof model !== "string" || modelProblem(model) || (clip !== undefined && (typeof clip !== "string" || !clip))) return undefined;
  return { model, ...(clip ? { clip } : {}) };
}

function sceneOf(value: Record<string, unknown>): SceneData | undefined {
  if (value.version !== 1 || !value.nodes || typeof value.nodes !== "object" || Array.isArray(value.nodes)) return undefined;
  const nodes: Record<string, Placement> = {};
  for (const [node, each] of Object.entries(value.nodes as Record<string, unknown>)) {
    const placement = placementOf(each);
    if (!placement || !node || node.length > MAX_PATH) return undefined;
    nodes[node] = placement;
  }
  if (value.objects === undefined) return { version: 1, nodes };
  if (!value.objects || typeof value.objects !== "object" || Array.isArray(value.objects)) return undefined;
  const objects: Record<string, SceneObject> = {};
  for (const [name, each] of Object.entries(value.objects as Record<string, unknown>)) {
    const object = objectOf(each);
    if (!object || nameProblem(name)) return undefined;
    objects[name] = object;
  }
  return { version: 1, nodes, objects };
}

/**
 * Where a game keeps the runtime and scene.json, and which page loads it: a game with a build script ships public/
 * and starts from its index.html; a static game is its own folder.
 */
export async function scenePlaces(root: string): Promise<{ folder: string; page: string }> {
  const built = (await gameContents(root).catch(() => undefined))?.build !== undefined;
  return { folder: built ? path.join(root, "public") : root, page: path.join(root, "index.html") };
}

/** A game's scene.json, read as stored files are: what this version can't read is empty and kept as it is. */
export async function readScene(root: string) {
  const { folder, page } = await scenePlaces(root);
  const file = path.join(folder, SCENE_FILE);
  const text = await readFile(file, "utf8").catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT") return undefined;
    throw cause;
  });
  const html = await readFile(page, "utf8").catch(() => "");
  return {
    file,
    stored: parseStored<SceneData>(text, { version: 1, nodes: {} }, sceneOf),
    /** Whether the game loads the runtime, so placements show. */
    loaded: html.includes(RUNTIME),
    hasRuntime: await exists(path.join(folder, RUNTIME)),
  };
}

export const relative = (root: string, file: string) => path.relative(root, file).split(path.sep).join("/");

/**
 * Copies one of Tibum's game runtimes (a classic script) into the game where its index.html loads files from, and
 * loads it from there before the game's first script; running it again updates the copy. Returns where it went.
 */
export async function installRuntime(root: string, source: string): Promise<{ folder: string; runtime: string }> {
  const name = path.basename(source);
  const tag = `<script src="${name}"></script>`;
  const { folder, page } = await scenePlaces(root);
  if (!(await exists(page))) throw new EngineError("invalid_input", `This game has no index.html to load ${name} from.`);
  await mkdir(folder, { recursive: true });
  await copyFile(source, path.join(folder, name));
  const html = await readFile(page, "utf8");
  if (!html.includes(name)) {
    // Before the first script, so it is there before the game starts; at the end of head otherwise.
    const at = html.search(/<script\b/i);
    const head = html.search(/<\/head>/i);
    const where = at >= 0 ? at : head;
    if (where < 0) throw new EngineError("invalid_input", `index.html has no <head> or <script> to put ${tag} before; add it by hand, before the game's scripts.`);
    await writeFile(page, `${html.slice(0, where)}${tag}\n    ${html.slice(where)}`);
  }
  return { folder, runtime: path.join(folder, name) };
}
const digest = async (file: string) => createHash("sha256").update(await readFile(file)).digest("hex");

/**
 * A model's path from scene.json: as it is when the game already serves it, else a copy in models/ (the same
 * content found there is used again rather than copied twice). `given` is relative to the project, or absolute.
 */
export async function bringModel(root: string, folder: string, given: string): Promise<{ model: string; copied: boolean }> {
  const file = path.resolve(root, given);
  if (!MODEL_FILE.test(file)) throw new EngineError("invalid_input", `${given} isn't a model the scene can load: use a .glb or a .gltf.`);
  const facts = await stat(file).catch(() => undefined);
  if (!facts?.isFile()) throw new EngineError("not_found", `There is no ${given}.`);
  const inGame = relative(folder, file);
  // Served as it is: in the game's folder, outside dot folders (.tibum/media isn't shipped) and node_modules.
  if (!inGame.startsWith("../") && !path.isAbsolute(inGame) && !inGame.split("/").some((part) => part.startsWith(".") || part === "node_modules")) return { model: inGame, copied: false };
  if (/\.gltf$/i.test(file)) throw new EngineError("invalid_input", `${given} is a .gltf outside the game: its buffers and textures are files of their own. Put them in the game's folder yourself, or use a .glb.`);
  const into = path.join(folder, MODELS);
  await mkdir(into, { recursive: true });
  const hash = await digest(file);
  const names = await readdir(into).catch(() => [] as string[]);
  for (const name of names) {
    const there = path.join(into, name);
    if (MODEL_FILE.test(name) && (await stat(there)).size === facts.size && (await digest(there)) === hash) return { model: `${MODELS}/${name}`, copied: false };
  }
  const base = path.basename(file).replace(/\s+/g, "-");
  const stem = base.replace(MODEL_FILE, "");
  const extension = base.slice(stem.length).toLowerCase();
  let name = `${stem}${extension}`;
  for (let count = 2; names.includes(name); count++) name = `${stem}-${count}${extension}`;
  await copyFile(file, path.join(into, name));
  return { model: `${MODELS}/${name}`, copied: true };
}
const nodeInput = Type.String({ minLength: 1, maxLength: MAX_PATH, description: 'The node\'s path from the scene: names joined by "/", "Name[2]" for the third sibling of that name (an unnamed node goes by its type)' });
const tripleInput = (what: string) => Type.Array(Type.Number(), { minItems: 3, maxItems: 3, description: what });

/** One change at a time per game, so two quick edits (from the editor, an agent, the world) never lose one. */
const sceneLock = keyedLock();

/**
 * Changes a game's scene.json: `edit` changes its placements and objects and says what it did. Other modules (the
 * world) add objects through it, so every change to a scene is one at a time and written the same way.
 */
export async function changeScene(
  cwd: string | undefined,
  edit: (scene: { nodes: Record<string, Placement>; objects: Record<string, SceneObject> }, places: { root: string; folder: string }) => string | Promise<string>,
) {
      const root = await projectRoot(cwd ?? process.cwd());
      return sceneLock(root, async () => {
        const scene = await readScene(root);
        refuseUnreadable(scene.stored, relative(root, scene.file));
        const nodes = { ...scene.stored.value.nodes };
        const objects = { ...scene.stored.value.objects };
        const text = await edit({ nodes, objects }, { root, folder: path.dirname(scene.file) });
        if (Object.keys(nodes).length > MAX_NODES) throw new EngineError("invalid_input", `A scene keeps up to ${MAX_NODES} placements.`);
        if (Object.keys(objects).length > MAX_OBJECTS) throw new EngineError("invalid_input", `A scene keeps up to ${MAX_OBJECTS} objects.`);
        await writeStoredAsync(scene.file, { version: 1, nodes, ...(Object.keys(objects).length ? { objects } : {}) });
        const hint = scene.loaded ? "" : `\nThe game doesn't load ${RUNTIME} yet, so placements and objects don't show: run \`omg scene setup\`.`;
        return { text: text + hint, data: { file: relative(root, scene.file), loaded: scene.loaded, nodes, objects } };
      });
}

export function sceneModule(): EngineModule {
  return ({ catalog }) => {
    const change = changeScene;
    /** The placements kept for an object's node and what is under it. */
    const placementsOf = (nodes: Record<string, Placement>, name: string) => Object.fromEntries(Object.entries(nodes).filter(([node]) => node === name || node.startsWith(`${name}/`)));

    catalog.register(
      defineEntry({
        name: "scene_setup",
        command: ["scene", "setup"],
        summary: "Let a three.js game be edited in Tibum's scene editor",
        description: `Copies ${RUNTIME} into the game (public/ for a game with a build script), makes an empty ${SCENE_FILE} beside it, and loads the runtime from index.html before the game's modules. The runtime puts each node where scene.json says before the first frame that shows it. Running it again updates the runtime and keeps scene.json.`,
        risk: "write",
        scope: "project",
        input: Type.Object({}),
        async run(_input, context) {
          const root = await projectRoot(context.cwd ?? process.cwd());
          // Before the game's modules, so it is there when three.js makes the scene.
          const { folder } = await installRuntime(root, RUNTIME_SOURCE);
          const file = path.join(folder, SCENE_FILE);
          const made = !(await exists(file));
          if (made) await writeStoredAsync(file, { version: 1, nodes: {} });
          return {
            text: [
              `The scene editor can edit this game: ${relative(root, path.join(folder, RUNTIME))} (loaded by index.html) and ${relative(root, file)}${made ? "" : " (kept)"}.`,
              "Name the objects people may move (object.name): placements are kept by name, and a renamed object loses its placement until it is placed again.",
            ].join("\n"),
            data: { runtime: relative(root, path.join(folder, RUNTIME)), file: relative(root, file), made },
          };
        },
      }),
      defineEntry({
        name: "scene_list",
        command: ["scene", "list"],
        summary: "List where the scene editor placed a game's nodes",
        description: `What ${SCENE_FILE} keeps: each node's path and its position, rotation (degrees) and scale, and whether it is shown. These win over where the game's code puts the node when it appears, not afterwards: a node the game moves every frame starts there. \`omg play\` reports the scene as it runs.`,
        risk: "read",
        scope: "project",
        input: Type.Object({}),
        async run(_input, context) {
          const root = await projectRoot(context.cwd ?? process.cwd());
          const scene = await readScene(root);
          const nodes = scene.stored.value.nodes;
          const objects = scene.stored.value.objects ?? {};
          const added = Object.entries(objects).map(([name, object]) => `${name}  ${object.model}${object.clip ? `  plays ${object.clip}` : ""}`);
          const list = Object.entries(nodes).map(([node, placement]) =>
            [
              node,
              placement.position && `position ${placement.position.join(", ")}`,
              placement.rotation && `rotation ${placement.rotation.join(", ")}°`,
              placement.scale && `scale ${placement.scale.join(", ")}`,
              placement.visible === false && "hidden",
            ]
              .filter(Boolean)
              .join("  "),
          );
          const state = scene.stored.unreadable ? `${relative(root, scene.file)} is from another version of Tibum or damaged, so it was left as it is.` : !scene.loaded ? `The game doesn't load ${RUNTIME}: run \`omg scene setup\` to edit its scene.` : undefined;
          return {
            text: [...(added.length ? ["Objects:", ...added.map((line) => `  ${line}`), ...(list.length ? ["Placements:"] : [])] : []), list.length ? list.join("\n") : "No placements yet.", ...(state ? [state] : [])].join("\n"),
            data: { file: relative(root, scene.file), loaded: scene.loaded, hasRuntime: scene.hasRuntime, ...(scene.stored.unreadable ? { unreadable: true } : {}), nodes, objects },
          };
        },
      }),
      defineEntry({
        name: "scene_set",
        command: ["scene", "set"],
        summary: "Place a node of a game's scene",
        description: "Keeps where a node goes in scene.json: what is given replaces what was kept, the rest stays. Rotation is in degrees. The preview shows it when it reloads; the scene editor shows it at once.",
        risk: "write",
        scope: "project",
        positional: ["node"],
        input: Type.Object({
          node: nodeInput,
          position: Type.Optional(tripleInput("x, y, z, in the node's parent's space")),
          rotation: Type.Optional(tripleInput("x, y, z in degrees, in the node's rotation order")),
          scale: Type.Optional(tripleInput("x, y, z")),
          visible: Type.Optional(Type.Boolean({ description: "Whether the node shows" })),
          clip: Type.Optional(Type.String({ maxLength: 200, description: 'For an object put in with scene add: the animation clip its model plays, by name; "" for none' })),
        }),
        run: async (input, context) => {
          const given = placementOf({ position: input.position, rotation: input.rotation, scale: input.scale, visible: input.visible });
          if (!given || (!Object.keys(given).length && input.clip === undefined)) throw new EngineError("invalid_input", "Give a position, rotation, scale or visible, each x, y, z of finite numbers, or a clip.");
          return change(context.cwd, ({ nodes, objects }) => {
            if (input.clip !== undefined) {
              const object = objects[input.node];
              if (!object) throw new EngineError("invalid_input", `${input.node} isn't an object put in with \`omg scene add\`: its clips are the game's code's to play.`);
              const { clip: _old, ...rest } = object;
              objects[input.node] = input.clip ? { ...rest, clip: input.clip } : rest;
            }
            if (Object.keys(given).length) nodes[input.node] = { ...nodes[input.node], ...given };
            return input.clip === undefined ? `Placed ${input.node}.` : input.clip ? `${input.node} plays ${input.clip}${Object.keys(given).length ? ", placed" : ""}.` : `${input.node} plays no clip.`;
          });
        },
      }),
      defineEntry({
        name: "scene_reset",
        command: ["scene", "reset"],
        summary: "Give nodes back to where the game's code puts them",
        description: "Removes nodes' placements from scene.json, or every placement with --all. The game puts them where its code says the next time it loads.",
        risk: "write",
        scope: "project",
        positional: ["nodes"],
        input: Type.Object({
          nodes: Type.Optional(Type.Array(nodeInput, { maxItems: 500, description: "The nodes to give back" })),
          all: Type.Optional(Type.Boolean({ description: "Every placement" })),
        }),
        run: async (input, context) => {
          if (!input.all && !input.nodes?.length) throw new EngineError("invalid_input", "Name the nodes to reset, or use --all.");
          return change(context.cwd, ({ nodes }) => {
            const names = input.all ? Object.keys(nodes) : input.nodes!;
            const removed = names.filter((name) => name in nodes);
            for (const name of removed) delete nodes[name];
            return removed.length ? `Reset ${removed.length === 1 ? removed[0] : `${removed.length} nodes`}.` : "Nothing to reset: those nodes had no placement.";
          });
        },
      }),
      defineEntry({
        name: "scene_add",
        command: ["scene", "add"],
        summary: "Put a model in a game's scene without code",
        description: `Adds a .glb or .gltf to ${SCENE_FILE} as an object: the scene runtime loads it with the game's own three.js (through its import map; a game that bundles three.js sets __tibumScene.loadModel) and adds it to the scene as a group of that name, placed like any node. A model outside the game's folder (.tibum/media/, another folder) is copied into ${MODELS}/ first; the same model already there is used again. The game's code finds it with scene.getObjectByName(name) once __tibumScene.objectsReady() resolves.`,
        risk: "write",
        scope: "project",
        positional: ["model"],
        input: Type.Object({
          model: Type.String({ minLength: 1, maxLength: 1000, description: "The model: a .glb or .gltf, relative to the project or absolute" }),
          name: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_NAME, description: "The object's name, which is its path in the scene; the file's name when left out, numbered when taken" })),
          position: Type.Optional(tripleInput("x, y, z")),
          rotation: Type.Optional(tripleInput("x, y, z in degrees")),
          scale: Type.Optional(tripleInput("x, y, z")),
          visible: Type.Optional(Type.Boolean({ description: "Whether it shows" })),
          clip: Type.Optional(Type.String({ minLength: 1, maxLength: 200, description: "The animation clip of the model it plays, by name" })),
        }),
        run: async (input, context) => {
          const given = placementOf({ position: input.position, rotation: input.rotation, scale: input.scale, visible: input.visible });
          if (!given) throw new EngineError("invalid_input", "Give the position, rotation and scale as x, y, z of finite numbers.");
          if (input.name !== undefined) {
            const problem = nameProblem(input.name);
            if (problem) throw new EngineError("invalid_input", problem);
          }
          let added = { name: "", model: "", copied: false };
          const result = await change(context.cwd, async ({ nodes, objects }, { root, folder }) => {
            if (input.name !== undefined && objects[input.name]) throw new EngineError("invalid_input", `The scene already has an object named ${input.name}: remove it first (omg scene remove) or give another name.`);
            const { model, copied } = await bringModel(context.cwd ?? root, folder, input.model);
            let name = input.name;
            if (name === undefined) {
              const stem = path.basename(model).replace(MODEL_FILE, "").replace(/[%/[\]]/g, "-").slice(0, MAX_NAME - 4).trim() || "model";
              name = stem;
              for (let count = 2; objects[name]; count++) name = `${stem} ${count}`;
            }
            objects[name] = { model, ...(input.clip ? { clip: input.clip } : {}) };
            for (const node of Object.keys(placementsOf(nodes, name))) delete nodes[node];
            if (Object.keys(given).length) nodes[name] = given;
            added = { name, model, copied };
            return `Added ${name} (${model}${copied ? ", copied into the game" : ""}) to the scene.`;
          });
          return { text: result.text, data: { ...result.data, name: added.name, model: added.model, copied: added.copied } };
        },
      }),
      defineEntry({
        name: "scene_remove",
        command: ["scene", "remove"],
        summary: "Take objects put in with scene add out of a game's scene",
        description: `Removes objects from ${SCENE_FILE}, with the placements of what is under them; their model files stay. Only objects put in with \`omg scene add\` can be removed this way: what the game's code makes is the code's.`,
        risk: "write",
        scope: "project",
        positional: ["names"],
        input: Type.Object({ names: Type.Array(Type.String({ minLength: 1, maxLength: MAX_NAME }), { minItems: 1, maxItems: MAX_OBJECTS, description: "The objects' names" }) }),
        run: async (input, context) => {
          const removed: Record<string, SceneObject & { placements: Record<string, Placement> }> = {};
          const result = await change(context.cwd, ({ nodes, objects }) => {
            const missing = input.names.filter((name) => !objects[name]);
            if (missing.length) throw new EngineError("not_found", `The scene has no object named ${missing.join(", ")}${Object.keys(objects).length ? `; it has ${Object.keys(objects).join(", ")}` : ""}.`);
            for (const name of input.names) {
              const placements = placementsOf(nodes, name);
              removed[name] = { ...objects[name]!, placements };
              for (const node of Object.keys(placements)) delete nodes[node];
              delete objects[name];
            }
            return `Removed ${input.names.length === 1 ? input.names[0] : `${input.names.length} objects`} from the scene.`;
          });
          return { text: result.text, data: { ...result.data, removed } };
        },
      }),
    );
    return { stop: async () => {} };
  };
}
