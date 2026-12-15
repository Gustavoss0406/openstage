// Shapes made in code and put together into a .glb: what Tibum's character maker builds bodies, clothes and hair
// from, and what `omg model build` builds props from. Each shape is a triangle mesh in metres, placed by a matrix;
// a mesh may follow bones (a vertex's bones come from where it is), and every material is a plain colour.
import { Euler } from "three/src/math/Euler.js";
import { addAccessor, type Glb, type Gltf, Matrix4, Quaternion, Vector3 } from "./glb.ts";

export interface Shape {
  positions: number[];
  indices: number[];
  /** Faces keep their own normals: a box's sharp edges. */
  flat?: boolean;
}

/** Bones and their weights for a vertex at a point: at most four, any order, any sum (they are normalized). */
export type Weigh = (point: Vector3) => [number, number][];

export interface Material {
  name: string;
  /** sRGB, 0–1. */
  color: [number, number, number];
  roughness?: number;
  metalness?: number;
  /** How much it glows in its own colour, 0–1. */
  glow?: number;
  /** Drawn from both sides: a cape, a hair shell open at its edge. */
  doubleSided?: boolean;
}

const sgnPow = (value: number, power: number) => Math.sign(value) * Math.abs(value) ** power;

/**
 * A superellipsoid of half-sizes `x`, `y`, `z` centred on the origin. `round` 1 is an ellipsoid; toward 0.2 it is a
 * box with rounded edges. `keep` drops the triangles whose three corners it refuses (a hair shell open at the face).
 */
export function blob(x: number, y: number, z: number, options: { round?: number; roundSides?: number; segments?: number; rings?: number; keep?: (point: Vector3) => boolean } = {}): Shape {
  const up = options.round ?? 1;
  const around = options.roundSides ?? up;
  const segments = options.segments ?? 24;
  const rings = options.rings ?? 16;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let ring = 0; ring <= rings; ring++) {
    const v = -Math.PI / 2 + (ring / rings) * Math.PI;
    for (let segment = 0; segment <= segments; segment++) {
      const u = -Math.PI + (segment / segments) * 2 * Math.PI;
      const c = sgnPow(Math.cos(v), up);
      positions.push(x * c * sgnPow(Math.sin(u), around), y * sgnPow(Math.sin(v), up), z * c * sgnPow(Math.cos(u), around));
    }
  }
  const point = new Vector3();
  const kept = (index: number) => !options.keep || options.keep(point.fromArray(positions, index * 3));
  for (let ring = 0; ring < rings; ring++)
    for (let segment = 0; segment < segments; segment++) {
      const a = ring * (segments + 1) + segment;
      const b = a + segments + 1;
      for (const triangle of [
        [a, a + 1, b],
        [b, a + 1, b + 1],
      ])
        if (triangle.some(kept)) indices.push(...triangle);
    }
  return { positions, indices };
}

