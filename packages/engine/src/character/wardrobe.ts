// What an agent or a person changes on a character (docs/decisions.md, "A character is a recipe"): make one from
// parts, change any part, and hang items (a sword, a hat, a lantern: any .glb) on its sockets. A made character keeps
// its recipe and its items in the .glb, so changing a part makes it again with everything still on.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Euler } from "three/src/math/Euler.js";
import { Type } from "typebox";
import { defineEntry } from "../core/entry.ts";
import { EngineError } from "../core/errors.ts";
import { writeAtomicAsync } from "../core/stored.ts";
import { projectRoot } from "../project/paths.ts";
import { relative } from "../scene/module.ts";
import { compactGlb, type Glb, Matrix4, mergeGlb, Quaternion, readGlb, sceneBounds, Vector3, worldOf, writeGlb } from "./glb.ts";
import { changeRecipe, COLORS, DEFAULT_RECIPE, describeRecipe, makeCharacter, PRESETS, type Recipe, SLOTS, surprise } from "./maker.ts";
import { giveOwnClips, inspect, prepare } from "./module.ts";

/** Where items hang. */
export const SOCKETS = ["head", "leftHand", "rightHand", "back", "leftFoot", "rightFoot"] as const;
type Socket = (typeof SOCKETS)[number];

/** An item on a character: kept in the .glb, so it can be moved, taken off, or put back on a remade character. */
export interface Item {
  name: string;
  /** The item's .glb, relative to the project. */
  file: string;
  socket: Socket;
  offset?: [number, number, number];
  turn?: [number, number, number];
  /** Its longest side, in metres. */
  size?: number;
}

const recipeOf = (glb: Glb) => glb.json.asset.extras?.tibumRecipe as Recipe | undefined;
const itemsOf = (glb: Glb) => (glb.json.asset.extras?.tibumItems as Item[] | undefined) ?? [];
const keep = (glb: Glb, key: "tibumRecipe" | "tibumItems", value: unknown) => (glb.json.asset.extras = { ...glb.json.asset.extras, [key]: value });

/** Hangs `item` (an opened .glb) on `character`'s socket, placed by the socket and the item's own shape. */
function hang(character: Glb, item: Glb, spec: Item): { size: number } {
  const seen = inspect(character);
  if (!seen.ready || !seen.sockets) throw new EngineError("invalid_input", "Only a prepared character has sockets: omg character prepare it first.");
  const json = character.json;
  const bone = json.nodes!.findIndex((node) => node.name === seen.sockets![spec.socket]);
  if (bone < 0) throw new EngineError("invalid_input", `The character has no ${spec.socket} socket.`);
  const world = worldOf(json);
  const joint = new Vector3().setFromMatrixPosition(world[bone]!);
  const { min, max } = sceneBounds(item);
  if (!Number.isFinite(min.x)) throw new EngineError("invalid_input", `${spec.file} has no mesh to hang.`);
  const longest = Math.max(max.x - min.x, max.y - min.y, max.z - min.z);
  const scale = spec.size ? spec.size / longest : 1;
  const k = seen.height / 1.7;
  // Where on the character, and which point of the item goes there.
  const centre = min.clone().add(max).multiplyScalar(0.5);
  const anchors: Record<Socket, [Vector3, Vector3]> = {
    head: [new Vector3(joint.x, seen.height - 0.03 * k, joint.z), new Vector3(centre.x, min.y, centre.z)],
    leftHand: [joint.clone().add(new Vector3(0.06 * k, 0, 0)), new Vector3(centre.x, min.y, centre.z)],
    rightHand: [joint.clone().add(new Vector3(-0.06 * k, 0, 0)), new Vector3(centre.x, min.y, centre.z)],
    back: [new Vector3(0, joint.y - 0.05 * k, -(seen.capsule?.radius ?? 0.15) * 0.75), new Vector3(centre.x, centre.y, max.z)],
    leftFoot: [joint, centre],
    rightFoot: [joint, centre],
  };
  const [where, grip] = anchors[spec.socket];
  const [x, y, z] = (spec.turn ?? [0, 0, 0]).map((degrees) => (degrees * Math.PI) / 180) as [number, number, number];
  // Held things point forward from the fist, as a sword or a torch is held; the rest keep their own way up.
  const held = spec.socket === "leftHand" || spec.socket === "rightHand";
  const turn = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), held ? Math.PI / 2 : 0).multiply(new Quaternion().setFromEuler(new Euler(x, y, z, "XYZ")));
  const placed = new Matrix4()
    .compose(where.clone().add(new Vector3(...(spec.offset ?? [0, 0, 0]))), turn, new Vector3(scale, scale, scale))
    .multiply(new Matrix4().makeTranslation(grip.clone().negate()));
  const local = world[bone]!.clone().invert().multiply(placed);
  const tops = mergeGlb(character, item, spec.file);
  json.nodes!.push({ name: spec.name, matrix: local.toArray().map((value) => Math.round(value * 1e6) / 1e6), children: tops, extras: { tibumItem: spec.name } });
  (json.nodes![bone]!.children ??= []).push(json.nodes!.length - 1);
  return { size: Math.round(longest * scale * 100) / 100 };
}

