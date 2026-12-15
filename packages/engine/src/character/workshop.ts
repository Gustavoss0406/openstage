// Models an agent builds and changes by saying what it wants (docs/decisions.md, "Agents build and change models"):
// a prop from named shapes, any model's card (its parts, materials and size), and changes by part name — paint,
// finish, remove, rename, resize, turn. A built model keeps its parts in the .glb, so it can be read back and rebuilt.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Type } from "typebox";
import { defineEntry } from "../core/entry.ts";
import { EngineError } from "../core/errors.ts";
import { writeAtomicAsync } from "../core/stored.ts";
import { projectRoot } from "../project/paths.ts";
import { relative } from "../scene/module.ts";
import { compactGlb, type Glb, type Gltf, Matrix4, mergeGlb, Quaternion, readGlb, sceneBounds, Vector3, writeGlb } from "./glb.ts";
import { colorOf, COLORS } from "./maker.ts";
import { at, blob, box, Builder, ring, type Shape, tube } from "./shapes.ts";

export const SHAPES = ["box", "rounded", "sphere", "cylinder", "cone", "capsule", "torus", "wedge"] as const;
const FINISHES = { matte: { roughness: 0.9, metalness: 0 }, satin: { roughness: 0.55, metalness: 0 }, glossy: { roughness: 0.2, metalness: 0 }, metal: { roughness: 0.35, metalness: 0.65 } } as const;
type Finish = keyof typeof FINISHES;

export interface Part {
  name?: string;
  shape: (typeof SHAPES)[number];
  /** Its full width, height and depth in metres (a torus: across, thickness, across). */
  size: [number, number, number];
  /** Where its centre is. */
  at?: [number, number, number];
  /** Degrees about X, then Y, then Z. */
  turn?: [number, number, number];
  color: string;
  finish?: Finish;
  /** How much it glows in its colour, 0–1. */
  glow?: number;
}

const triple = (what: string) => Type.Array(Type.Number({ minimum: -1000, maximum: 1000 }), { minItems: 3, maxItems: 3, description: what });
const PART = Type.Object({
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 60, description: "Its name, which games and omg model edit find it by" })),
  shape: Type.Union(SHAPES.map((shape) => Type.Literal(shape)), { description: SHAPES.join(", ") }),
  size: triple("Width, height, depth in metres"),
  at: Type.Optional(triple("Its centre: x (left), y (up), z (front)")),
  turn: Type.Optional(triple("Degrees about x, y, z")),
  color: Type.String({ minLength: 1, maxLength: 20, description: "#rrggbb or a named colour" }),
  finish: Type.Optional(Type.Union(Object.keys(FINISHES).map((finish) => Type.Literal(finish)), { description: Object.keys(FINISHES).join(", ") })),
  glow: Type.Optional(Type.Number({ minimum: 0, maximum: 1, description: "How much it glows, 0–1" })),
});

function shapeOf(part: Part): Shape {
  const [x, y, z] = part.size.map((value) => Math.max(value, 1e-4) / 2) as [number, number, number];
  switch (part.shape) {
    case "box":
      return box(x, y, z);
    case "wedge":
      return box(x, y, z, 1);
    case "rounded":
      return blob(x, y, z, { round: 0.3 });
    case "sphere":
      return blob(x, y, z);
    case "capsule":
      return blob(x, y, z, { round: 0.55, roundSides: 1 });
    case "cylinder":
    case "cone": {
      // Tubes stand on their base; parts are placed by their centre.
      const made = tube(x, part.shape === "cone" ? 0 : x, 2 * y, { depth: z / x, segments: 24 });
      return { ...made, positions: made.positions.map((value, index) => (index % 3 === 1 ? value - y : value)) };
    }
    case "torus": {
      const thickness = Math.min(y * 2, x);
      return ring(x - thickness / 2, thickness, { segments: 32, sides: 12 });
    }
  }
}

