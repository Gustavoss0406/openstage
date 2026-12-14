// A three.js game's scene placements (docs/decisions.md, "The scene editor edits the running game"): scene.json beside
// the code keeps where each named node was put in the scene editor, and tibum-scene.js, which the game loads before its
// modules, puts them there before the first frame that shows them. These entries are how the editor and agents read
// and change them; the editor itself lives in the preview (preview/scene-editor.js).
import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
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
const RUNTIME_SOURCE = path.join(TEMPLATES, "three", RUNTIME);
const RUNTIME_TAG = `<script src="${RUNTIME}"></script>`;
const MAX_PATH = 500;
const MAX_NODES = 5000;

export type Triple = [number, number, number];
export interface Placement {
  position?: Triple;
  /** Degrees, in the node's own rotation order. */
  rotation?: Triple;
  scale?: Triple;
  visible?: boolean;
}
export interface SceneData {
  version: 1;
  nodes: Record<string, Placement>;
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

function sceneOf(value: Record<string, unknown>): SceneData | undefined {
  if (value.version !== 1 || !value.nodes || typeof value.nodes !== "object" || Array.isArray(value.nodes)) return undefined;
  const nodes: Record<string, Placement> = {};
  for (const [node, each] of Object.entries(value.nodes as Record<string, unknown>)) {
    const placement = placementOf(each);
    if (!placement || !node || node.length > MAX_PATH) return undefined;
    nodes[node] = placement;
  }
  return { version: 1, nodes };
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

const relative = (root: string, file: string) => path.relative(root, file).split(path.sep).join("/");
const nodeInput = Type.String({ minLength: 1, maxLength: MAX_PATH, description: 'The node\'s path from the scene: names joined by "/", "Name[2]" for the third sibling of that name (an unnamed node goes by its type)' });
const tripleInput = (what: string) => Type.Array(Type.Number(), { minItems: 3, maxItems: 3, description: what });

export function sceneModule(): EngineModule {
  return ({ catalog }) => {
    /** One change at a time per game, so two quick edits never lose one. */
    const lock = keyedLock();
    const change = async (cwd: string | undefined, edit: (nodes: Record<string, Placement>) => string) => {
      const root = await projectRoot(cwd ?? process.cwd());
      return lock(root, async () => {
        const scene = await readScene(root);
        refuseUnreadable(scene.stored, relative(root, scene.file));
        const nodes = { ...scene.stored.value.nodes };
        const text = edit(nodes);
        if (Object.keys(nodes).length > MAX_NODES) throw new EngineError("invalid_input", `A scene keeps up to ${MAX_NODES} placements.`);
        await writeStoredAsync(scene.file, { version: 1, nodes });
        const hint = scene.loaded ? "" : `\nThe game doesn't load ${RUNTIME} yet, so placements don't show: run \`omg scene setup\`.`;
        return { text: text + hint, data: { file: relative(root, scene.file), loaded: scene.loaded, nodes } };
      });
    };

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
          const { folder, page } = await scenePlaces(root);
          if (!(await exists(page))) throw new EngineError("invalid_input", "This game has no index.html to load the scene runtime from.");
          await mkdir(folder, { recursive: true });
          await copyFile(RUNTIME_SOURCE, path.join(folder, RUNTIME));
          const file = path.join(folder, SCENE_FILE);
          const made = !(await exists(file));
          if (made) await writeStoredAsync(file, { version: 1, nodes: {} });
          const html = await readFile(page, "utf8");
          let linked = html.includes(RUNTIME);
          if (!linked) {
            // Before the first script, so it is there when three.js makes the scene; at the end of head otherwise.
            const at = html.search(/<script\b/i);
            const head = html.search(/<\/head>/i);
            const where = at >= 0 ? at : head;
            if (where < 0) throw new EngineError("invalid_input", `index.html has no <head> or <script> to put ${RUNTIME_TAG} before; add it by hand, before the game's scripts.`);
            await writeFile(page, `${html.slice(0, where)}${RUNTIME_TAG}\n    ${html.slice(where)}`);
            linked = true;
          }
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
            text: [list.length ? list.join("\n") : "No placements yet.", ...(state ? [state] : [])].join("\n"),
            data: { file: relative(root, scene.file), loaded: scene.loaded, hasRuntime: scene.hasRuntime, ...(scene.stored.unreadable ? { unreadable: true } : {}), nodes },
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
        }),
        run: async (input, context) => {
          const given = placementOf({ position: input.position, rotation: input.rotation, scale: input.scale, visible: input.visible });
          if (!given || !Object.keys(given).length) throw new EngineError("invalid_input", "Give a position, rotation, scale or visible, each x, y, z of finite numbers.");
          return change(context.cwd, (nodes) => {
            nodes[input.node] = { ...nodes[input.node], ...given };
            return `Placed ${input.node}.`;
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
          return change(context.cwd, (nodes) => {
            const names = input.all ? Object.keys(nodes) : input.nodes!;
            const removed = names.filter((name) => name in nodes);
            for (const name of removed) delete nodes[name];
            return removed.length ? `Reset ${removed.length === 1 ? removed[0] : `${removed.length} nodes`}.` : "Nothing to reset: those nodes had no placement.";
          });
        },
      }),
    );
    return { stop: async () => {} };
  };
}
