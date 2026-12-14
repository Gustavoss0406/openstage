// Characters on one humanoid skeleton (docs/decisions.md, "Characters share one skeleton"): any rigged humanoid
// (Mixamo, VRM/VRoid, Unreal, Unity, Tripo, Blender) is recognised, its bones renamed to the profile's 22 (VRoid's
// J_Bip_* names, as VRM models use), turned to face +Z with Y up, scaled to a height with its feet on the ground, and
// then any clip made for one character of the profile plays on any other: retargeted through each one's T-pose.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Type } from "typebox";
import { defineEntry } from "../core/entry.ts";
import { EngineError } from "../core/errors.ts";
import type { EngineModule } from "../core/module.ts";
import { keyedLock, writeAtomicAsync } from "../core/stored.ts";
import { projectRoot } from "../project/paths.ts";
import { relative } from "../scene/module.ts";
import { addAccessor, type Glb, type Gltf, localOf, Matrix4, parentsOf, Quaternion, readAccessor, readGlb, topDown, Vector3, writeGlb } from "./glb.ts";

export const PROFILE = "tibum-humanoid-22";
const ROOT_NAME = "tibum_character";
const DEFAULT_HEIGHT = 1.7;

/** The profile's bones and the names they get. */
export const BONES = {
  hips: "J_Bip_C_Hips",
  spine: "J_Bip_C_Spine",
  chest: "J_Bip_C_Chest",
  upperChest: "J_Bip_C_UpperChest",
  neck: "J_Bip_C_Neck",
  head: "J_Bip_C_Head",
  leftShoulder: "J_Bip_L_Shoulder",
  leftUpperArm: "J_Bip_L_UpperArm",
  leftLowerArm: "J_Bip_L_LowerArm",
  leftHand: "J_Bip_L_Hand",
  rightShoulder: "J_Bip_R_Shoulder",
  rightUpperArm: "J_Bip_R_UpperArm",
  rightLowerArm: "J_Bip_R_LowerArm",
  rightHand: "J_Bip_R_Hand",
  leftUpperLeg: "J_Bip_L_UpperLeg",
  leftLowerLeg: "J_Bip_L_LowerLeg",
  leftFoot: "J_Bip_L_Foot",
  leftToes: "J_Bip_L_ToeBase",
  rightUpperLeg: "J_Bip_R_UpperLeg",
  rightLowerLeg: "J_Bip_R_LowerLeg",
  rightFoot: "J_Bip_R_Foot",
  rightToes: "J_Bip_R_ToeBase",
} as const;
export type Bone = keyof typeof BONES;
const REQUIRED: Bone[] = ["hips", "spine", "head", "leftUpperArm", "leftLowerArm", "leftHand", "rightUpperArm", "rightLowerArm", "rightHand", "leftUpperLeg", "leftLowerLeg", "leftFoot", "rightUpperLeg", "rightLowerLeg", "rightFoot"];

/** Each bone's next bone toward its tip and where that points in a T-pose facing +Z; the rest turn with their parent. */
const T_POSE: Partial<Record<Bone, [Bone[], [number, number, number]]>> = {
  hips: [["spine"], [0, 1, 0]],
  spine: [["chest", "upperChest", "neck", "head"], [0, 1, 0]],
  chest: [["upperChest", "neck", "head"], [0, 1, 0]],
  upperChest: [["neck", "head"], [0, 1, 0]],
  neck: [["head"], [0, 1, 0]],
  leftShoulder: [["leftUpperArm"], [1, 0, 0]],
  leftUpperArm: [["leftLowerArm"], [1, 0, 0]],
  leftLowerArm: [["leftHand"], [1, 0, 0]],
  rightShoulder: [["rightUpperArm"], [-1, 0, 0]],
  rightUpperArm: [["rightLowerArm"], [-1, 0, 0]],
  rightLowerArm: [["rightHand"], [-1, 0, 0]],
  leftUpperLeg: [["leftLowerLeg"], [0, -1, 0]],
  leftLowerLeg: [["leftFoot"], [0, -1, 0]],
  rightUpperLeg: [["rightLowerLeg"], [0, -1, 0]],
  rightLowerLeg: [["rightFoot"], [0, -1, 0]],
};
/** The bone whose turn a bone without a direction of its own follows. */
const FOLLOWS: Partial<Record<Bone, Bone>> = { head: "neck", leftHand: "leftLowerArm", rightHand: "rightLowerArm", leftFoot: "leftLowerLeg", rightFoot: "rightLowerLeg", leftToes: "leftFoot", rightToes: "rightFoot" };

