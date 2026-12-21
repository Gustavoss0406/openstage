// Rigged humanoids for tests, as rigs come: a box skinned to a 22-bone skeleton, named, turned, scaled and posed as
// a given tool exports them, with clips.
import { Matrix4, Quaternion, Vector3, writeGlb, type Gltf } from "../packages/engine/src/character/glb.ts";

type Bone = "hips" | "spine" | "chest" | "neck" | "head" | "shoulder" | "upperArm" | "lowerArm" | "hand" | "upperLeg" | "lowerLeg" | "foot" | "toes";
/** Rest places, in metres, of a T-posed character facing +Z; the left side is +X. */
const CENTRE: [Bone, Bone | undefined, [number, number, number]][] = [
  ["hips", undefined, [0, 1, 0]],
  ["spine", "hips", [0, 1.1, 0]],
  ["chest", "spine", [0, 1.3, 0]],
  ["neck", "chest", [0, 1.5, 0]],
  ["head", "neck", [0, 1.6, 0]],
];
const SIDE: [Bone, Bone, [number, number, number]][] = [
  ["shoulder", "chest", [0.05, 1.45, 0]],
  ["upperArm", "shoulder", [0.2, 1.45, 0]],
  ["lowerArm", "upperArm", [0.45, 1.45, 0]],
  ["hand", "lowerArm", [0.7, 1.45, 0]],
  ["upperLeg", "hips", [0.1, 0.95, 0]],
  ["lowerLeg", "upperLeg", [0.1, 0.5, 0]],
  ["foot", "lowerLeg", [0.1, 0.08, 0]],
  ["toes", "foot", [0.1, 0.02, 0.12]],
];

export const NAMES = {
  vroid: (bone: Bone, side?: "L" | "R") => `J_Bip_${side ?? "C"}_${{ toes: "ToeBase" }[bone as "toes"] ?? bone[0]!.toUpperCase() + bone.slice(1)}`,
  mixamo: (bone: Bone, side?: "L" | "R") =>
    `mixamorig:${side ? (side === "L" ? "Left" : "Right") : ""}${{ hips: "Hips", spine: "Spine", chest: "Spine1", neck: "Neck", head: "Head", shoulder: "Shoulder", upperArm: "Arm", lowerArm: "ForeArm", hand: "Hand", upperLeg: "UpLeg", lowerLeg: "Leg", foot: "Foot", toes: "ToeBase" }[bone]}`,
};

export interface Clip {
  name: string;
  /** Local turns of bones (side "L"/"R" or none) at times. */
  turns?: { bone: Bone; side?: "L" | "R"; times: number[]; axis: [number, number, number]; degrees: number[] }[];
  /** The hips moved by these offsets from rest, in the rig's units. */
  hips?: { times: number[]; offsets: [number, number, number][] };
}