/** A model from parts: a node per part, named, on a common scene. */
export function buildModel(parts: Part[]): Glb {
  const glb: Glb = { json: { asset: { version: "2.0", generator: "Tibum" }, scene: 0, scenes: [{ nodes: [] }], nodes: [] }, bin: new Uint8Array(0) };
  const names = new Set<string>();
  parts.forEach((part, index) => {
    const color = colorOf(part.color);
    if (!color) throw new EngineError("invalid_input", `${part.name ?? `Part ${index + 1}`}'s colour is #rrggbb or one of ${Object.keys(COLORS).join(", ")}; not ${part.color}.`);
    let name = part.name ?? `${part.shape} ${index + 1}`;
    for (let n = 2; names.has(name); n++) name = `${part.name ?? part.shape} ${n}`;
    names.add(name);
    const finish = FINISHES[part.finish ?? "satin"];
    const piece = new Builder();
    piece.add(shapeOf(part), { name, color, ...finish, ...(part.glow ? { glow: part.glow } : {}) });
    const one = piece.write(name);
    const node = one.json.nodes![0]!;
    const placed = at(part.at ?? [0, 0, 0], part.turn ?? [0, 0, 0]);
    node.matrix = placed.toArray().map((value) => Math.round(value * 1e6) / 1e6);
    glb.json.scenes![0]!.nodes!.push(...mergeGlb(glb, one, name));
  });
  return glb;
}

const hex = (color: number[]) =>
  `#${color
    .slice(0, 3)
    .map((value) => Math.round(Math.min(1, Math.max(0, value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)) * 255).toString(16).padStart(2, "0"))
    .join("")}`;
type Material = { name?: string; pbrMetallicRoughness?: { baseColorFactor?: number[]; metallicFactor?: number; roughnessFactor?: number; baseColorTexture?: unknown }; emissiveFactor?: number[] };
const materialsOf = (json: Gltf) => (json.materials as Material[] | undefined) ?? [];

/** What a model is made of: its size, its named parts and their materials, its clips. */
export function describeModel(glb: Glb) {
  const { json } = glb;
  const { min, max } = sceneBounds(glb);
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const size = [max.x - min.x, max.y - min.y, max.z - min.z].map(round);
  const parts = (json.nodes ?? []).flatMap((node, index) => {
    if (node.mesh === undefined) return [];
    const primitives = json.meshes?.[node.mesh]?.primitives ?? [];
    const triangles = primitives.reduce((sum, primitive) => sum + (primitive.indices !== undefined ? json.accessors![primitive.indices]!.count : json.accessors![primitive.attributes.POSITION!]!.count) / 3, 0);
    return [{ name: node.name ?? `node ${index}`, materials: [...new Set(primitives.map((primitive) => (primitive as { material?: number }).material).filter((material) => material !== undefined).map((material) => materialsOf(json)[material!]?.name ?? `material ${material}`))], triangles: Math.round(triangles) }];
  });
  const materials = materialsOf(json).map((material, index) => {
    const pbr = material.pbrMetallicRoughness ?? {};
    return {
      name: material.name ?? `material ${index}`,
      color: hex(pbr.baseColorFactor ?? [1, 1, 1]),
      ...(pbr.baseColorTexture ? { textured: true } : {}),
      finish: (pbr.metallicFactor ?? 1) > 0.5 ? "metal" : (pbr.roughnessFactor ?? 1) < 0.35 ? "glossy" : (pbr.roughnessFactor ?? 1) > 0.8 ? "matte" : "satin",
      ...(material.emissiveFactor?.some((value) => value > 0.01) ? { glows: true } : {}),
    };
  });
  return {
    size,
    bottom: round(min.y),
    centre: [round((min.x + max.x) / 2), round((min.y + max.y) / 2), round((min.z + max.z) / 2)],
    parts,
    materials,
    clips: (json.animations ?? []).map((clip, index) => clip.name ?? `clip ${index + 1}`),
    skinned: Boolean(json.skins?.length),
    character: Boolean(json.asset.extras?.tibumCharacter),
    built: Boolean(json.asset.extras?.tibumBuild),
    made: Boolean(json.asset.extras?.tibumRecipe),
  };
}