/** A made character from `recipe`, prepared and with Tibum's clips, its items hung back on. */
async function build(recipe: Recipe, name: string, root: string, items: Item[]): Promise<{ glb: Glb; lost: string[] }> {
  const glb = makeCharacter(recipe);
  prepare(glb, name, recipe["body.height"]);
  giveOwnClips(glb, name, {});
  keep(glb, "tibumRecipe", recipe);
  const lost: string[] = [];
  const kept: Item[] = [];
  for (const item of items) {
    const bytes = await readFile(path.resolve(root, item.file)).catch(() => undefined);
    if (!bytes) {
      lost.push(item.name);
      continue;
    }
    hang(glb, readGlb(bytes, item.file), item);
    kept.push(item);
  }
  if (kept.length) keep(glb, "tibumItems", kept);
  return { glb, lost };
}

const triple = (what: string) => Type.Array(Type.Number(), { minItems: 3, maxItems: 3, description: what });

export function wardrobeEntries({ open, lock }: { open: (cwd: string | undefined, given: string) => Promise<{ root: string; file: string; name: string; glb: Glb }>; lock: <T>(key: string, run: () => Promise<T>) => Promise<T> }) {
  const listed = () =>
    Object.entries(SLOTS)
      .map(([name, slot]) => `${name}: ${"options" in slot ? slot.options.join(" | ") : "color" in slot ? "a colour" : `${slot.range[0]}–${slot.range[1]}`} (${slot.default}). ${slot.about}.`)
      .join("\n");
  const made = (name: string, recipe: Recipe, clips: string[], lost: string[]) =>
    [
      `${name}: a ${recipe["body.height"]} m character with ${describeRecipe(recipe)}.`,
      `Clips: ${clips.join(", ")}.`,
      ...(lost.length ? [`${lost.join(", ")} came off: ${lost.length === 1 ? "its file is" : "their files are"} gone.`] : []),
      `Change any part: omg character edit ${name} --set hair.style=bun (omg character parts lists them); hang things on it: omg character attach ${name} <item.glb> --socket rightHand; look: omg model look ${name}.`,
    ].join("\n");
  const changesInput = {
    preset: Type.Optional(Type.String({ minLength: 1, maxLength: 40, description: `Start from a preset: ${Object.keys(PRESETS).join(", ")}` })),
    set: Type.Optional(Type.Array(Type.String({ minLength: 3, maxLength: 120 }), { maxItems: 40, description: "Parts to set, each part=value, like hair.color=red or top.style=hoodie" })),
    surprise: Type.Optional(Type.Integer({ minimum: 0, maximum: 2 ** 31, description: "Start from a random character, the same for the same number" })),
  };
  const base = (input: { preset?: string; surprise?: number }, current: Partial<Recipe>): Partial<Recipe> => {
    if (input.preset && input.surprise !== undefined) throw new EngineError("invalid_input", "Give --preset or --surprise, not both.");
    if (input.preset) {
      const preset = PRESETS[input.preset];
      if (!preset) throw new EngineError("invalid_input", `There is no preset ${input.preset}; there are ${Object.keys(PRESETS).join(", ")}.`);
      return { ...DEFAULT_RECIPE, ...preset };
    }
    return input.surprise !== undefined ? surprise(input.surprise) : current;
  };

  return [
    defineEntry({
      name: "character_parts",
      command: ["character", "parts"],
      summary: "List the parts a made character has, their styles and colours, and the presets",
      description: "Everything omg character make and omg character edit take: each part (body, face, hair, clothes, accessories) with its styles or a colour, its default, the named colours and the presets.",
      risk: "read",
      scope: "global",
      input: Type.Object({}),
      async run() {
        return {
          text: [listed(), `Colours: ${Object.keys(COLORS).join(", ")}, or #rrggbb.`, `Presets: ${Object.keys(PRESETS).join(", ")}.`, `Sockets for items: ${SOCKETS.join(", ")}.`].join("\n"),
          data: { slots: SLOTS, colors: COLORS, presets: PRESETS, sockets: SOCKETS },
        };
      },
    }),
    defineEntry({
      name: "character_make",
      command: ["character", "make"],
      summary: "Make a character from parts: body, face, hair, clothes, accessories",
      description: [
        "Makes a stylized character on Tibum's skeleton, with Tibum's clips, from a recipe: a preset or a random one to start from, then any parts set (omg character parts lists them).",
        "It is ready for a game: prepared, 1.7 m unless body.height says, facing +Z. Its recipe stays in the .glb, so omg character edit changes it later.",
        "Writes .tibum/media/<name>.glb unless --to.",
      ].join(" "),
      risk: "write",
      scope: "project",
      positional: ["name"],
      input: Type.Object({
        name: Type.String({ minLength: 1, maxLength: 80, pattern: "^[\\w][\\w .-]*$", description: "Its name, which names the file" }),
        ...changesInput,
        to: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "Write the .glb here" })),
      }),
      async run(input, context) {
        const root = await projectRoot(context.cwd ?? process.cwd());
        const out = input.to ? path.resolve(root, input.to) : path.join(root, ".tibum", "media", `${input.name}.glb`);
        if (!/\.glb$/i.test(out)) throw new EngineError("invalid_input", `${input.to} isn't a .glb.`);
        const shown = relative(root, out);
        return lock(out, async () => {
          const existing = await readFile(out).catch(() => undefined);
          if (existing && !recipeOf(readGlb(existing, shown))) throw new EngineError("invalid_input", `${shown} is there and wasn't made by omg character make: give another name or --to.`);
          const recipe = changeRecipe(base(input, {}), input.set ?? []);
          const { glb } = await build(recipe, shown, root, []);
          await writeAtomicAsync(out, writeGlb(glb));
          const clips = (glb.json.animations ?? []).map((clip) => clip.name!);
          return { text: made(shown, recipe, clips, []), data: { model: shown, recipe, clips }, files: [out] };
        });
      },
    }),
    defineEntry({
      name: "character_edit",
      command: ["character", "edit"],
      summary: "Change parts of a made character: hair, face, clothes, colours, accessories",
      description: "Changes the parts given (part=value, as omg character parts lists them) of a character omg character make made, or starts it again from a preset or a random one, and makes it anew with its items still on. Other characters change with omg model edit and omg character attach.",
      risk: "write",
      scope: "project",
      positional: ["model"],
      input: Type.Object({ model: Type.String({ minLength: 1, maxLength: 1000, description: "The character's .glb" }), ...changesInput }),
      async run(input, context) {
        const { root, file, name, glb } = await open(context.cwd, input.model);
        return lock(file, async () => {
          const before = recipeOf(glb);
          if (!before) throw new EngineError("invalid_input", `${name} wasn't made by omg character make: change its colours with omg model edit and hang things on it with omg character attach.`);
          if (!input.set?.length && !input.preset && input.surprise === undefined) throw new EngineError("invalid_input", "Say what to change: --set part=value, --preset or --surprise.");
          const recipe = changeRecipe(base(input, before), input.set ?? []);
          const { glb: next, lost } = await build(recipe, name, root, itemsOf(glb));
          await writeAtomicAsync(file, writeGlb(next));
          const changed = (Object.keys(recipe) as (keyof Recipe)[]).filter((part) => recipe[part] !== before[part]).map((part) => `${part} ${before[part]} → ${recipe[part]}`);
          const clips = (next.json.animations ?? []).map((clip) => clip.name!);
          return {
            text: [changed.length ? `Changed ${changed.join(", ")}.` : "Nothing changed: those parts were already so.", made(name, recipe, clips, lost)].join("\n"),
            data: { model: name, recipe, changed, lost },
            files: [file],
          };
        });
      },
    }),
    defineEntry({
      name: "character_attach",
      command: ["character", "attach"],
      summary: "Hang an item (any .glb) on a character's hand, head, back or foot",
      description: [
        "Puts a model on a prepared character's socket, where it moves with it: a sword or a torch points forward from the fist (its bottom in the hand), a hat sits on the head, a backpack or wings sit behind.",
        "--size sets its longest side in metres; --offset (metres) and --turn (degrees) move it from there. Look with omg model look and adjust. Attaching a name again replaces that item.",
      ].join(" "),
      risk: "write",
      scope: "project",
      positional: ["model", "item"],
      input: Type.Object({
        model: Type.String({ minLength: 1, maxLength: 1000, description: "The character's .glb" }),
        item: Type.String({ minLength: 1, maxLength: 1000, description: "The item's .glb" }),
        socket: Type.Union(SOCKETS.map((socket) => Type.Literal(socket)), { description: `Where: ${SOCKETS.join(", ")}` }),
        name: Type.Optional(Type.String({ minLength: 1, maxLength: 80, description: "The item's name on the character; the file's name when left out" })),
        size: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 20, description: "Its longest side in metres" })),
        offset: Type.Optional(triple("Move it by x, y, z metres (x is the character's left, z its front)")),
        turn: Type.Optional(triple("Turn it by x, y, z degrees")),
      }),
      async run(input, context) {
        const { root, file, name, glb } = await open(context.cwd, input.model);
        const itemFile = path.resolve(root, input.item);
        const itemName = relative(root, itemFile);
        if (!/\.glb$/i.test(itemFile)) throw new EngineError("invalid_input", `${input.item} isn't a .glb: omg model import makes one.`);
        if (itemFile === file) throw new EngineError("invalid_input", "A character can't hold itself.");
        const bytes = await readFile(itemFile).catch((cause: NodeJS.ErrnoException) => {
          throw cause.code === "ENOENT" ? new EngineError("not_found", `There is no ${input.item}.`) : cause;
        });
        const item: Item = {
          name: input.name ?? path.basename(itemFile, path.extname(itemFile)),
          file: itemName,
          socket: input.socket,
          ...(input.offset ? { offset: input.offset as [number, number, number] } : {}),
          ...(input.turn ? { turn: input.turn as [number, number, number] } : {}),
          ...(input.size ? { size: input.size } : {}),
        };
        return lock(file, async () => {
          const items = itemsOf(glb);
          const replaced = items.some((each) => each.name === item.name);
          const recipe = recipeOf(glb);
          let target: Glb;
          let size: number;
          if (recipe) {
            // A made character is made again, so a replaced item leaves nothing behind.
            target = (await build(recipe, name, root, items.filter((each) => each.name !== item.name))).glb;
            size = hang(target, readGlb(bytes, itemName), item).size;
          } else {
            target = glb;
            if (replaced) unhang(target, item.name);
            size = hang(target, readGlb(bytes, itemName), item).size;
          }
          keep(target, "tibumItems", [...itemsOf(target).filter((each) => each.name !== item.name), item]);
          await writeAtomicAsync(file, writeGlb(target));
          return {
            text: `${item.name} (${itemName}, ${size} m) ${replaced ? "moved to" : "is on"} ${name}'s ${input.socket}. Move it with --offset and --turn; look: omg model look ${name}.`,
            data: { model: name, item, size },
            files: [file],
          };
        });
      },
    }),
    defineEntry({
      name: "character_detach",
      command: ["character", "detach"],
      summary: "Take an item off a character",
      description: "Removes an item omg character attach hung on a character, by its name.",
      risk: "write",
      scope: "project",
      positional: ["model", "name"],
      input: Type.Object({ model: Type.String({ minLength: 1, maxLength: 1000, description: "The character's .glb" }), name: Type.String({ minLength: 1, maxLength: 80, description: "The item's name" }) }),
      async run(input, context) {
        const { file, name, glb } = await open(context.cwd, input.model);
        return lock(file, async () => {
          const items = itemsOf(glb);
          if (!items.some((item) => item.name === input.name)) throw new EngineError("not_found", `${name} has no item ${input.name}${items.length ? `; it has ${items.map((item) => item.name).join(", ")}` : ""}.`);
          unhang(glb, input.name);
          keep(glb, "tibumItems", items.filter((item) => item.name !== input.name));
          await writeAtomicAsync(file, writeGlb(glb));
          return { text: `${input.name} is off ${name}.`, data: { model: name, removed: input.name }, files: [file] };
        });
      },
    }),
  ];
}

/** Takes an item's node off its socket and drops what only it used. */
function unhang(glb: Glb, name: string): void {
  const nodes = glb.json.nodes ?? [];
  const index = nodes.findIndex((node) => node.extras?.tibumItem === name);
  if (index < 0) return;
  for (const node of nodes) if (node.children) node.children = node.children.filter((child) => child !== index);
  compactGlb(glb);
}