/** A .glb of a humanoid named by `names`, its Armature turned by `yawDegrees` and scaled by `unit`, arms down by `armDegrees`. */
export function humanoid({ names, yawDegrees = 0, unit = 1, armDegrees = 0, clips = [] }: { names: (bone: Bone, side?: "L" | "R") => string; yawDegrees?: number; unit?: number; armDegrees?: number; clips?: Clip[] }): Uint8Array {
  const bones: { key: string; name: string; parent?: string; at: Vector3 }[] = [];
  const key = (bone: Bone, side?: "L" | "R") => `${side ?? "C"}:${bone}`;
  for (const [bone, parent, at] of CENTRE) bones.push({ key: key(bone), name: names(bone), ...(parent ? { parent: key(parent) } : {}), at: new Vector3(...at) });
  for (const side of ["L", "R"] as const)
    for (const [bone, parent, at] of SIDE) {
      const place = new Vector3(side === "L" ? at[0] : -at[0], at[1], at[2]);
      bones.push({ key: key(bone, side), name: names(bone, side), parent: parent === "chest" || parent === "hips" ? key(parent) : key(parent, side), at: place });
    }
  // Arms hang down (an A-pose): turn everything past the shoulder about the shoulder's forward axis.
  if (armDegrees)
    for (const side of ["L", "R"] as const) {
      const pivot = bones.find((bone) => bone.key === key("upperArm", side))!.at.clone();
      const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), ((side === "L" ? -1 : 1) * armDegrees * Math.PI) / 180);
      for (const bone of bones.filter((each) => ["lowerArm", "hand"].some((part) => each.key === key(part as Bone, side)))) bone.at.sub(pivot).applyQuaternion(turn).add(pivot);
    }
  const index = new Map(bones.map((bone, at) => [bone.key, at]));
  const nodes: NonNullable<Gltf["nodes"]> = bones.map((bone) => {
    const parent = bone.parent ? bones[index.get(bone.parent)!]!.at : new Vector3();
    return { name: bone.name, translation: bone.at.clone().sub(parent).multiplyScalar(unit).toArray() };
  });
  bones.forEach((bone, at) => {
    if (bone.parent) (nodes[index.get(bone.parent)!]!.children ??= []).push(at);
  });

  const chunks: Uint8Array[] = [];
  let length = 0;
  const views: NonNullable<Gltf["bufferViews"]> = [];
  const accessors: NonNullable<Gltf["accessors"]> = [];
  const add = (bytes: Uint8Array, accessor: Omit<NonNullable<Gltf["accessors"]>[number], "bufferView">) => {
    const pad = (4 - (length % 4)) % 4;
    chunks.push(new Uint8Array(pad), bytes);
    views.push({ buffer: 0, byteOffset: length + pad, byteLength: bytes.byteLength });
    length += pad + bytes.byteLength;
    accessors.push({ ...accessor, bufferView: views.length - 1 });
    return accessors.length - 1;
  };
  const floats = (values: number[], type: string, count: number, bounds = false) => {
    const data = new Float32Array(values);
    const size = values.length / count;
    const min = Array.from({ length: size }, (_, part) => Math.min(...values.filter((_, at) => at % size === part)));
    const max = Array.from({ length: size }, (_, part) => Math.max(...values.filter((_, at) => at % size === part)));
    return add(new Uint8Array(data.buffer), { componentType: 5126, count, type, ...(bounds ? { min, max } : {}) });
  };

  // A box around the body, every corner on the hips.
  const corners: number[] = [];
  for (let corner = 0; corner < 8; corner++) corners.push(((corner & 1 ? 0.4 : -0.4) * unit), ((corner & 2 ? 1.8 : 0) * unit), ((corner & 4 ? 0.15 : -0.15) * unit));
  const position = floats(corners, "VEC3", 8, true);
  const joints = add(new Uint8Array(32), { componentType: 5121, count: 8, type: "VEC4" });
  const weights = floats(Array.from({ length: 8 }, () => [1, 0, 0, 0]).flat(), "VEC4", 8);
  const faces = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
  const indices = add(new Uint8Array(new Uint16Array(faces).buffer), { componentType: 5123, count: faces.length, type: "SCALAR" });
  const inverse = floats(bones.flatMap((bone) => new Matrix4().makeTranslation(bone.at.clone().multiplyScalar(unit)).invert().toArray()), "MAT4", bones.length);

  const animations: NonNullable<Gltf["animations"]> = clips.map((clip) => {
    const animation: NonNullable<Gltf["animations"]>[number] = { name: clip.name, channels: [], samplers: [] };
    for (const turn of clip.turns ?? []) {
      const values = turn.degrees.flatMap((degrees) => new Quaternion().setFromAxisAngle(new Vector3(...turn.axis), (degrees * Math.PI) / 180).toArray());
      animation.samplers.push({ input: floats(turn.times, "SCALAR", turn.times.length, true), output: floats(values, "VEC4", turn.times.length) });
      animation.channels.push({ sampler: animation.samplers.length - 1, target: { node: index.get(key(turn.bone, turn.side))!, path: "rotation" } });
    }
    if (clip.hips) {
      const rest = nodes[index.get(key("hips"))!]!.translation!;
      animation.samplers.push({ input: floats(clip.hips.times, "SCALAR", clip.hips.times.length, true), output: floats(clip.hips.offsets.flatMap((offset) => offset.map((value, axis) => rest[axis]! + value)), "VEC3", clip.hips.times.length) });
      animation.channels.push({ sampler: animation.samplers.length - 1, target: { node: index.get(key("hips"))!, path: "translation" } });
    }
    return animation;
  });

  nodes.push({ name: "Body", mesh: 0, skin: 0 });
  nodes.push({ name: "Armature", children: [index.get(key("hips"))!, nodes.length - 1], rotation: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (yawDegrees * Math.PI) / 180).toArray() });
  // The chunks, each after its padding, in the order they were laid out.
  const bin = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bin.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return writeGlb({
    json: {
      asset: { version: "2.0", generator: "OpenStage tests" },
      scene: 0,
      scenes: [{ nodes: [nodes.length - 1] }],
      nodes,
      meshes: [{ primitives: [{ attributes: { POSITION: position, JOINTS_0: joints, WEIGHTS_0: weights }, indices } as never] }],
      skins: [{ joints: bones.map((_, at) => at), inverseBindMatrices: inverse }],
      ...(animations.length ? { animations } : {}),
      accessors,
      bufferViews: views,
      buffers: [{ byteLength: length }],
    },
    bin,
  });
}