// Bone names as rigs spell them: words, sides and numbers apart ("mixamorig:LeftUpLeg", "upperarm_l", "Bip01 L Calf").
const CORES: Record<string, string[]> = {
  hips: ["hips", "hip", "pelvis"],
  neck: ["neck"],
  head: ["head"],
  Shoulder: ["shoulder", "clavicle", "collar", "collarbone"],
  UpperArm: ["upperarm", "arm"],
  LowerArm: ["lowerarm", "forearm"],
  Hand: ["hand", "wrist"],
  UpperLeg: ["upperleg", "upleg", "thigh"],
  LowerLeg: ["lowerleg", "leg", "calf", "shin"],
  Foot: ["foot", "ankle"],
  Toes: ["toes", "toe", "toebase", "ball"],
};
const NOISE = new Set(["mixamorig", "bip", "bip01", "def", "org", "cc", "base", "j", "c", "jnt", "bn", "b", "bone"]);
const NOT_A_LIMB = /twist|roll|end|nub|ik|pole|target|ctrl|helper|tip|share|thumb|index|middle|ring|pinky|little|finger|eye|jaw|hair|tongue|breast|skirt|cloth/i;

function boneOfName(raw: string): { bone: string; side?: "left" | "right" } | undefined {
  const name = raw.replace(/^.*[:|]/, "");
  if (NOT_A_LIMB.test(name)) return undefined;
  const words = name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !NOISE.has(word));
  let side: "left" | "right" | undefined;
  const rest = words.filter((word) => {
    if (word === "left" || word === "l") return !(side = "left");
    if (word === "right" || word === "r") return !(side = "right");
    return !/^\d+$/.test(word);
  });
  const core = rest.join("");
  const bone = Object.entries(CORES).find(([, spellings]) => spellings.includes(core))?.[0];
  if (!bone) return undefined;
  const sided = bone[0] === bone[0]!.toUpperCase();
  if (sided !== Boolean(side)) return undefined;
  return { bone, ...(side ? { side } : {}) };
}

/** How a model's skeleton maps onto the profile: from its VRM humanoid when it has one, otherwise from bone names. */
export function bonesOf(json: Gltf): Partial<Record<Bone, number>> {
  const joints = new Set((json.skins ?? []).flatMap((skin) => skin.joints));
  if (!joints.size) throw new EngineError("invalid_input", "The model has no skeleton: rig it first (omg tripo rig, Mixamo, Blender).");
  const vrm1 = (json.extensions?.VRMC_vrm as { humanoid?: { humanBones?: Record<string, { node: number }> } } | undefined)?.humanoid?.humanBones;
  const vrm0 = (json.extensions?.VRM as { humanoid?: { humanBones?: { bone: string; node: number }[] } } | undefined)?.humanoid?.humanBones;
  const fromVrm = vrm1 ? Object.entries(vrm1).map(([bone, { node }]) => [bone, node] as const) : vrm0?.map(({ bone, node }) => [bone, node] as const);
  if (fromVrm?.length) return Object.fromEntries(fromVrm.filter(([bone]) => bone in BONES)) as Partial<Record<Bone, number>>;

  const parents = parentsOf(json);
  const depth = (node: number): number => (parents[node]! < 0 ? 0 : 1 + depth(parents[node]!));
  const found: Partial<Record<Bone, number>> = {};
  for (const node of [...joints].sort((a, b) => depth(a) - depth(b))) {
    const named = boneOfName(json.nodes![node]!.name ?? "");
    if (!named) continue;
    const bone = (named.side ? `${named.side}${named.bone}` : named.bone) as Bone;
    // The topmost of a kind: a rig's "Hip" over its "Pelvis", "neck_01" over "neck_02".
    if (found[bone] === undefined) found[bone] = node;
  }
  // The spine is the chain between the hips and the neck (or the head), however each rig names it.
  const top = found.neck ?? found.head;
  if (found.hips !== undefined && top !== undefined) {
    const chain: number[] = [];
    let node = parents[top]!;
    for (; node >= 0 && node !== found.hips; node = parents[node]!) chain.unshift(node);
    // Only a neck under the hips: a chain that ran past the top belongs to another skeleton.
    if (node === found.hips) {
      if (chain[0] !== undefined) found.spine = chain[0];
      if (chain.length >= 2) found.chest = chain[1];
      if (chain.length >= 3) found.upperChest = chain.at(-1);
    }
  }
  return found;
}