/** A box of half-sizes `x`, `y`, `z` with sharp edges; `slope` 1 makes it a wedge, its top falling to the back (-Z). */
export function box(x: number, y: number, z: number, slope = 0): Shape {
  const top = (cz: number) => (cz < 0 ? y - 2 * y * slope : y);
  const corners = (face: number[][]) => face.map(([cx, cy, cz]) => [cx! * x, cy! > 0 ? top(cz!) : -y, cz! * z]);
  const faces = [
    [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
    [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
    [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
    [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
    [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
    [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  for (const face of faces) {
    const first = positions.length / 3;
    for (const corner of corners(face)) positions.push(...corner);
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  return { positions, indices, flat: true };
}

/** A tube along Y from `bottom` (radius) to `top`, `height` long, its base at the origin; a cone when `top` is 0. */
export function tube(bottom: number, top: number, height: number, options: { segments?: number; caps?: boolean; depth?: number } = {}): Shape {
  const segments = options.segments ?? 20;
  const depth = options.depth ?? 1;
  return loft(
    [
      { centre: new Vector3(0, 0, 0), x: bottom, z: bottom * depth },
      { centre: new Vector3(0, height, 0), x: top, z: top * depth },
    ],
    { segments, caps: options.caps ?? true, axis: "y" },
  );
}

/** A ring of radius `radius` round Y, its tube `thickness` across; `arc` of a full turn, starting at +Z. */
export function ring(radius: number, thickness: number, options: { segments?: number; sides?: number; arc?: number } = {}): Shape {
  const segments = options.segments ?? 32;
  const sides = options.sides ?? 10;
  const arc = options.arc ?? 1;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let segment = 0; segment <= segments; segment++) {
    const u = (segment / segments) * arc * 2 * Math.PI;
    for (let side = 0; side <= sides; side++) {
      const v = (side / sides) * 2 * Math.PI;
      const reach = radius + (thickness / 2) * Math.cos(v);
      positions.push(reach * Math.sin(u), (thickness / 2) * Math.sin(v), reach * Math.cos(u));
    }
  }
  for (let segment = 0; segment < segments; segment++)
    for (let side = 0; side < sides; side++) {
      const a = segment * (sides + 1) + side;
      const b = a + sides + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  return { positions, indices };
}

export interface Section {
  centre: Vector3;
  /** Half-width across the first side axis, half-depth across the second. */
  x: number;
  z: number;
  /** How square the section is: 1 an ellipse, toward 0.3 a rounded rectangle. */
  round?: number;
}

/**
 * A surface through `sections` in order, each an ellipse across the chain: limbs, a torso, a sleeve. The sections lie
 * across `axis` (the direction the chain mostly runs in), their first radius along the next axis round (x→y, y→x, z→x).
 */
export function loft(sections: Section[], options: { segments?: number; caps?: boolean; axis?: "x" | "y" | "z"; flip?: boolean } = {}): Shape {
  const segments = options.segments ?? 20;
  const axis = options.axis ?? "y";
  const positions: number[] = [];
  const indices: number[] = [];
  for (const section of sections) {
    const round = section.round ?? 1;
    for (let segment = 0; segment <= segments; segment++) {
      const u = (segment / segments) * 2 * Math.PI;
      const a = section.x * sgnPow(Math.sin(u), round);
      const b = section.z * sgnPow(Math.cos(u), round);
      const { x, y, z } = section.centre;
      if (axis === "y") positions.push(x + a, y, z + b);
      else if (axis === "x") positions.push(x, y + a, z + b);
      else positions.push(x + a, y + b, z);
    }
  }
  const row = segments + 1;
  for (let section = 0; section < sections.length - 1; section++)
    for (let segment = 0; segment < segments; segment++) {
      const a = section * row + segment;
      const b = a + row;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  if (options.caps ?? true)
    for (const [section, outward] of [
      [0, -1],
      [sections.length - 1, 1],
    ] as const) {
      const centre = positions.length / 3;
      positions.push(...sections[section]!.centre.toArray());
      for (let segment = 0; segment < segments; segment++) {
        const a = section * row + segment;
        indices.push(...(outward > 0 ? [centre, a + 1, a] : [centre, a, a + 1]));
      }
    }
  // Sections laid out the other way round turn the faces inside out: which way is up depends on the axis.
  const inward = (axis !== "x") !== Boolean(options.flip);
  if (inward) for (let at = 0; at < indices.length; at += 3) [indices[at + 1], indices[at + 2]] = [indices[at + 2]!, indices[at + 1]!];
  return { positions, indices };
}

/** `shape` moved by `matrix`. */
export function place(shape: Shape, matrix: Matrix4): Shape {
  const point = new Vector3();
  const positions = shape.positions.slice();
  for (let at = 0; at < positions.length; at += 3) {
    point.fromArray(positions, at).applyMatrix4(matrix);
    positions[at] = point.x;
    positions[at + 1] = point.y;
    positions[at + 2] = point.z;
  }
  // A mirroring matrix turns the faces inside out; they are turned back.
  if (matrix.determinant() < 0) {
    const indices = shape.indices.slice();
    for (let at = 0; at < indices.length; at += 3) [indices[at + 1], indices[at + 2]] = [indices[at + 2]!, indices[at + 1]!];
    return { positions, indices, ...(shape.flat ? { flat: true } : {}) };
  }
  return { positions, indices: shape.indices, ...(shape.flat ? { flat: true } : {}) };
}

/** A matrix from a place, a turn in degrees (X, then Y, then Z) and a scale. */
export function at(position: [number, number, number], turn: [number, number, number] = [0, 0, 0], scale: [number, number, number] = [1, 1, 1]): Matrix4 {
  const rotation = new Quaternion().setFromEuler(new Euler((turn[0] * Math.PI) / 180, (turn[1] * Math.PI) / 180, (turn[2] * Math.PI) / 180, "XYZ"));
  return new Matrix4().compose(new Vector3(...position), rotation, new Vector3(...scale));
}

interface Batch {
  positions: number[];
  normals: number[];
  joints: number[];
  weights: number[];
  indices: number[];
}

/** Shapes gathered by material, then written as one .glb. */
export class Builder {
  private readonly batches = new Map<string, { material: Material; batch: Batch }>();

  /** Adds `shape` in `material`; with `weigh`, its vertices follow those bones. */
  add(shape: Shape, material: Material, weigh?: Weigh): void {
    let entry = this.batches.get(material.name);
    if (!entry) this.batches.set(material.name, (entry = { material, batch: { positions: [], normals: [], joints: [], weights: [], indices: [] } }));
    const { batch } = entry;
    const first = batch.positions.length / 3;
    const normals = smoothNormals(shape);
    const point = new Vector3();
    for (let vertex = 0; vertex < shape.positions.length / 3; vertex++) {
      point.fromArray(shape.positions, vertex * 3);
      batch.positions.push(point.x, point.y, point.z);
      batch.normals.push(normals[vertex * 3]!, normals[vertex * 3 + 1]!, normals[vertex * 3 + 2]!);
      if (!weigh) continue;
      const bones = weigh(point)
        .filter(([, weight]) => weight > 1e-4)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4);
      const total = bones.reduce((sum, [, weight]) => sum + weight, 0) || 1;
      for (let slot = 0; slot < 4; slot++) {
        batch.joints.push(bones[slot]?.[0] ?? 0);
        batch.weights.push((bones[slot]?.[1] ?? 0) / total);
      }
    }
    for (const index of shape.indices) batch.indices.push(first + index);
  }

  /** Every vertex's height range, for measuring what was built. */
  bounds(): { min: Vector3; max: Vector3 } {
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    const point = new Vector3();
    for (const { batch } of this.batches.values())
      for (let at = 0; at < batch.positions.length; at += 3) {
        point.fromArray(batch.positions, at);
        min.min(point);
        max.max(point);
      }
    return { min, max };
  }

  /**
   * One .glb: a mesh node named `name` with a primitive per material. With `skeleton` (its joints' names, parents and
   * places in the world), the mesh is skinned to it, joint i being the skeleton's i-th.
   */
  write(name: string, skeleton?: { names: string[]; parents: (number | undefined)[]; places: Vector3[] }): Glb {
    const json: Gltf = { asset: { version: "2.0", generator: "Tibum" }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [{ primitives: [] }], materials: [] };
    const glb: Glb = { json, bin: new Uint8Array(0) };
    const materials = json.materials as unknown[];
    const mesh = json.meshes![0]!;
    for (const { material, batch } of this.batches.values()) {
      if (!batch.indices.length) continue;
      materials.push({
        name: material.name,
        pbrMetallicRoughness: { baseColorFactor: [...material.color.map(linear), 1], metallicFactor: material.metalness ?? 0, roughnessFactor: material.roughness ?? 0.75 },
        ...(material.glow ? { emissiveFactor: material.color.map((value) => linear(value) * material.glow!) } : {}),
        ...(material.doubleSided ? { doubleSided: true } : {}),
      });
      const attributes: Record<string, number> = {
        POSITION: addAccessor(glb, new Float32Array(batch.positions), "VEC3"),
        NORMAL: addAccessor(glb, new Float32Array(batch.normals), "VEC3"),
      };
      if (skeleton) {
        attributes.JOINTS_0 = addAccessor(glb, new Uint16Array(batch.joints), "VEC4");
        attributes.WEIGHTS_0 = addAccessor(glb, new Float32Array(batch.weights), "VEC4");
      }
      const indices = batch.positions.length / 3 > 65_535 ? new Uint32Array(batch.indices) : new Uint16Array(batch.indices);
      mesh.primitives.push({ attributes, indices: addAccessor(glb, indices, "SCALAR"), material: materials.length - 1 } as never);
    }
    const nodes = json.nodes!;
    if (!skeleton) {
      nodes.push({ name, mesh: 0 });
      json.scenes![0]!.nodes = [0];
      return glb;
    }
    skeleton.names.forEach((joint, index) => {
      const parent = skeleton.parents[index];
      nodes.push({ name: joint, translation: skeleton.places[index]!.clone().sub(parent === undefined ? new Vector3() : skeleton.places[parent]!).toArray() });
    });
    skeleton.parents.forEach((parent, index) => parent !== undefined && (nodes[parent]!.children ??= []).push(index));
    const inverse = new Float32Array(skeleton.names.length * 16);
    skeleton.places.forEach((place, index) => inverse.set(new Matrix4().makeTranslation(place).invert().toArray(), index * 16));
    json.skins = [{ joints: skeleton.names.map((_, index) => index), inverseBindMatrices: addAccessor(glb, inverse, "MAT4"), skeleton: 0 }];
    nodes.push({ name, mesh: 0, skin: 0 });
    json.scenes![0]!.nodes = [0, nodes.length - 1];
    return glb;
  }
}

/** glTF colour factors are linear; people's colours are sRGB. */
const linear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

/** Each vertex's normal: the area-weighted mean of its faces' (shared vertices, so poles and seams stay smooth). */
function smoothNormals(shape: Shape): number[] {
  const normals = Array.from({ length: shape.positions.length }, () => 0);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  // Vertices at one place (a seam, a pole) share their normal, unless the shape's faces are flat.
  const key = (index: number) => shape.positions.slice(index * 3, index * 3 + 3).map((value) => Math.round(value * 1e5)).join(",");
  const same = new Map<string, number>();
  const canonical = Array.from({ length: shape.positions.length / 3 }, (_, index) => {
    if (shape.flat) return index;
    const found = same.get(key(index));
    if (found !== undefined) return found;
    same.set(key(index), index);
    return index;
  });
  for (let at = 0; at < shape.indices.length; at += 3) {
    const [i, j, k] = [shape.indices[at]!, shape.indices[at + 1]!, shape.indices[at + 2]!];
    a.fromArray(shape.positions, i * 3);
    b.fromArray(shape.positions, j * 3);
    c.fromArray(shape.positions, k * 3);
    const face = b.sub(a).cross(c.sub(a));
    for (const index of [i, j, k]) {
      const into = canonical[index]! * 3;
      normals[into] = normals[into]! + face.x;
      normals[into + 1] = normals[into + 1]! + face.y;
      normals[into + 2] = normals[into + 2]! + face.z;
    }
  }
  const out: number[] = [];
  const normal = new Vector3();
  for (let vertex = 0; vertex < canonical.length; vertex++) {
    normal.fromArray(normals, canonical[vertex]! * 3);
    if (normal.lengthSq() < 1e-20) normal.set(0, 1, 0);
    out.push(...normal.normalize().toArray());
  }
  return out;
}