/** The materials `target` names: a material by name, or every material of a part (a node) by its name, made its own. */
function materialsFor(glb: Glb, target: string): Material[] {
  const { json } = glb;
  const materials = (json.materials ??= []) as Material[];
  const byName = materials.filter((material) => material.name === target);
  if (byName.length) return byName;
  const node = (json.nodes ?? []).find((each) => each.name === target && each.mesh !== undefined);
  if (!node) throw new EngineError("not_found", `The model has no part or material ${target}: omg model check lists them.`);
  const mine: Material[] = [];
  for (const primitive of json.meshes![node.mesh!]!.primitives as { material?: number }[]) {
    const own = structuredClone(primitive.material !== undefined ? materials[primitive.material]! : {}) as Material;
    own.name = target;
    materials.push(own);
    primitive.material = materials.length - 1;
    mine.push(own);
  }
  return mine;
}

/** The `name=value` pairs of a flag. */
const pairs = (values: string[] | undefined, flag: string) =>
  (values ?? []).map((value) => {
    const split = value.lastIndexOf("=");
    if (split < 1) throw new EngineError("invalid_input", `Give --${flag} as part=value; not ${value}.`);
    return [value.slice(0, split).trim(), value.slice(split + 1).trim()] as const;
  });

export function workshopEntries({ open, lock }: { open: (cwd: string | undefined, given: string) => Promise<{ root: string; file: string; name: string; glb: Glb }>; lock: <T>(key: string, run: () => Promise<T>) => Promise<T> }) {
  const card = (name: string, glb: Glb) => {
    const seen = describeModel(glb);
    const text = [
      `${name}: ${seen.size.join(" × ")} m (wide, tall, deep), its bottom at y ${seen.bottom}${seen.character ? "; a character (omg character check)" : seen.skinned ? "; skinned" : ""}.`,
      `Parts: ${seen.parts.map((part) => `${part.name} (${part.materials.join(", ") || "no material"}, ${part.triangles} triangles)`).join(", ") || "none"}.`,
      `Materials: ${seen.materials.map((material) => `${material.name} ${material.color} ${material.finish}${material.textured ? " textured" : ""}${material.glows ? " glowing" : ""}`).join(", ") || "none"}.`,
      ...(seen.clips.length ? [`Clips: ${seen.clips.join(", ")}.`] : []),
      `Change it: omg model edit ${name} --paint <part or material>=<colour>, --finish, --remove, --rename, --height, --turn.`,
    ].join("\n");
    return { text, data: { model: name, ...seen } };
  };
  return [
    defineEntry({
      name: "model_build",
      command: ["model", "build"],
      summary: "Build a model from named shapes: a prop, a building, a vehicle, a weapon",
      description: [
        `Builds a .glb from parts, each a shape (${SHAPES.join(", ")}) with its size in metres, centre, turn, colour, finish (${Object.keys(FINISHES).join(", ")}) and glow. Y is up, the model's front is +Z; put its bottom at y 0 to stand it on the ground.`,
        "Each part is a node named as given, so a game finds it (the lamp's \"bulb\") and omg model edit changes it. The parts stay in the .glb: omg model check reads them back, to build it again changed.",
        "Writes .tibum/media/<name>.glb unless --to.",
      ].join(" "),
      risk: "write",
      scope: "project",
      positional: ["name"],
      input: Type.Object({
        name: Type.String({ minLength: 1, maxLength: 80, pattern: "^[\\w][\\w .-]*$", description: "Its name, which names the file" }),
        parts: Type.Array(PART, { minItems: 1, maxItems: 400, description: "The parts, as JSON" }),
        to: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "Write the .glb here" })),
      }),
      async run(input, context) {
        const root = await projectRoot(context.cwd ?? process.cwd());
        const out = input.to ? path.resolve(root, input.to) : path.join(root, ".tibum", "media", `${input.name}.glb`);
        if (!/\.glb$/i.test(out)) throw new EngineError("invalid_input", `${input.to} isn't a .glb.`);
        const shown = relative(root, out);
        return lock(out, async () => {
          const existing = await readFile(out).catch(() => undefined);
          if (existing && !readGlb(existing, shown).json.asset.extras?.tibumBuild) throw new EngineError("invalid_input", `${shown} is there and wasn't built by omg model build: give another name or --to.`);
          const parts = input.parts as unknown as Part[];
          const glb = buildModel(parts);
          glb.json.asset.extras = { tibumBuild: { parts } };
          await writeAtomicAsync(out, writeGlb(glb));
          const { text, data } = card(shown, glb);
          return { text: `${text}\nLook: omg model look ${shown}; place it: omg scene add ${shown}.`, data, files: [out] };
        });
      },
    }),
    defineEntry({
      name: "model_check",
      command: ["model", "check"],
      summary: "Say what a model is made of: its size, parts, materials and clips",
      description: "Reads any .glb's card: its size in metres and where its bottom is, each part (node) with its materials and triangles, each material's colour and finish, its clips, and, for one omg model build made, the parts it was built from.",
      risk: "read",
      scope: "project",
      positional: ["model"],
      input: Type.Object({ model: Type.String({ minLength: 1, maxLength: 1000, description: "The .glb" }) }),
      async run(input, context) {
        const { name, glb } = await open(context.cwd, input.model);
        const { text, data } = card(name, glb);
        const build = glb.json.asset.extras?.tibumBuild as { parts: Part[] } | undefined;
        return { text: build ? `${text}\nBuilt from ${build.parts.length} parts: omg model build ${name.replace(/^\.tibum\/media\/|\.glb$/g, "")} --parts '${JSON.stringify(build.parts)}' builds it again.` : text, data: { ...data, ...(build ? { build } : {}) } };
      },
    }),
    defineEntry({
      name: "model_edit",
      command: ["model", "edit"],
      summary: "Change a model by its parts: paint, finish, remove, rename, resize, turn",
      description: [
        "Changes any .glb by the names omg model check lists. --paint part=colour and --finish part=matte|satin|glossy|metal|glow take a part (its materials become its own) or a material.",
        "--remove part takes a part off with everything under it; --rename old=new; --height sets its height in metres; --turn turns it about Y in degrees. After resizing or turning it stands on the ground, centred.",
      ].join(" "),
      risk: "write",
      scope: "project",
      positional: ["model"],
      input: Type.Object({
        model: Type.String({ minLength: 1, maxLength: 1000, description: "The .glb" }),
        paint: Type.Optional(Type.Array(Type.String({ minLength: 3, maxLength: 140 }), { maxItems: 60, description: "part=colour" })),
        finish: Type.Optional(Type.Array(Type.String({ minLength: 3, maxLength: 140 }), { maxItems: 60, description: "part=matte|satin|glossy|metal|glow" })),
        remove: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 60, description: "Parts to take off" })),
        rename: Type.Optional(Type.Array(Type.String({ minLength: 3, maxLength: 250 }), { maxItems: 60, description: "old=new" })),
        height: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 1000, description: "Its height in metres" })),
        turn: Type.Optional(Type.Number({ minimum: -360, maximum: 360, description: "Degrees to turn it about Y" })),
      }),
      async run(input, context) {
        const { file, name, glb } = await open(context.cwd, input.model);
        const { json } = glb;
        const done: string[] = [];
        if (json.asset.extras?.tibumCharacter && (input.height !== undefined || input.turn !== undefined)) throw new EngineError("invalid_input", `${name} is a character: omg character prepare --height sizes it, and it always faces +Z.`);
        return lock(file, async () => {
          for (const [target, value] of pairs(input.paint, "paint")) {
            const color = colorOf(value);
            if (!color) throw new EngineError("invalid_input", `${value} isn't a colour: #rrggbb or one of ${Object.keys(COLORS).join(", ")}.`);
            for (const material of materialsFor(glb, target)) {
              const pbr = (material.pbrMetallicRoughness ??= {});
              pbr.baseColorFactor = [...color.map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)), pbr.baseColorFactor?.[3] ?? 1];
              if (material.emissiveFactor?.some((channel) => channel > 0)) material.emissiveFactor = pbr.baseColorFactor.slice(0, 3);
            }
            done.push(`painted ${target} ${value}`);
          }
          for (const [target, value] of pairs(input.finish, "finish")) {
            if (value !== "glow" && !(value in FINISHES)) throw new EngineError("invalid_input", `A finish is ${[...Object.keys(FINISHES), "glow"].join(", ")}; not ${value}.`);
            for (const material of materialsFor(glb, target)) {
              const pbr = (material.pbrMetallicRoughness ??= {});
              if (value === "glow") material.emissiveFactor = (pbr.baseColorFactor ?? [1, 1, 1]).slice(0, 3);
              else Object.assign(pbr, { roughnessFactor: FINISHES[value as Finish].roughness, metallicFactor: FINISHES[value as Finish].metalness });
            }
            done.push(`${target} ${value}`);
          }
          for (const [from, to] of pairs(input.rename, "rename")) {
            const node = (json.nodes ?? []).find((each) => each.name === from);
            if (!node) throw new EngineError("not_found", `The model has no part ${from}.`);
            node.name = to;
            done.push(`renamed ${from} ${to}`);
          }
          if (input.remove?.length) {
            for (const target of input.remove) {
              const index = (json.nodes ?? []).findIndex((each) => each.name === target);
              if (index < 0) throw new EngineError("not_found", `The model has no part ${target}: omg model check lists them.`);
              for (const node of json.nodes!) if (node.children) node.children = node.children.filter((child) => child !== index);
              for (const scene of json.scenes ?? []) if (scene.nodes) scene.nodes = scene.nodes.filter((node) => node !== index);
              done.push(`removed ${target}`);
            }
            compactGlb(glb);
          }
          if (input.height !== undefined || input.turn !== undefined) {
            // One node above everything holds the change, so the parts stay as they were.
            const scene = json.scenes![json.scene ?? 0]!;
            json.nodes!.push({ name: "tibum_model", children: scene.nodes ?? [] });
            scene.nodes = [json.nodes!.length - 1];
            const top = json.nodes!.at(-1)!;
            const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), ((input.turn ?? 0) * Math.PI) / 180);
            top.matrix = new Matrix4().makeRotationFromQuaternion(turn).toArray();
            const { min, max } = sceneBounds(glb);
            const scale = input.height !== undefined ? input.height / Math.max(max.y - min.y, 1e-9) : 1;
            const shift = new Vector3(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2).multiplyScalar(scale);
            top.matrix = new Matrix4()
              .compose(shift, new Quaternion(), new Vector3(scale, scale, scale))
              .multiply(new Matrix4().makeRotationFromQuaternion(turn))
              .toArray()
              .map((value) => Math.round(value * 1e6) / 1e6);
            if (input.height !== undefined) done.push(`${input.height} m tall`);
            if (input.turn) done.push(`turned ${input.turn}°`);
          }
          if (!done.length) throw new EngineError("invalid_input", "Say what to change: --paint, --finish, --remove, --rename, --height or --turn.");
          // A built model's parts no longer say what it is.
          if (json.asset.extras?.tibumBuild) json.asset.extras = { ...json.asset.extras, tibumBuild: undefined };
          await writeAtomicAsync(file, writeGlb(glb));
          const { text, data } = card(name, glb);
          return { text: `Changed ${name}: ${done.join(", ")}.\n${text}`, data: { ...data, changed: done }, files: [file] };
        });
      },
    }),
  ];
}