/** Each node's rest matrix in the model's world; the character's own root counts as unturned when `bare`. */
function restWorld(json: Gltf, bare = false): Matrix4[] {
  const root = characterOf(json)?.root;
  const parents = parentsOf(json);
  const world: Matrix4[] = [];
  for (const node of topDown(json)) {
    const { position, rotation, scale } = localOf(json.nodes![node]!);
    const local = bare && node === root ? new Matrix4() : new Matrix4().compose(position, rotation, scale);
    world[node] = parents[node]! < 0 ? local : world[parents[node]!]!.clone().multiply(local);
  }
  return world;
}

const at = (matrix: Matrix4) => new Vector3().setFromMatrixPosition(matrix);
const turnOf = (matrix: Matrix4) => {
  const position = new Vector3();
  const rotation = new Quaternion();
  matrix.decompose(position, rotation, new Vector3());
  return rotation;
};

interface CharacterInfo {
  profile: string;
  root: number;
  height: number;
  yawDegrees: number;
  scale: number;
  pose: "T" | "A";
}
export const characterOf = (json: Gltf) => json.asset.extras?.tibumCharacter as CharacterInfo | undefined;

/** The skeleton's bones on the profile, or which required ones it lacks. */
function profileOf(json: Gltf) {
  const bones = bonesOf(json);
  const missing = REQUIRED.filter((bone) => bones[bone] === undefined);
  return { bones, missing };
}

function needBones(json: Gltf, name: string) {
  const { bones, missing } = profileOf(json);
  if (missing.length) throw new EngineError("invalid_input", `${name}'s skeleton isn't a humanoid one Tibum knows: no ${missing.join(", ")}. Rig it as a biped (omg tripo rig) or name its bones as Mixamo, VRM or Unreal do.`);
  return bones as Record<Bone, number | undefined> & Record<(typeof REQUIRED)[number], number>;
}

/** The skinned meshes' rest bounds in the model's world. */
function boundsOf(glb: Glb, world: Matrix4[]) {
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  const { json } = glb;
  json.nodes?.forEach((node, index) => {
    if (node.mesh === undefined) return;
    let place = world[index]!;
    const skin = node.skin === undefined ? undefined : json.skins?.[node.skin];
    if (skin && skin.inverseBindMatrices !== undefined) place = world[skin.joints[0]!]!.clone().multiply(new Matrix4().fromArray(readAccessor(glb, skin.inverseBindMatrices), 0));
    for (const primitive of json.meshes?.[node.mesh]?.primitives ?? []) {
      const accessor = json.accessors?.[primitive.attributes.POSITION ?? -1];
      if (!accessor?.min || !accessor.max) continue;
      for (let corner = 0; corner < 8; corner++) {
        const point = new Vector3(corner & 1 ? accessor.max[0]! : accessor.min[0]!, corner & 2 ? accessor.max[1]! : accessor.min[1]!, corner & 4 ? accessor.max[2]! : accessor.min[2]!).applyMatrix4(place);
        min.min(point);
        max.max(point);
      }
    }
  });
  if (!Number.isFinite(min.y)) throw new EngineError("invalid_input", "The model has no mesh with known bounds.");
  return { min, max };
}

/** How the arms hang at rest: level for a T-pose, down for an A-pose. */
const poseOf = (world: Matrix4[], bones: Record<Bone, number | undefined>): "T" | "A" => {
  const arm = at(world[bones.leftLowerArm!]!).sub(at(world[bones.leftUpperArm!]!)).normalize();
  return Math.abs(Math.asin(Math.max(-1, Math.min(1, arm.y)))) < (25 * Math.PI) / 180 ? "T" : "A";
};

