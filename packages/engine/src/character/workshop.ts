// Models an agent adapts (docs/decisions.md, "Agents adapt the models they find"): any model's card (its parts,
// materials and size) and changes by part name, so a model found in a library is made the person's own: paint,
// finish, remove, rename, resize, turn.
import { setImmediate as breathe } from "node:timers/promises";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { Type } from "typebox";
import { defineEntry } from "../core/entry.ts";
import { EngineError } from "../core/errors.ts";
import { writeAtomicAsync } from "../core/stored.ts";
import { addAccessors, compactGlb, type Glb, type Gltf, Matrix4, Quaternion, readAccessor, sceneBounds, Vector3, writeGlb } from "./glb.ts";

const FINISHES = { matte: { roughness: 0.9, metalness: 0 }, satin: { roughness: 0.55, metalness: 0 }, glossy: { roughness: 0.2, metalness: 0 }, metal: { roughness: 0.35, metalness: 0.65 } } as const;
type Finish = keyof typeof FINISHES;
/** #rrggbb as sRGB 0–1. */
const colorOf = (value: string) => (/^#[\da-f]{6}$/i.test(value) ? [1, 3, 5].map((at) => Number.parseInt(value.slice(at, at + 2), 16) / 255) : undefined);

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

/**
 * Stands a model on the ground at the origin, turned by `turn` degrees and `height` metres tall when given: one node
 * above everything holds the change, so the parts stay as they were.
 */
export function settle(glb: Glb, { height, turn = 0 }: { height?: number; turn?: number } = {}): void {
  const { json } = glb;
  const scene = json.scenes![json.scene ?? 0]!;
  json.nodes = [...(json.nodes ?? []), { name: "tibum_model", children: scene.nodes ?? [] }];
  scene.nodes = [json.nodes.length - 1];
  const top = json.nodes.at(-1)!;
  const turning = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (turn * Math.PI) / 180);
  top.matrix = new Matrix4().makeRotationFromQuaternion(turning).toArray();
  const { min, max } = sceneBounds(glb);
  const scale = height !== undefined ? height / Math.max(max.y - min.y, 1e-9) : 1;
  const shift = new Vector3(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2).multiplyScalar(scale);
  top.matrix = new Matrix4()
    .compose(shift, new Quaternion(), new Vector3(scale, scale, scale))
    .multiply(new Matrix4().makeRotationFromQuaternion(turning))
    .toArray()
    .map((value) => Math.round(value * 1e6) / 1e6);
}

/** All the triangles a model draws (a mesh placed twice counts twice). */
export const trianglesOf = (glb: Glb) => describeModel(glb).parts.reduce((sum, part) => sum + part.triangles, 0);

/**
 * Takes a model down to about `target` triangles: each mesh by the same share, collapsing the edges that change
 * its shape least (meshoptimizer), keeping its seams, so textures, skins and morphs still fit. The vertices stay.
 * A mesh made of many small cards (leaves, grass, hair) loses them whole instead of getting simpler: one that would
 * lose a fifth of its surface is left as it was, and named.
 * The engine answers everyone else between meshes: a detailed car takes seconds.
 */
