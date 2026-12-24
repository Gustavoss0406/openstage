// A .glb read into its glTF JSON and binary chunk, changed, and written back (glTF 2.0, "GLB File Format
// Specification"). Only what characters need: nodes and their rest transforms, float accessors, and appending data.
import { Matrix4 } from "three/src/math/Matrix4.js";
import { Quaternion } from "three/src/math/Quaternion.js";
import { Vector3 } from "three/src/math/Vector3.js";
import { EngineError } from "../core/errors.ts";

export interface GltfNode {
  name?: string;
  children?: number[];
  mesh?: number;
  skin?: number;
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  extras?: Record<string, unknown>;
}
export interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
  min?: number[];
  max?: number[];
}
export interface GltfAnimation {
  name?: string;
  extras?: Record<string, unknown>;
  channels: { sampler: number; target: { node?: number; path: string } }[];
  samplers: { input: number; output: number; interpolation?: string }[];
}
export interface Gltf {
  asset: { version: string; generator?: string; extras?: Record<string, unknown> };
  scene?: number;
  scenes?: { name?: string; nodes?: number[] }[];
  nodes?: GltfNode[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; mode?: number; targets?: Record<string, number>[] }[] }[];
  skins?: { joints: number[]; inverseBindMatrices?: number; skeleton?: number }[];
  animations?: GltfAnimation[];
  accessors?: GltfAccessor[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number }[];
  buffers?: { byteLength: number; uri?: string }[];
  extensions?: Record<string, unknown>;
  extensionsUsed?: string[];
  [key: string]: unknown;
}
export interface Glb {
  json: Gltf;
  bin: Uint8Array;
}

const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const SIZES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function readGlb(bytes: Uint8Array, name: string): Glb {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== MAGIC) throw new EngineError("invalid_input", `${name} isn't a .glb model.`);
  let json: Gltf | undefined;
  let bin = new Uint8Array(0);
  for (let at = 12; at + 8 <= bytes.byteLength; ) {
    const length = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    const chunk = bytes.subarray(at + 8, at + 8 + length);
    if (type === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(chunk)) as Gltf;
    else if (type === BIN_CHUNK) bin = chunk.slice();
    at += 8 + length;
  }
  if (!json) throw new EngineError("invalid_input", `${name} has no glTF JSON.`);
  if (json.buffers?.some((buffer, index) => index > 0 || buffer.uri !== undefined)) throw new EngineError("invalid_input", `${name} keeps data outside the .glb; export it as one .glb.`);
  return { json, bin };
}

export function writeGlb({ json, bin }: Glb): Uint8Array {
  if (bin.byteLength) json.buffers = [{ byteLength: bin.byteLength }];
  const pad = (length: number) => (4 - (length % 4)) % 4;
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = text.byteLength + pad(text.byteLength);
  const binLength = bin.byteLength + pad(bin.byteLength);
  const total = 12 + 8 + jsonLength + (bin.byteLength ? 8 + binLength : 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, JSON_CHUNK, true);
  out.set(text, 20);
  out.fill(0x20, 20 + text.byteLength, 20 + jsonLength);
  if (bin.byteLength) {
    view.setUint32(20 + jsonLength, binLength, true);
    view.setUint32(24 + jsonLength, BIN_CHUNK, true);
    out.set(bin, 28 + jsonLength);
  }
  return out;
}

/** An accessor's numbers as floats (normalized integers are turned into their -1..1 or 0..1 values). */
export function readAccessor({ json, bin }: Glb, index: number): Float32Array {
  const accessor = json.accessors?.[index];
  if (!accessor) throw new EngineError("invalid_input", `The model has no accessor ${index}.`);
  const size = SIZES[accessor.type] ?? 1;
  const out = new Float32Array(accessor.count * size);
  if (accessor.bufferView === undefined) return out;
  const bufferView = json.bufferViews![accessor.bufferView]!;
  const kinds: Record<number, [number, (view: DataView, at: number) => number, number]> = {
    5126: [4, (view, at) => view.getFloat32(at, true), 1],
    5120: [1, (view, at) => view.getInt8(at), 127],
    5121: [1, (view, at) => view.getUint8(at), 255],
    5122: [2, (view, at) => view.getInt16(at, true), 32767],
    5123: [2, (view, at) => view.getUint16(at, true), 65535],
    5125: [4, (view, at) => view.getUint32(at, true), 4294967295],
  };
  const kind = kinds[accessor.componentType];
  if (!kind) throw new EngineError("invalid_input", `The model keeps numbers of a kind characters don't use (${accessor.componentType}).`);
  const [bytes, get, max] = kind;
  const stride = bufferView.byteStride ?? bytes * size;
  const view = new DataView(bin.buffer, bin.byteOffset + (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0));
  for (let item = 0; item < accessor.count; item++)
    for (let part = 0; part < size; part++) {
      const value = get(view, item * stride + part * bytes);
      out[item * size + part] = accessor.normalized ? Math.max(value / max, -1) : value;
    }
  return out;
}