/** A clip's name as games ask for it: "preset:biped:walk", "Armature|Walk" → "walk". */
export function clipName(name: string | undefined, index: number): string {
  const parts = (name ?? "").split(/[|:]/).map((part) => part.trim()).filter((part) => part && !/^(armature|mixamo\.com|layer\d*|preset|biped|take ?\d+|scene)$/i.test(part));
  return (parts.at(-1) ?? `clip_${index + 1}`).toLowerCase().replace(/\s+/g, "_");
}

/** Readies a rigged humanoid: profile bone names, facing +Z, `height` tall, feet on the ground at the origin. */
export function prepare(glb: Glb, name: string, height = DEFAULT_HEIGHT) {
  const json = glb.json;
  const bones = needBones(json, name);
  const world = restWorld(json, true);
  const place = (bone: Bone) => at(world[bones[bone]!]!);
  const up = place("head").sub(place("hips")).normalize();
  if (up.y < 0.7) throw new EngineError("invalid_input", `${name} isn't standing up with Y up: turn it upright first.`);
  const left = place("leftUpperArm").sub(place("rightUpperArm")).add(place("leftUpperLeg").sub(place("rightUpperLeg")));
  const forward = new Vector3().crossVectors(left, up);
  // A turn in (-180°, 180°].
  let yaw = -Math.atan2(forward.x, forward.z);
  if (yaw <= -Math.PI + 1e-9) yaw += 2 * Math.PI;
  const quarter = Math.round(yaw / (Math.PI / 2)) * (Math.PI / 2);
  if (Math.abs(yaw - quarter) < (3 * Math.PI) / 180) yaw = quarter;
  const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);

  const { min, max } = boundsOf(glb, world);
  const tall = max.y - min.y;
  if (!(tall > 0)) throw new EngineError("invalid_input", `${name} has no height.`);
  const scale = height / tall;
  const hips = place("hips").applyQuaternion(turn).multiplyScalar(scale);
  const translation = new Vector3(-hips.x, -min.y * scale, -hips.z);

  // One node above everything holds the correction, so the model's own nodes and clips stay as they were.
  const scene = json.scenes?.[json.scene ?? 0];
  if (!scene) throw new EngineError("invalid_input", `${name} has no scene.`);
  let root = characterOf(json)?.root;
  if (root === undefined || json.nodes![root]?.name !== ROOT_NAME) {
    json.nodes!.push({ name: ROOT_NAME, children: scene.nodes ?? [] });
    root = json.nodes!.length - 1;
    scene.nodes = [root];
  }
  const node = json.nodes![root]!;
  delete node.matrix;
  node.translation = translation.toArray().map(round);
  node.rotation = turn.toArray().map(round);
  node.scale = [round(scale), round(scale), round(scale)];

  // Profile names, moving aside any other node that had one of them.
  const mapped = new Map<number, string>(Object.entries(bones).filter(([, index]) => index !== undefined).map(([bone, index]) => [index!, BONES[bone as Bone]]));
  const taken = new Set(mapped.values());
  json.nodes!.forEach((each, index) => {
    const wanted = mapped.get(index);
    if (wanted) each.name = wanted;
    else if (each.name && taken.has(each.name)) each.name = `${each.name}_original`;
  });
  const names = new Set<string>();
  json.animations?.forEach((animation, index) => {
    let clip = clipName(animation.name, index);
    for (let n = 2; names.has(clip); n++) clip = `${clipName(animation.name, index)}_${n}`;
    names.add(clip);
    animation.name = clip;
  });

  const info: CharacterInfo = { profile: PROFILE, root, height: round(height), yawDegrees: round((yaw * 180) / Math.PI), scale: round(scale), pose: poseOf(world, bones) };
  json.asset.extras = { ...json.asset.extras, tibumCharacter: info };
  return { info, bones: mapped.size };
}
const restIn = (pose: "T" | "A") => (pose === "A" ? "an A-pose" : "a T-pose");
const round = (value: number) => Math.round(value * 1e6) / 1e6 || 0;

