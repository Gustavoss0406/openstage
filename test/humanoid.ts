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
      asset: { version: "2.0", generator: "Tibum tests" },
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