type Numbers = Float32Array | Uint16Array | Uint32Array;
const aligned = (length: number) => length + ((4 - (length % 4)) % 4);

/** Appends numbers as a new accessor (with min and max, which glTF asks of animation times and positions). */
export const addAccessor = (glb: Glb, data: Numbers, type: "SCALAR" | "VEC3" | "VEC4" | "MAT4"): number => addAccessors(glb, [data], type)[0]!;

/** `addAccessor` for many at once: the model's bytes are copied once, not once for each. */
export function addAccessors(glb: Glb, all: Numbers[], type: "SCALAR" | "VEC3" | "VEC4" | "MAT4"): number[] {
  const before = glb.bin;
  let end = before.byteLength;
  const starts = all.map((data) => {
    const start = aligned(end);
    end = start + data.byteLength;
    return start;
  });
  glb.bin = new Uint8Array(end);
  glb.bin.set(before);
  return all.map((data, index) => {
    glb.bin.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), starts[index]);
    return describeAccessor(glb, data, type, starts[index]!);
  });
}

function describeAccessor(glb: Glb, data: Numbers, type: "SCALAR" | "VEC3" | "VEC4" | "MAT4", start: number): number {
  const size = SIZES[type]!;
  const json = glb.json;
  json.bufferViews ??= [];
  json.accessors ??= [];
  json.bufferViews.push({ buffer: 0, byteOffset: start, byteLength: data.byteLength });
  const min = Array.from({ length: size }, () => Infinity);
  const max = Array.from({ length: size }, () => -Infinity);
  for (let at = 0; at < data.length; at++) {
    min[at % size] = Math.min(min[at % size]!, data[at]!);
    max[at % size] = Math.max(max[at % size]!, data[at]!);
  }
  json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: data instanceof Uint16Array ? 5123 : data instanceof Uint32Array ? 5125 : 5126, count: data.length / size, type, ...(type === "MAT4" ? {} : { min, max }) });
  return json.accessors.length - 1;
}

/** A node's rest transform. */
export function localOf(node: GltfNode) {
  const position = new Vector3();
  const rotation = new Quaternion();
  const scale = new Vector3(1, 1, 1);
  if (node.matrix) new Matrix4().fromArray(node.matrix).decompose(position, rotation, scale);
  else {
    if (node.translation) position.fromArray(node.translation);
    if (node.rotation) rotation.fromArray(node.rotation);
    if (node.scale) scale.fromArray(node.scale);
  }
  return { position, rotation, scale };
}

/** Each node's parent, or -1 for a root. */
export function parentsOf(json: Gltf): number[] {
  const parents = (json.nodes ?? []).map(() => -1);
  (json.nodes ?? []).forEach((node, index) => node.children?.forEach((child) => (parents[child] = index)));
  return parents;
}

/** Nodes in an order where each comes after its parent. */
export function topDown(json: Gltf): number[] {
  const parents = parentsOf(json);
  const order: number[] = [];
  const visit = (index: number) => {
    order.push(index);
    json.nodes![index]!.children?.forEach(visit);
  };
  parents.forEach((parent, index) => parent === -1 && visit(index));
  return order;
}

export { Matrix4, Quaternion, Vector3 };

type Json = Record<string, unknown>;