export async function simplify(glb: Glb, target: number): Promise<{ from: number; to: number; kept: string[] }> {
  const { json } = glb;
  const packed = (json.extensionsRequired as string[] | undefined)?.find((name) => /draco|meshopt|quantization/i.test(name));
  if (packed) throw new EngineError("invalid_input", `The model's meshes are packed (${packed}); OpenStage can't reduce them.`);
  const from = trianglesOf(glb);
  if (from <= target) return { from, to: from, kept: [] };
  await MeshoptSimplifier.ready;
  const share = target / from;
  const kept: string[] = [];
  const reduced: { primitive: { indices?: number }; indices: Uint16Array | Uint32Array }[] = [];
  const area = (positions: Float32Array, indices: Uint32Array) => {
    let sum = 0;
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
    for (let at = 0; at < indices.length; at += 3) {
      a.fromArray(positions, indices[at]! * 3);
      b.fromArray(positions, indices[at + 1]! * 3).sub(a);
      c.fromArray(positions, indices[at + 2]! * 3).sub(a);
      sum += b.cross(c).length() / 2;
    }
    return sum;
  };
  for (const [index, mesh] of (json.meshes ?? []).entries())
    for (const primitive of mesh.primitives as { attributes: Record<string, number>; indices?: number; mode?: number }[]) {
      if ((primitive.mode ?? 4) !== 4 || primitive.attributes.POSITION === undefined) continue;
      const positions = readAccessor(glb, primitive.attributes.POSITION);
      const indices = primitive.indices !== undefined ? Uint32Array.from(readAccessor(glb, primitive.indices)) : Uint32Array.from({ length: positions.length / 3 }, (_, at) => at);
      const goal = Math.max(3, Math.floor((indices.length * share) / 3) * 3);
      if (goal >= indices.length) continue;
      await breathe();
      // The error allowed is a share of the mesh's size: far enough to reach the budget, short of turning it to mush.
      const [fewer] = MeshoptSimplifier.simplify(indices, positions, 3, goal, 0.08);
      if (!fewer.length || area(positions, fewer) < 0.8 * area(positions, indices)) {
        kept.push((mesh as { name?: string }).name ?? `mesh ${index}`);
        continue;
      }
      reduced.push({ primitive, indices: positions.length / 3 <= 65536 ? Uint16Array.from(fewer) : fewer });
    }
  const added = addAccessors(glb, reduced.map(({ indices }) => indices), "SCALAR");
  for (const [index, { primitive }] of reduced.entries()) primitive.indices = added[index]!;
  compactGlb(glb);
  return { from, to: trianglesOf(glb), kept: [...new Set(kept)] };
}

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
      name: "model_check",
      command: ["model", "check"],
      summary: "Say what a model is made of: its size, parts, materials and clips",
      description: "Reads any .glb's card: its size in metres and where its bottom is, each part (node) with its materials and triangles, each material's colour and finish, and its clips.",
      risk: "read",
      scope: "project",
      positional: ["model"],
      input: Type.Object({ model: Type.String({ minLength: 1, maxLength: 1000, description: "The .glb" }) }),
      async run(input, context) {
        const { name, glb } = await open(context.cwd, input.model);
        const { text, data } = card(name, glb);
        return { text, data };
      },
    }),
    defineEntry({
      name: "model_edit",
      command: ["model", "edit"],
      summary: "Change a model by its parts: paint, finish, remove, rename, resize, turn",
      description: [
        "Changes any .glb by the names omg model check lists. --paint part=colour and --finish part=matte|satin|glossy|metal|glow take a part (its materials become its own) or a material.",
        "--remove part takes a part off with everything under it; --rename old=new; --height sets its height in metres; --turn turns it about Y in degrees. After resizing or turning it stands on the ground, centred.",
        "--triangles takes it down to about that many triangles, for a model too heavy for the game (look at it after: a model reduced too far loses its shape).",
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
        triangles: Type.Optional(Type.Integer({ minimum: 100, maximum: 10_000_000, description: "Take it down to about this many triangles" })),
      }),
      async run(input, context) {
        const { file, name, glb } = await open(context.cwd, input.model);
        const { json } = glb;
        const done: string[] = [];
        if (json.asset.extras?.tibumCharacter && (input.height !== undefined || input.turn !== undefined)) throw new EngineError("invalid_input", `${name} is a character: omg character prepare --height sizes it, and it always faces +Z.`);
        return lock(file, async () => {
          for (const [target, value] of pairs(input.paint, "paint")) {
            const color = colorOf(value);
            if (!color) throw new EngineError("invalid_input", `${value} isn't a colour: give it as #rrggbb.`);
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
            settle(glb, input);
            if (input.height !== undefined) done.push(`${input.height} m tall`);
            if (input.turn) done.push(`turned ${input.turn}°`);
          }
          if (input.triangles !== undefined) {
            const { from, to, kept } = await simplify(glb, input.triangles);
            done.push(from === to ? `${from.toLocaleString("en")} triangles as before` : `${from.toLocaleString("en")} triangles down to ${to.toLocaleString("en")}`);
            if (kept.length) done.push(`${kept.join(", ")} left as ${kept.length === 1 ? "it was" : "they were"} (made of many small pieces, such as leaves, that reducing would thin out: find a lighter model for that)`);
          }
          if (!done.length) throw new EngineError("invalid_input", "Say what to change: --paint, --finish, --remove, --rename, --height, --turn or --triangles.");
          await writeAtomicAsync(file, writeGlb(glb));
          const { text, data } = card(name, glb);
          return { text: `Changed ${name}: ${done.join(", ")}.\n${text}`, data: { ...data, changed: done }, files: [file] };
        });
      },
    }),
  ];
}