/** What a model is as a character: its bones on the profile, size, facing, pose and clips. */
export function inspect(glb: Glb) {
  const { json } = glb;
  const { bones, missing } = profileOf(json);
  const info = characterOf(json);
  const world = restWorld(json);
  const { min, max } = boundsOf(glb, world);
  const clips = (json.animations ?? []).map((animation, index) => ({
    name: animation.name ?? `clip_${index + 1}`,
    seconds: round(Math.max(0, ...animation.samplers.map((sampler) => json.accessors?.[sampler.input]?.max?.[0] ?? 0))),
  }));
  return {
    profile: info?.profile,
    ready: Boolean(info) && !missing.length && Object.entries(bones).every(([bone, index]) => json.nodes![index!]!.name === BONES[bone as Bone]),
    bones: Object.fromEntries((Object.keys(BONES) as Bone[]).filter((bone) => bones[bone] !== undefined).map((bone) => [bone, json.nodes![bones[bone]!]!.name ?? `node ${bones[bone]}`])),
    missing,
    height: Math.round((max.y - min.y) * 100) / 100,
    ...(missing.length ? {} : { pose: poseOf(world, bones as Record<Bone, number>) }),
    ...(info ? { yawDegrees: info.yawDegrees, scale: info.scale } : {}),
    clips,
  };
}

/** A channel's value at a time, from its keyframes (LINEAR, STEP, or CUBICSPLINE through its key values). */
function sampler(glb: Glb, sampler: Gltf["animations"] extends (infer A)[] | undefined ? A extends { samplers: (infer S)[] } ? S : never : never, size: number) {
  const times = readAccessor(glb, sampler.input);
  const values = readAccessor(glb, sampler.output);
  const cubic = sampler.interpolation === "CUBICSPLINE";
  const value = (key: number) => Array.from(values.subarray((cubic ? key * 3 + 1 : key) * size, (cubic ? key * 3 + 2 : key + 1) * size));
  return {
    times,
    at(time: number): number[] {
      if (time <= times[0]!) return value(0);
      if (time >= times[times.length - 1]!) return value(times.length - 1);
      let low = 0;
      let high = times.length - 1;
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (times[middle]! <= time) low = middle;
        else high = middle;
      }
      if (sampler.interpolation === "STEP") return value(low);
      const share = (time - times[low]!) / (times[high]! - times[low]!);
      const from = value(low);
      const to = value(high);
      if (size === 4) return new Quaternion().fromArray(from).slerp(new Quaternion().fromArray(to), share).toArray();
      return from.map((each, index) => each + (to[index]! - each) * share);
    },
  };
}

/** The world turn that brings each bone's rest from `world` to the profile's T-pose. */
function toTPose(world: Matrix4[], bones: Record<Bone, number | undefined>): Partial<Record<Bone, Quaternion>> {
  const turns: Partial<Record<Bone, Quaternion>> = {};
  for (const bone of Object.keys(BONES) as Bone[]) {
    if (bones[bone] === undefined) continue;
    const rule = T_POSE[bone];
    const next = rule?.[0].find((each) => bones[each] !== undefined);
    if (rule && next !== undefined) {
      const direction = at(world[bones[next]!]!).sub(at(world[bones[bone]!]!));
      turns[bone] = direction.lengthSq() > 1e-12 ? new Quaternion().setFromUnitVectors(direction.normalize(), new Vector3(...rule[1])) : new Quaternion();
    }
  }
  for (const bone of Object.keys(BONES) as Bone[]) {
    if (bones[bone] === undefined || turns[bone]) continue;
    let follows = FOLLOWS[bone];
    while (follows && !turns[follows]) follows = FOLLOWS[follows];
    turns[bone] = follows ? turns[follows]!.clone() : new Quaternion();
  }
  return turns;
}

/**
 * Puts `from`'s clips on `glb`: each frame, every bone of the source turns from its T-pose by some turn in the
 * world, and the same bone of the target is given that turn from its own T-pose. The hips move as far, scaled by
 * how high each character's hips are. A clip of the same name on the target is replaced.
 */