/** Every `{ index }` under a material's `…Texture` keys (core and extensions), to read or renumber. */
function textureRefs(value: unknown, found: Json[] = []): Json[] {
  if (!value || typeof value !== "object") return found;
  for (const [key, child] of Object.entries(value as Json)) {
    if (/texture$/i.test(key) && child && typeof child === "object" && typeof (child as Json).index === "number") found.push(child as Json);
    textureRefs(child, found);
  }
  return found;
}

/** A texture's image, core or from an extension (KHR_texture_basisu, EXT_texture_webp…). */
function imageRefs(texture: Json): Json[] {
  const holders = [texture, ...Object.values((texture.extensions as Json | undefined) ?? {})] as Json[];
  return holders.filter((holder) => typeof holder?.source === "number");
}

const list = (json: Gltf, key: string) => ((json[key] as Json[] | undefined) ??= []) as Json[];

/**
 * Appends `source`'s scene into `target`, unattached: its nodes, meshes, materials, textures and data, renumbered.
 * Returns its top nodes, for the caller to hang where it wants. Skins and clips are left out: an attached item is rigid.
 */
export function mergeGlb(target: Glb, source: Glb, name: string): number[] {
  const into = target.json;
  const from = source.json;
  const required = (from.extensionsRequired as string[] | undefined) ?? [];
  if (required.length) throw new EngineError("invalid_input", `${name} needs ${required.join(", ")}, which OpenStage can't merge: import it again (omg model import) to make a plain .glb.`);
  if ((from.images as Json[] | undefined)?.some((image) => typeof image.uri === "string" && !String(image.uri).startsWith("data:")))
    throw new EngineError("invalid_input", `${name} keeps its pictures in files beside it: omg model import ${name} puts them inside.`);
  const base = {
    bin: target.bin.byteLength + ((4 - (target.bin.byteLength % 4)) % 4),
    views: list(into, "bufferViews").length,
    accessors: list(into, "accessors").length,
    samplers: list(into, "samplers").length,
    images: list(into, "images").length,
    textures: list(into, "textures").length,
    materials: list(into, "materials").length,
    meshes: list(into, "meshes").length,
    nodes: list(into, "nodes").length,
  };
  const bin = new Uint8Array(base.bin + source.bin.byteLength);
  bin.set(target.bin);
  bin.set(source.bin, base.bin);
  target.bin = bin;
  const copy = <T>(value: T): T => structuredClone(value);
  for (const view of list(from, "bufferViews")) list(into, "bufferViews").push({ ...copy(view), buffer: 0, byteOffset: ((view.byteOffset as number | undefined) ?? 0) + base.bin });
  for (const accessor of list(from, "accessors")) {
    const next = copy(accessor);
    if (typeof next.bufferView === "number") next.bufferView += base.views;
    const sparse = next.sparse as { indices: Json; values: Json } | undefined;
    if (sparse) for (const part of [sparse.indices, sparse.values]) (part.bufferView as number) += base.views;
    list(into, "accessors").push(next);
  }
  for (const sampler of list(from, "samplers")) list(into, "samplers").push(copy(sampler));
  for (const image of list(from, "images")) {
    const next = copy(image);
    if (typeof next.bufferView === "number") next.bufferView += base.views;
    list(into, "images").push(next);
  }
  for (const texture of list(from, "textures")) {
    const next = copy(texture);
    if (typeof next.sampler === "number") next.sampler += base.samplers;
    for (const holder of imageRefs(next)) (holder.source as number) += base.images;
    list(into, "textures").push(next);
  }
  for (const material of list(from, "materials")) {
    const next = copy(material);
    for (const ref of textureRefs(next)) (ref.index as number) += base.textures;
    list(into, "materials").push(next);
  }
  for (const mesh of list(from, "meshes")) {
    const next = copy(mesh) as { primitives: { attributes: Record<string, number>; indices?: number; material?: number; targets?: Record<string, number>[] }[] };
    for (const primitive of next.primitives) {
      for (const key of Object.keys(primitive.attributes)) primitive.attributes[key]! += base.accessors;
      if (primitive.indices !== undefined) primitive.indices += base.accessors;
      if (primitive.material !== undefined) primitive.material += base.materials;
      for (const morph of primitive.targets ?? []) for (const key of Object.keys(morph)) morph[key]! += base.accessors;
    }
    list(into, "meshes").push(next as unknown as Json);
  }
  for (const node of list(from, "nodes")) {
    const next = copy(node) as GltfNode & Json;
    delete next.skin;
    delete next.camera;
    if (next.mesh !== undefined) next.mesh += base.meshes;
    if (next.children) next.children = next.children.map((child) => child + base.nodes);
    list(into, "nodes").push(next);
  }
  const used = new Set([...((into.extensionsUsed as string[] | undefined) ?? []), ...((from.extensionsUsed as string[] | undefined) ?? [])]);
  if (used.size) into.extensionsUsed = [...used];
  const scene = from.scenes?.[from.scene ?? 0];
  const tops = scene?.nodes ?? parentsOf(from).flatMap((parent, index) => (parent === -1 ? [index] : []));
  return tops.map((top) => top + base.nodes);
}

