// Items on a character (docs/decisions.md, "Items hang on sockets"): any .glb (a sword, a hat, a lantern) hung on a
// prepared character's socket, moving with every clip. The items stay listed in the .glb, to move or take off.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Euler } from "three/src/math/Euler.js";
import { Type } from "typebox";
import { defineEntry } from "../core/entry.ts";
import { EngineError } from "../core/errors.ts";
import { writeAtomicAsync } from "../core/stored.ts";
import { relative } from "../scene/module.ts";
import { compactGlb, type Glb, Matrix4, mergeGlb, Quaternion, readGlb, sceneBounds, Vector3, worldOf, writeGlb } from "./glb.ts";
import { inspect } from "./module.ts";

/** Where items hang. */
export const SOCKETS = ["head", "leftHand", "rightHand", "back", "leftFoot", "rightFoot"] as const;
type Socket = (typeof SOCKETS)[number];

/** An item on a character: kept in the .glb, so it can be moved or taken off. */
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

const itemsOf = (glb: Glb) => (glb.json.asset.extras?.tibumItems as Item[] | undefined) ?? [];
const keep = (glb: Glb, key: "tibumItems", value: unknown) => (glb.json.asset.extras = { ...glb.json.asset.extras, [key]: value });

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

const triple = (what: string) => Type.Array(Type.Number(), { minItems: 3, maxItems: 3, description: what });

export function wardrobeEntries({ open, lock }: { open: (cwd: string | undefined, given: string) => Promise<{ root: string; file: string; name: string; glb: Glb }>; lock: <T>(key: string, run: () => Promise<T>) => Promise<T> }) {
  return [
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
          if (replaced) unhang(glb, item.name);
          const { size } = hang(glb, readGlb(bytes, itemName), item);
          keep(glb, "tibumItems", [...items.filter((each) => each.name !== item.name), item]);
          await writeAtomicAsync(file, writeGlb(glb));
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