/**
 * A humanoid mesh with no skeleton, as a 3D generator makes one: a torso, neck and head in one tube, arms and legs as
 * tubes reaching into it, feet pointing forward. Standing facing +Z, then turned by `yawDegrees`, arms down by `armDegrees`.
 */
export function body({ yawDegrees = 0, armDegrees = 0 }: { yawDegrees?: number; armDegrees?: number } = {}): Uint8Array {
  const positions: number[] = [];
  const indices: number[] = [];
  const SIDES = 10;
  /** A tube along `from`→`to`, `rings` rings, radius by share along it, capped at both ends. */
  const tube = (from: Vector3, to: Vector3, rings: number, radius: (share: number) => number) => {
    const axis = to.clone().sub(from).normalize();
    const side = Math.abs(axis.y) < 0.9 ? new Vector3(0, 1, 0).cross(axis).normalize() : new Vector3(1, 0, 0).cross(axis).normalize();
    const other = axis.clone().cross(side);
    const start = positions.length / 3;
    for (let ring = 0; ring <= rings; ring++) {
      const share = ring / rings;
      const middle = from.clone().lerp(to, share);
      for (let around = 0; around < SIDES; around++) {
        const angle = (around / SIDES) * Math.PI * 2;
        positions.push(...middle.clone().addScaledVector(side, Math.cos(angle) * radius(share)).addScaledVector(other, Math.sin(angle) * radius(share)).toArray());
      }
    }
    for (let ring = 0; ring < rings; ring++)
      for (let around = 0; around < SIDES; around++) {
        const a = start + ring * SIDES + around;
        const b = start + ring * SIDES + ((around + 1) % SIDES);
        indices.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
      }
    for (const [ring, end] of [[0, from], [rings, to]] as const) {
      const cap = positions.push(...end.toArray()) / 3 - 1;
      for (let around = 0; around < SIDES; around++) indices.push(cap, start + ring * SIDES + around, start + ring * SIDES + ((around + 1) % SIDES));
    }
  };
  // Torso up through the neck to the top of the head; its width by height.
  const profile: [number, number][] = [[0.5, 0.13], [0.6, 0.15], [1.0, 0.15], [1.3, 0.17], [1.42, 0.15], [1.47, 0.06], [1.53, 0.05], [1.58, 0.1], [1.7, 0.11], [1.8, 0.03]];
  tube(new Vector3(0, 0.5, 0), new Vector3(0, 1.8, 0), 52, (share) => {
    const y = 0.5 + share * 1.3;
    const next = profile.findIndex(([height]) => height >= y);
    if (next <= 0) return profile[0]![1];
    const [y0, r0] = profile[next - 1]!;
    const [y1, r1] = profile[next]!;
    return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  });
  for (const side of [1, -1]) {
    const down = (armDegrees * Math.PI) / 180;
    const shoulder = new Vector3(0.12 * side, 1.4, 0);
    tube(shoulder, shoulder.clone().add(new Vector3(Math.cos(down) * 0.6 * side, -Math.sin(down) * 0.6, 0)), 30, (share) => 0.045 - 0.01 * share);
    tube(new Vector3(0.09 * side, 0.58, 0), new Vector3(0.09 * side, 0.06, 0), 26, () => 0.06);
    tube(new Vector3(0.09 * side, 0.04, -0.04), new Vector3(0.09 * side, 0.04, 0.16), 8, () => 0.04);
  }
  const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (yawDegrees * Math.PI) / 180);
  const turned = new Float32Array(positions.length);
  for (let at = 0; at < positions.length; at += 3) turned.set(new Vector3(positions[at], positions[at + 1], positions[at + 2]).applyQuaternion(turn).toArray(), at);
  const indexBytes = new Uint8Array(new Uint32Array(indices).buffer);
  const positionBytes = new Uint8Array(turned.buffer);
  const bin = new Uint8Array(indexBytes.byteLength + positionBytes.byteLength);
  bin.set(positionBytes);
  bin.set(indexBytes, positionBytes.byteLength);
  const min = [0, 1, 2].map((axis) => Math.min(...turned.filter((_, at) => at % 3 === axis)));
  const max = [0, 1, 2].map((axis) => Math.max(...turned.filter((_, at) => at % 3 === axis)));
  return writeGlb({
    json: {
      asset: { version: "2.0", generator: "OpenStage tests" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: "Body", mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: turned.length / 3, type: "VEC3", min, max },
        { bufferView: 1, componentType: 5125, count: indices.length, type: "SCALAR" },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: positionBytes.byteLength },
        { buffer: 0, byteOffset: positionBytes.byteLength, byteLength: indexBytes.byteLength },
      ],
      buffers: [{ byteLength: bin.byteLength }],
    },
    bin,
  });
}