/**
 * Drops what nothing uses any more (nodes no scene reaches, then meshes, materials, textures, images, samplers,
 * accessors and their bytes), renumbering what's left. What `remove` and `detach` leave behind goes with it.
 */
export function compactGlb(glb: Glb): void {
  const json = glb.json;
  const nodes = list(json, "nodes") as (GltfNode & Json)[];
  const reached = new Set<number>();
  const reach = (index: number) => {
    if (reached.has(index) || !nodes[index]) return;
    reached.add(index);
    nodes[index]!.children?.forEach(reach);
  };
  for (const scene of json.scenes ?? []) scene.nodes?.forEach(reach);
  for (const index of reached) {
    const skin = nodes[index]!.skin;
    if (skin !== undefined) for (const joint of json.skins?.[skin]?.joints ?? []) reach(joint);
  }
  const keep = <T>(items: T[], used: Set<number>) => {
    const map = new Map<number, number>();
    const kept: T[] = [];
    items.forEach((item, index) => {
      if (!used.has(index)) return;
      map.set(index, kept.length);
      kept.push(item);
    });
    return { kept, map };
  };

  const nodeMap = keep(nodes, reached);
  const meshUse = new Set<number>();
  const skinUse = new Set<number>();
  for (const node of nodeMap.kept) {
    if (node.mesh !== undefined) meshUse.add(node.mesh);
    if (node.skin !== undefined) skinUse.add(node.skin);
  }
  const meshes = keep(json.meshes ?? [], meshUse);
  const skins = keep(json.skins ?? [], skinUse);
  const animations = (json.animations ?? [])
    .map((animation) => ({ ...animation, channels: animation.channels.filter((channel) => channel.target.node === undefined || reached.has(channel.target.node)) }))
    .filter((animation) => animation.channels.length);
  for (const animation of animations) {
    const samplers = keep(animation.samplers, new Set(animation.channels.map((channel) => channel.sampler)));
    animation.samplers = samplers.kept;
    animation.channels = animation.channels.map((channel) => ({ ...channel, sampler: samplers.map.get(channel.sampler)!, target: { ...channel.target, ...(channel.target.node !== undefined ? { node: nodeMap.map.get(channel.target.node)! } : {}) } }));
  }

  const accessorUse = new Set<number>();
  const materialUse = new Set<number>();
  for (const mesh of meshes.kept)
    for (const primitive of mesh.primitives as { attributes: Record<string, number>; indices?: number; material?: number; targets?: Record<string, number>[] }[]) {
      Object.values(primitive.attributes).forEach((index) => accessorUse.add(index));
      if (primitive.indices !== undefined) accessorUse.add(primitive.indices);
      if (primitive.material !== undefined) materialUse.add(primitive.material);
      for (const morph of primitive.targets ?? []) Object.values(morph).forEach((index) => accessorUse.add(index));
    }
  for (const skin of skins.kept) if (skin.inverseBindMatrices !== undefined) accessorUse.add(skin.inverseBindMatrices);
  for (const animation of animations)
    for (const sampler of animation.samplers) {
      accessorUse.add(sampler.input);
      accessorUse.add(sampler.output);
    }
  const materials = keep(list(json, "materials"), materialUse);
  const textureUse = new Set(materials.kept.flatMap((material) => textureRefs(material).map((ref) => ref.index as number)));
  const textures = keep(list(json, "textures"), textureUse);
  const imageUse = new Set(textures.kept.flatMap((texture) => imageRefs(texture).map((holder) => holder.source as number)));
  const samplerUse = new Set(textures.kept.flatMap((texture) => (typeof texture.sampler === "number" ? [texture.sampler] : [])));
  const images = keep(list(json, "images"), imageUse);
  const samplers = keep(list(json, "samplers"), samplerUse);
  const accessors = keep(json.accessors ?? [], accessorUse);
  const viewUse = new Set<number>();
  for (const accessor of accessors.kept as (GltfAccessor & Json)[]) {
    if (accessor.bufferView !== undefined) viewUse.add(accessor.bufferView);
    const sparse = accessor.sparse as { indices: Json; values: Json } | undefined;
    if (sparse) {
      viewUse.add(sparse.indices.bufferView as number);
      viewUse.add(sparse.values.bufferView as number);
    }
  }
  for (const image of images.kept) if (typeof image.bufferView === "number") viewUse.add(image.bufferView);
  const views = keep(json.bufferViews ?? [], viewUse);

  // The bytes of the views left, packed.
  let length = 0;
  const offsets = views.kept.map((view) => {
    length += (4 - (length % 4)) % 4;
    const offset = length;
    length += view.byteLength;
    return offset;
  });
  const bin = new Uint8Array(length);
  views.kept.forEach((view, index) => bin.set(glb.bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength), offsets[index]!));
  glb.bin = bin;
  json.bufferViews = views.kept.map((view, index) => ({ ...view, buffer: 0, byteOffset: offsets[index]! }));
  json.accessors = (accessors.kept as (GltfAccessor & Json)[]).map((accessor) => {
    const next = { ...accessor };
    if (next.bufferView !== undefined) next.bufferView = views.map.get(next.bufferView)!;
    const sparse = next.sparse as { indices: Json; values: Json } | undefined;
    if (sparse) next.sparse = { ...sparse, indices: { ...sparse.indices, bufferView: views.map.get(sparse.indices.bufferView as number) }, values: { ...sparse.values, bufferView: views.map.get(sparse.values.bufferView as number) } };
    return next;
  });
  json.images = images.kept.map((image) => (typeof image.bufferView === "number" ? { ...image, bufferView: views.map.get(image.bufferView) } : image));
  json.samplers = samplers.kept;
  json.textures = textures.kept.map((texture) => {
    const next = structuredClone(texture);
    if (typeof next.sampler === "number") next.sampler = samplers.map.get(next.sampler);
    for (const holder of imageRefs(next)) holder.source = images.map.get(holder.source as number);
    return next;
  });
  json.materials = materials.kept.map((material) => {
    const next = structuredClone(material);
    for (const ref of textureRefs(next)) ref.index = textures.map.get(ref.index as number);
    return next;
  });
  json.meshes = meshes.kept.map((mesh) => {
    const next = structuredClone(mesh) as { primitives: { attributes: Record<string, number>; indices?: number; material?: number; targets?: Record<string, number>[] }[] };
    for (const primitive of next.primitives) {
      for (const key of Object.keys(primitive.attributes)) primitive.attributes[key] = accessors.map.get(primitive.attributes[key]!)!;
      if (primitive.indices !== undefined) primitive.indices = accessors.map.get(primitive.indices);
      if (primitive.material !== undefined) primitive.material = materials.map.get(primitive.material);
      for (const morph of primitive.targets ?? []) for (const key of Object.keys(morph)) morph[key] = accessors.map.get(morph[key]!)!;
    }
    return next as Gltf["meshes"] extends (infer M)[] | undefined ? M : never;
  });
  json.skins = skins.kept.map((skin) => ({
    ...skin,
    joints: skin.joints.filter((joint) => reached.has(joint)).map((joint) => nodeMap.map.get(joint)!),
    ...(skin.inverseBindMatrices !== undefined ? { inverseBindMatrices: accessors.map.get(skin.inverseBindMatrices)! } : {}),
    ...(skin.skeleton !== undefined && reached.has(skin.skeleton) ? { skeleton: nodeMap.map.get(skin.skeleton)! } : {}),
  }));
  json.animations = animations.map((animation) => ({ ...animation, samplers: animation.samplers.map((sampler) => ({ ...sampler, input: accessors.map.get(sampler.input)!, output: accessors.map.get(sampler.output)! })) }));
  json.nodes = nodeMap.kept.map((node) => {
    const next: GltfNode & Json = { ...node };
    if (next.children) next.children = next.children.filter((child) => reached.has(child)).map((child) => nodeMap.map.get(child)!);
    if (next.mesh !== undefined) next.mesh = meshes.map.get(next.mesh)!;
    if (next.skin !== undefined) next.skin = skins.map.get(next.skin)!;
    return next;
  });
  for (const scene of json.scenes ?? []) if (scene.nodes) scene.nodes = scene.nodes.map((node) => nodeMap.map.get(node)!);
  const character = json.asset.extras?.tibumCharacter as { root?: number } | undefined;
  if (character?.root !== undefined) character.root = nodeMap.map.get(character.root) ?? character.root;
  for (const key of ["skins", "animations", "images", "samplers", "textures", "materials"] as const) if (!(json[key] as unknown[] | undefined)?.length) delete json[key];
}