export function animate(glb: Glb, from: Glb, names: { model: string; from: string }, options: { clips?: string[]; as?: string; inPlace?: boolean } = {}) {
  for (const [model, label] of [[glb, names.model], [from, names.from]] as const)
    if (!characterOf(model.json)) throw new EngineError("invalid_input", `${label} isn't a prepared character: run \`omg character prepare ${label}\` first.`);
  const target = glb.json;
  const source = from.json;
  const targetBones = needBones(target, names.model);
  const sourceBones = needBones(source, names.from);
  const targetWorld = restWorld(target);
  const sourceWorld = restWorld(source);
  const targetTPose = toTPose(targetWorld, targetBones);
  const sourceTPose = toTPose(sourceWorld, sourceBones);
  const shared = (Object.keys(BONES) as Bone[]).filter((bone) => targetBones[bone] !== undefined && sourceBones[bone] !== undefined);
  const restTurn = (world: Matrix4[], node: number) => turnOf(world[node]!);
  const hipsRatio = at(targetWorld[targetBones.hips]!).y / Math.max(1e-6, at(sourceWorld[sourceBones.hips]!).y);

  const available = (source.animations ?? []).map((animation, index) => ({ animation, name: clipName(animation.name, index) }));
  const wanted = options.clips?.length ? options.clips.map((clip) => available.find((each) => each.name === clipName(clip, 0)) ?? fail(clip)) : available;
  function fail(clip: string): never {
    throw new EngineError("not_found", `${names.from} has no clip ${clip}; it has ${available.map((each) => each.name).join(", ") || "none"}.`);
  }
  if (!wanted.length) throw new EngineError("invalid_input", `${names.from} has no clips.`);
  if (options.as && wanted.length > 1) throw new EngineError("invalid_input", "Name one clip at a time with --as.");

  const sourceOrder = topDown(source);
  const sourceParents = parentsOf(source);
  const targetOrder = topDown(target);
  const targetParents = parentsOf(target);
  const targetBoneOf = new Map(shared.map((bone) => [targetBones[bone]!, bone]));
  const added: string[] = [];
  for (const { animation, name } of wanted) {
    const channels = animation.channels.filter((channel) => channel.target.node !== undefined && (channel.target.path === "rotation" || channel.target.path === "translation"));
    const samplers = new Map(channels.map((channel) => [`${channel.target.node}/${channel.target.path}`, sampler(from, animation.samplers[channel.sampler]!, channel.target.path === "rotation" ? 4 : 3)]));
    const times = Float32Array.from(new Set([...samplers.values()].flatMap((each) => Array.from(each.times)))).sort();
    if (!times.length) throw new EngineError("invalid_input", `${names.from}'s clip ${name} moves no bones.`);
    const movesHips = samplers.has(`${sourceBones.hips}/translation`);
    const turns = new Map(shared.map((bone) => [bone, new Float32Array(times.length * 4)]));
    const hipsPath = new Float32Array(times.length * 3);
    const hipsParent = targetParents[targetBones.hips]! < 0 ? new Matrix4() : targetWorld[targetParents[targetBones.hips]!]!.clone().invert();
    const sourceHipsRest = at(sourceWorld[sourceBones.hips]!);
    const targetHipsRest = at(targetWorld[targetBones.hips]!);

    times.forEach((time, frame) => {
      // The source posed at this time, in its world.
      const sourceNow: Matrix4[] = [];
      for (const node of sourceOrder) {
        const rest = localOf(source.nodes![node]!);
        const rotation = samplers.get(`${node}/rotation`);
        const translation = samplers.get(`${node}/translation`);
        if (rotation) rest.rotation.fromArray(rotation.at(time)).normalize();
        if (translation) rest.position.fromArray(translation.at(time));
        const local = new Matrix4().compose(rest.position, rest.rotation, rest.scale);
        sourceNow[node] = sourceParents[node]! < 0 ? local : sourceNow[sourceParents[node]!]!.clone().multiply(local);
      }
      // The target, top down: a shared bone takes the source's turn from the T-pose; any other node keeps its rest.
      const targetNow: Quaternion[] = [];
      for (const node of targetOrder) {
        const parent = targetParents[node]! < 0 ? new Quaternion() : targetNow[targetParents[node]!]!;
        const bone = targetBoneOf.get(node);
        if (!bone) {
          targetNow[node] = parent.clone().multiply(localOf(target.nodes![node]!).rotation);
          continue;
        }
        const sourceNode = sourceBones[bone]!;
        const fromTPose = turnOf(sourceNow[sourceNode]!).multiply(sourceTPose[bone]!.clone().multiply(restTurn(sourceWorld, sourceNode)).invert());
        const wantedTurn = fromTPose.multiply(targetTPose[bone]!.clone().multiply(restTurn(targetWorld, node)));
        targetNow[node] = wantedTurn;
        const local = parent.clone().invert().multiply(wantedTurn).normalize();
        turns.get(bone)!.set(local.toArray(), frame * 4);
      }
      if (movesHips) {
        const moved = at(sourceNow[sourceBones.hips]!).sub(sourceHipsRest).multiplyScalar(hipsRatio);
        if (options.inPlace) moved.x = moved.z = 0;
        hipsPath.set(targetHipsRest.clone().add(moved).applyMatrix4(hipsParent).toArray(), frame * 3);
      }
    });

    const input = addAccessor(glb, times, "SCALAR");
    const out: Gltf["animations"] = [{ name: options.as ? clipName(options.as, 0) : name, channels: [], samplers: [] }];
    const clip = out[0]!;
    for (const bone of shared) {
      const values = turns.get(bone)!;
      const rest = localOf(target.nodes![targetBones[bone]!]!).rotation;
      // A bone that never leaves its rest needs no channel.
      let still = true;
      for (let frame = 0; frame < times.length && still; frame++) still = Math.abs(new Quaternion().fromArray(values, frame * 4).dot(rest)) > 1 - 1e-7;
      if (still) continue;
      clip.samplers.push({ input, output: addAccessor(glb, values, "VEC4"), interpolation: "LINEAR" });
      clip.channels.push({ sampler: clip.samplers.length - 1, target: { node: targetBones[bone]!, path: "rotation" } });
    }
    if (movesHips) {
      clip.samplers.push({ input, output: addAccessor(glb, hipsPath, "VEC3"), interpolation: "LINEAR" });
      clip.channels.push({ sampler: clip.samplers.length - 1, target: { node: targetBones.hips, path: "translation" } });
    }
    target.animations = [...(target.animations ?? []).filter((each) => each.name !== clip.name), clip];
    added.push(clip.name!);
  }
  return added;
}

