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

/** Appends numbers as a new accessor (with min and max, which glTF asks of animation times and positions). */
export function addAccessor(glb: Glb, data: Float32Array | Uint16Array, type: "SCALAR" | "VEC3" | "VEC4" | "MAT4"): number {
  const size = SIZES[type]!;
  const start = glb.bin.byteLength + ((4 - (glb.bin.byteLength % 4)) % 4);
  const bin = new Uint8Array(start + data.byteLength);
  bin.set(glb.bin);
  bin.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), start);
  glb.bin = bin;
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
  json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: data instanceof Uint16Array ? 5123 : 5126, count: data.length / size, type, ...(type === "MAT4" ? {} : { min, max }) });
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