/**
 * Turns materials in glTF's old specular-glossiness form (`KHR_materials_pbrSpecularGlossiness`, still in many
 * Sketchfab models) into the standard metal-roughness one, which three.js and OpenStage's renderer draw: the diffuse
 * colour and picture become the base ones, the surface plain (not metal), as rough as it isn't glossy. Without it such a
 * model is drawn white. Returns how many materials changed.
 */
export function standardMaterials({ json }: Glb): number {
  const NAME = "KHR_materials_pbrSpecularGlossiness";
  type Old = { diffuseFactor?: number[]; diffuseTexture?: unknown; glossinessFactor?: number };
  let changed = 0;
  for (const material of (json.materials ?? []) as { extensions?: Record<string, unknown>; pbrMetallicRoughness?: Record<string, unknown> }[]) {
    const old = material.extensions?.[NAME] as Old | undefined;
    if (!old) continue;
    material.pbrMetallicRoughness = {
      ...(old.diffuseFactor ? { baseColorFactor: old.diffuseFactor } : {}),
      ...(old.diffuseTexture ? { baseColorTexture: old.diffuseTexture } : {}),
      metallicFactor: 0,
      // Never a mirror: without its specular picture, a glossy finish draws dark.
      roughnessFactor: Math.max(0.5, 1 - (old.glossinessFactor ?? 1)),
    };
    delete material.extensions![NAME];
    if (!Object.keys(material.extensions!).length) delete material.extensions;
    changed++;
  }
  if (changed) for (const key of ["extensionsUsed", "extensionsRequired"] as const) {
    const names = (json[key] as string[] | undefined)?.filter((name) => name !== NAME);
    if (names?.length) json[key] = names;
    else delete json[key];
  }
  return changed;
}