export function characterModule(): EngineModule {
  return ({ catalog }) => {
    const lock = keyedLock();
    const open = async (cwd: string | undefined, given: string) => {
      const root = await projectRoot(cwd ?? process.cwd());
      const file = path.resolve(root, given);
      if (!/\.glb$/i.test(file)) throw new EngineError("invalid_input", `${given} isn't a .glb: characters are .glb models.`);
      const bytes = await readFile(file).catch((cause: NodeJS.ErrnoException) => {
        throw cause.code === "ENOENT" ? new EngineError("not_found", `There is no ${given}.`) : cause;
      });
      const name = relative(root, file);
      return { root, file, name, glb: readGlb(bytes, name) };
    };
    const describe = (name: string, seen: ReturnType<typeof inspect>) =>
      [
        seen.ready ? `${name}: a ${PROFILE} character, ${seen.height} m tall, facing +Z, rest in ${restIn(seen.pose!)}.` : seen.missing.length ? `${name}: not a humanoid Tibum knows; no ${seen.missing.join(", ")}.` : `${name}: a humanoid skeleton, ${seen.height} tall, not prepared yet: omg character prepare ${name}.`,
        `Bones: ${Object.entries(seen.bones).map(([bone, node]) => (node === BONES[bone as Bone] ? bone : `${bone} (${node})`)).join(", ") || "none"}.`,
        seen.clips.length ? `Clips: ${seen.clips.map((clip) => `${clip.name} (${clip.seconds}s)`).join(", ")}.` : "No clips.",
      ].join("\n");

    catalog.register(
      defineEntry({
        name: "character_check",
        command: ["character", "check"],
        summary: "Say whether a model is a character Tibum can animate",
        description: `Reads a .glb's skeleton: which of the ${PROFILE} profile's bones it has (from its VRM humanoid, or from bone names as Mixamo, VRoid, Unreal, Unity, Blender and Tripo spell them), how tall it is, how its arms rest, and its clips.`,
        risk: "read",
        scope: "project",
        positional: ["model"],
        input: Type.Object({ model: Type.String({ minLength: 1, maxLength: 1000, description: "The .glb, relative to the project or absolute" }) }),
        async run(input, context) {
          const { name, glb } = await open(context.cwd, input.model);
          const seen = inspect(glb);
          return { text: describe(name, seen), data: { model: name, ...seen } };
        },
      }),
      defineEntry({
        name: "character_prepare",
        command: ["character", "prepare"],
        summary: "Ready a rigged humanoid to share clips with every other character",
        description: [
          `Renames its bones to the ${PROFILE} profile (VRoid's J_Bip_* names, as VRM models have them), turns it to face +Z with Y up, scales it to --height metres and puts its feet on the ground at the origin, with one node above it (${ROOT_NAME}) holding that correction. Its clips are renamed as games ask for them ("Armature|Walk" → walk).`,
          "Doing it again only redoes the correction. Then omg character animate puts any prepared character's clips on it, and omg scene add puts it in a three.js game: play a clip with an AnimationMixer, by name.",
        ].join(" "),
        risk: "write",
        scope: "project",
        positional: ["model"],
        input: Type.Object({
          model: Type.String({ minLength: 1, maxLength: 1000, description: "The rigged .glb, relative to the project or absolute" }),
          height: Type.Optional(Type.Number({ minimum: 0.05, maximum: 100, description: `How tall, in metres (${DEFAULT_HEIGHT} by default)` })),
          to: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "Write the character here instead of over the model" })),
        }),
        async run(input, context) {
          const { root, file, name, glb } = await open(context.cwd, input.model);
          const out = input.to ? path.resolve(root, input.to) : file;
          if (!/\.glb$/i.test(out)) throw new EngineError("invalid_input", `${input.to} isn't a .glb.`);
          return lock(out, async () => {
            const { info, bones } = prepare(glb, name, input.height);
            await writeAtomicAsync(out, writeGlb(glb));
            const turned = info.yawDegrees ? `turned ${info.yawDegrees}° to face +Z, ` : "";
            return {
              text: `${relative(root, out)}: ${bones} bones on ${PROFILE}, ${turned}${info.height} m tall (×${info.scale}), rest in ${restIn(info.pose)}.${info.pose === "A" ? " Clips are retargeted through each character's T-pose, so it takes T-pose clips too." : ""}`,
              data: { model: relative(root, out), bones, ...info, ...(glb.json.animations?.length ? { clips: glb.json.animations.map((animation) => animation.name) } : {}) },
              files: [out],
            };
          });
        },
      }),
      defineEntry({
        name: "character_animate",
        command: ["character", "animate"],
        summary: "Put clips from one character on another",
        description: `Retargets clips from a prepared character (--from) onto a prepared character: through each one's T-pose, so characters of different builds, rigs and rest poses share clips. The hips move as far as the target's legs make it. A clip of the same name is replaced. Both must have been through omg character prepare.`,
        risk: "write",
        scope: "project",
        positional: ["model"],
        input: Type.Object({
          model: Type.String({ minLength: 1, maxLength: 1000, description: "The character to animate (.glb), relative to the project or absolute" }),
          from: Type.String({ minLength: 1, maxLength: 1000, description: "The character whose clips to take (.glb)" }),
          clips: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 100, description: "Only these clips (all by default)" })),
          as: Type.Optional(Type.String({ minLength: 1, maxLength: 200, description: "The name the one clip taken gets" })),
          inPlace: Type.Optional(Type.Boolean({ description: "Keep the hips over the origin, for clips the game moves itself" })),
        }),
        async run(input, context) {
          const target = await open(context.cwd, input.model);
          const source = await open(context.cwd, input.from);
          return lock(target.file, async () => {
            const added = animate(target.glb, source.glb, { model: target.name, from: source.name }, { ...(input.clips ? { clips: input.clips } : {}), ...(input.as ? { as: input.as } : {}), ...(input.inPlace ? { inPlace: true } : {}) });
            await writeAtomicAsync(target.file, writeGlb(target.glb));
            return {
              text: `${target.name} plays ${added.join(", ")} now, from ${source.name}.`,
              data: { model: target.name, from: source.name, clips: added, all: (target.glb.json.animations ?? []).map((animation) => animation.name) },
              files: [target.file],
            };
          });
        },
      }),
    );
    return { stop: async () => {} };
  };
}