/** Each node's place in the world at rest. */
export function worldOf(json: Gltf): Matrix4[] {
  const parents = parentsOf(json);
  const world: Matrix4[] = [];
  for (const index of topDown(json)) {
    const { position, rotation, scale } = localOf(json.nodes![index]!);
    const local = new Matrix4().compose(position, rotation, scale);
    world[index] = parents[index]! >= 0 ? world[parents[index]!]!.clone().multiply(local) : local;
  }
  return world;
}

/** The box round every mesh in the scene at rest (from accessor bounds), in the scene's units. */
export function sceneBounds(glb: Glb): { min: Vector3; max: Vector3 } {
  const { json } = glb;
  const world = worldOf(json);
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  const corner = new Vector3();
  (json.nodes ?? []).forEach((node, index) => {
    if (node.mesh === undefined || !world[index]) return;
    for (const primitive of json.meshes?.[node.mesh]?.primitives ?? []) {
      const accessor = json.accessors?.[primitive.attributes.POSITION!];
      if (!accessor?.min || !accessor.max) continue;
      for (let bits = 0; bits < 8; bits++) {
        corner.set(bits & 1 ? accessor.max[0]! : accessor.min[0]!, bits & 2 ? accessor.max[1]! : accessor.min[1]!, bits & 4 ? accessor.max[2]! : accessor.min[2]!).applyMatrix4(world[index]!);
        min.min(corner);
        max.max(corner);
      }
    }
  });
  return { min, max };
}
