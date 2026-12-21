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
import { FORMATS, importModel } from "./import.ts";
import { look, lookRows, MOMENTS } from "./look.ts";
import { SPRITE_VIEWS, type SpriteView, sprites } from "./sprites.ts";
import { builtInMotion, CLIPS } from "./motion.ts";
import { type Bone, BONES, PROFILE } from "./profile.ts";
import { autoRig, unskin } from "./rig.ts";
import { wardrobeEntries } from "./wardrobe.ts";
import { workshopEntries } from "./workshop.ts";
import { addAccessor, type Glb, type Gltf, localOf, Matrix4, parentsOf, Quaternion, readAccessor, readGlb, sceneBounds, topDown, Vector3, writeGlb } from "./glb.ts";

const ROOT_NAME = "tibum_character";
const DEFAULT_HEIGHT = 1.7;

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

/** How a model's skeleton maps onto the profile: from its VRM humanoid when it has one, otherwise from bone names; none without one. */
export function bonesOf(json: Gltf): Partial<Record<Bone, number>> {
  const joints = new Set((json.skins ?? []).flatMap((skin) => skin.joints));
  if (!joints.size) return {};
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
  if (!json.skins?.length) throw new EngineError("invalid_input", `${name} has no skeleton: omg character rig ${name} gives it one.`);
  if (missing.length) throw new EngineError("invalid_input", `${name}'s skeleton isn't a humanoid one OpenStage knows: no ${missing.join(", ")}. Name its bones as Mixamo, VRM or Unreal do.`);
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

/** A model's clips: how long each is and, when it says so, what it means to a game. */
export const clipsOf = (json: Gltf) =>
  (json.animations ?? []).map((animation, index) => {
    const meaning = (animation.extras?.tibum ?? {}) as { loop?: boolean; metresPerSecond?: number; footsteps?: { left: number; right: number } };
    return {
      name: animation.name ?? `clip_${index + 1}`,
      seconds: Math.round(Math.max(0, ...animation.samplers.map((sampler) => json.accessors?.[sampler.input]?.max?.[0] ?? 0)) * 100) / 100,
      ...(meaning.loop !== undefined ? { loop: meaning.loop } : {}),
      ...(meaning.metresPerSecond ? { metresPerSecond: meaning.metresPerSecond } : {}),
      ...(meaning.footsteps ? { footsteps: meaning.footsteps } : {}),
    };
  });

/** What a model is as a character: its bones on the profile, size, facing, pose and clips. */
export function inspect(glb: Glb) {
  const { json } = glb;
  const { bones, missing } = profileOf(json);
  const info = characterOf(json);
  const world = restWorld(json);
  const { min, max } = boundsOf(glb, world);
  const clips = clipsOf(json);
  const height = Math.round((max.y - min.y) * 100) / 100;
  // What a game holds it by: where things attach, and the capsule it collides as.
  const sockets = Object.fromEntries(
    (
      [
        ["head", "head"],
        ["leftHand", "leftHand"],
        ["rightHand", "rightHand"],
        ["leftFoot", "leftFoot"],
        ["rightFoot", "rightFoot"],
        ["back", bones.upperChest !== undefined ? "upperChest" : bones.chest !== undefined ? "chest" : "spine"],
      ] as [string, Bone][]
    )
      .filter(([, bone]) => bones[bone] !== undefined)
      .map(([socket, bone]) => [socket, json.nodes![bones[bone]!]!.name ?? `node ${bones[bone]}`]),
  );
  const radius = Math.round(Math.min(0.3 * height, Math.max(0.1 * height, ((max.z - min.z) / 2) * 1.1)) * 100) / 100;
  return {
    profile: info?.profile,
    skinned: Boolean(json.skins?.length),
    ready: Boolean(info) && !missing.length && Object.entries(bones).every(([bone, index]) => json.nodes![index!]!.name === BONES[bone as Bone]),
    bones: Object.fromEntries((Object.keys(BONES) as Bone[]).filter((bone) => bones[bone] !== undefined).map((bone) => [bone, json.nodes![bones[bone]!]!.name ?? `node ${bones[bone]}`])),
    missing,
    height,
    ...(missing.length ? {} : { pose: poseOf(world, bones as Record<Bone, number>) }),
    ...(info ? { yawDegrees: info.yawDegrees, scale: info.scale, sockets, capsule: { radius, height, centreY: Math.round(((min.y + max.y) / 2) * 100) / 100 } } : {}),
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
 * A clip as the profile sees it: each frame, every bone's turn in the world away from its T-pose (facing +Z), and how
 * far the hips are from rest, in hips heights. Any character of the profile can play it.
 */
export interface Motion {
  name: string;
  times: Float32Array;
  turns: Partial<Record<Bone, Quaternion[]>>;
  hips?: Vector3[];
  /** Keep the lowest foot on the ground each frame (the hips' offset then only adds height above it, as in a jump). */
  grounded?: boolean;
  /** What the clip means to a game, kept with it: whether it loops, how fast it travels. */
  extras?: Record<string, unknown>;
}

/** The character's hips height above its feet, in its world. */
export const hipsHeightOf = (glb: Glb, name: string) => at(restWorld(glb.json)[needBones(glb.json, name).hips]!).y;

/**
 * Puts a motion on a prepared character as a clip: each bone it turns is given that turn from the character's own
 * T-pose; the others keep their rest under their parent. A clip of the same name is replaced.
 */
export function writeMotion(glb: Glb, name: string, motion: Motion): string {
  if (!characterOf(glb.json)) throw new EngineError("invalid_input", `${name} isn't a prepared character: run \`omg character prepare ${name}\` first.`);
  const target = glb.json;
  const bones = needBones(target, name);
  const world = restWorld(target);
  const tPose = toTPose(world, bones);
  const order = topDown(target);
  const parents = parentsOf(target);
  const moved = (Object.keys(BONES) as Bone[]).filter((bone) => bones[bone] !== undefined && motion.turns[bone]);
  const boneOf = new Map(moved.map((bone) => [bones[bone]!, bone]));
  const frames = motion.times.length;
  const turns = new Map(moved.map((bone) => [bone, new Float32Array(frames * 4)]));
  const hipsRest = at(world[bones.hips]!);
  const hipsParent = parents[bones.hips]! < 0 ? new Matrix4() : world[parents[bones.hips]!]!.clone().invert();
  const hipsPath = new Float32Array(frames * 3);
  const feet = (["leftFoot", "rightFoot", "leftToes", "rightToes"] as Bone[]).filter((bone) => bones[bone] !== undefined).map((bone) => bones[bone]!);
  const lowest = (place: (node: number) => Vector3) => Math.min(...feet.map((node) => place(node).y));
  const groundAtRest = lowest((node) => at(world[node]!));
  for (let frame = 0; frame < frames; frame++) {
    const now: Quaternion[] = [];
    for (const node of order) {
      const parent = parents[node]! < 0 ? new Quaternion() : now[parents[node]!]!;
      const bone = boneOf.get(node);
      if (!bone) {
        now[node] = parent.clone().multiply(localOf(target.nodes![node]!).rotation);
        continue;
      }
      now[node] = motion.turns[bone]![frame]!.clone().multiply(tPose[bone]!.clone().multiply(turnOf(world[node]!)));
      turns.get(bone)!.set(parent.clone().invert().multiply(now[node]!).normalize().toArray(), frame * 4);
    }
    if (motion.hips) {
      const offset = motion.hips[frame]!.clone().multiplyScalar(hipsRest.y);
      if (motion.grounded) {
        // Where the feet are with the hips at rest: lift or lower the hips so the lowest one is where it rests.
        const posed: Matrix4[] = [];
        for (const node of order) {
          const rest = localOf(target.nodes![node]!);
          const bone = boneOf.get(node);
          if (bone) rest.rotation.fromArray(turns.get(bone)!, frame * 4);
          const local = new Matrix4().compose(rest.position, rest.rotation, rest.scale);
          posed[node] = parents[node]! < 0 ? local : posed[parents[node]!]!.clone().multiply(local);
        }
        offset.y += groundAtRest - lowest((node) => at(posed[node]!));
      }
      hipsPath.set(hipsRest.clone().add(offset).applyMatrix4(hipsParent).toArray(), frame * 3);
    }
  }

  const input = addAccessor(glb, motion.times, "SCALAR");
  const clip: NonNullable<Gltf["animations"]>[number] = { name: motion.name, channels: [], samplers: [], ...(motion.extras ? { extras: motion.extras } : {}) };
  for (const bone of moved) {
    const values = turns.get(bone)!;
    const rest = localOf(target.nodes![bones[bone]!]!).rotation;
    // A bone that never leaves its rest needs no channel.
    let still = true;
    for (let frame = 0; frame < frames && still; frame++) still = Math.abs(new Quaternion().fromArray(values, frame * 4).dot(rest)) > 1 - 1e-7;
    if (still) continue;
    clip.samplers.push({ input, output: addAccessor(glb, values, "VEC4"), interpolation: "LINEAR" });
    clip.channels.push({ sampler: clip.samplers.length - 1, target: { node: bones[bone]!, path: "rotation" } });
  }
  if (motion.hips) {
    clip.samplers.push({ input, output: addAccessor(glb, hipsPath, "VEC3"), interpolation: "LINEAR" });
    clip.channels.push({ sampler: clip.samplers.length - 1, target: { node: bones.hips, path: "translation" } });
  }
  target.animations = [...(target.animations ?? []).filter((each) => each.name !== clip.name), clip];
  return motion.name;
}

/**
 * Puts `from`'s clips on `glb`: each frame, every bone of the source turns from its T-pose by some turn in the
 * world, and the same bone of the target is given that turn from its own T-pose. The hips move as far, in hips heights.
 */
export function animate(glb: Glb, from: Glb, names: { model: string; from: string }, options: { clips?: string[]; as?: string; inPlace?: boolean } = {}) {
  for (const [model, label] of [[glb, names.model], [from, names.from]] as const)
    if (!characterOf(model.json)) throw new EngineError("invalid_input", `${label} isn't a prepared character: run \`omg character prepare ${label}\` first.`);
  const source = from.json;
  const sourceBones = needBones(source, names.from);
  needBones(glb.json, names.model);
  const sourceWorld = restWorld(source);
  const sourceTPose = toTPose(sourceWorld, sourceBones);
  const mapped = (Object.keys(BONES) as Bone[]).filter((bone) => sourceBones[bone] !== undefined);
  const sourceHipsRest = at(sourceWorld[sourceBones.hips]!);

  const available = (source.animations ?? []).map((animation, index) => ({ animation, name: clipName(animation.name, index) }));
  const wanted = options.clips?.length ? options.clips.map((clip) => available.find((each) => each.name === clipName(clip, 0)) ?? fail(clip)) : available;
  function fail(clip: string): never {
    throw new EngineError("not_found", `${names.from} has no clip ${clip}; it has ${available.map((each) => each.name).join(", ") || "none"}.`);
  }
  if (!wanted.length) throw new EngineError("invalid_input", `${names.from} has no clips.`);
  if (options.as && wanted.length > 1) throw new EngineError("invalid_input", "Name one clip at a time with --as.");

  const order = topDown(source);
  const parents = parentsOf(source);
  return wanted.map(({ animation, name }) => {
    const channels = animation.channels.filter((channel) => channel.target.node !== undefined && (channel.target.path === "rotation" || channel.target.path === "translation"));
    const samplers = new Map(channels.map((channel) => [`${channel.target.node}/${channel.target.path}`, sampler(from, animation.samplers[channel.sampler]!, channel.target.path === "rotation" ? 4 : 3)]));
    const times = Float32Array.from(new Set([...samplers.values()].flatMap((each) => Array.from(each.times)))).sort();
    if (!times.length) throw new EngineError("invalid_input", `${names.from}'s clip ${name} moves no bones.`);
    const movesHips = samplers.has(`${sourceBones.hips}/translation`);
    const motion: Motion = { name: options.as ? clipName(options.as, 0) : name, times, turns: Object.fromEntries(mapped.map((bone) => [bone, []])), ...(movesHips ? { hips: [] } : {}), ...(animation.extras ? { extras: animation.extras } : {}) };
    for (const time of times) {
      // The source posed at this time, in its world.
      const now: Matrix4[] = [];
      for (const node of order) {
        const rest = localOf(source.nodes![node]!);
        const rotation = samplers.get(`${node}/rotation`);
        const translation = samplers.get(`${node}/translation`);
        if (rotation) rest.rotation.fromArray(rotation.at(time)).normalize();
        if (translation) rest.position.fromArray(translation.at(time));
        const local = new Matrix4().compose(rest.position, rest.rotation, rest.scale);
        now[node] = parents[node]! < 0 ? local : now[parents[node]!]!.clone().multiply(local);
      }
      for (const bone of mapped) {
        const node = sourceBones[bone]!;
        motion.turns[bone]!.push(turnOf(now[node]!).multiply(sourceTPose[bone]!.clone().multiply(turnOf(sourceWorld[node]!)).invert()));
      }
      if (motion.hips) {
        const moved = at(now[sourceBones.hips]!).sub(sourceHipsRest).divideScalar(Math.max(1e-6, sourceHipsRest.y));
        if (options.inPlace) moved.x = moved.z = 0;
        motion.hips.push(moved);
      }
    }
    return writeMotion(glb, names.model, motion);
  });
}

/** Gives a prepared character OpenStage's own clips, or those of them named. */
export function giveOwnClips(glb: Glb, name: string, options: { clips?: string[]; as?: string }) {
  if (!characterOf(glb.json)) throw new EngineError("invalid_input", `${name} isn't a prepared character: run \`omg character prepare ${name}\` first.`);
  const names = options.clips?.length ? options.clips.map((clip) => clipName(clip, 0)) : Object.keys(CLIPS);
  const unknown = names.filter((clip) => !CLIPS[clip]);
  if (unknown.length) throw new EngineError("not_found", `OpenStage has no clip ${unknown.join(", ")}; it has ${Object.keys(CLIPS).join(", ")}. Give --from for another character's.`);
  if (options.as && names.length > 1) throw new EngineError("invalid_input", "Name one clip at a time with --as.");
  const hips = hipsHeightOf(glb, name);
  return names.map((clip) => writeMotion(glb, name, { ...builtInMotion(clip, hips), ...(options.as ? { name: clipName(options.as, 0) } : {}) }));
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
        seen.ready ? `${name}: a ${PROFILE} character, ${seen.height} m tall, facing +Z, rest in ${restIn(seen.pose!)}.` : !seen.skinned ? `${name}: no skeleton; if it is a humanoid, omg character rig ${name} makes it a character.` : seen.missing.length ? `${name}: not a humanoid OpenStage knows; no ${seen.missing.join(", ")}.` : `${name}: a humanoid skeleton, ${seen.height} tall in its own units, not prepared yet: omg character prepare ${name}.`,
        `Bones: ${Object.entries(seen.bones).map(([bone, node]) => (node === BONES[bone as Bone] ? bone : `${bone} (${node})`)).join(", ") || "none"}.`,
        ...(seen.sockets ? [`Sockets: ${Object.entries(seen.sockets).map(([socket, node]) => `${socket} ${node}`).join(", ")}.`, `Collides as a capsule ${seen.capsule!.radius} m round, ${seen.capsule!.height} m tall.`] : []),
        seen.clips.length
          ? `Clips: ${seen.clips.map((clip) => `${clip.name} (${[`${clip.seconds}s`, ...(clip.loop ? ["loops"] : clip.loop === false ? ["once"] : []), ...(clip.metresPerSecond ? [`moves it ${clip.metresPerSecond} m/s`] : [])].join(", ")})`).join(", ")}.`
          : "No clips: omg character animate gives it OpenStage's.",
      ].join("\n");

    catalog.register(
      defineEntry({
        name: "character_check",
        command: ["character", "check"],
        summary: "Say whether a model is a character OpenStage can animate",
        description: `Reads a .glb's skeleton: which of the ${PROFILE} profile's bones it has (from its VRM humanoid, or from bone names as Mixamo, VRoid, Unreal, Unity, Blender and Tripo spell them), how tall it is, how its arms rest, its clips, and the items omg character attach hung on it.`,
        risk: "read",
        scope: "project",
        positional: ["model"],
        input: Type.Object({ model: Type.String({ minLength: 1, maxLength: 1000, description: "The .glb, relative to the project or absolute" }) }),
        async run(input, context) {
          const { name, glb } = await open(context.cwd, input.model);
          const seen = inspect(glb);
          const items = glb.json.asset.extras?.tibumItems;
          return { text: describe(name, seen), data: { model: name, ...seen, ...(items ? { items } : {}) } };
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
        summary: "Give a character clips: OpenStage's own, or another character's",
        description: `Without --from, gives a prepared character OpenStage's own clips (${Object.keys(CLIPS).join(", ")}), made for its build; each says in the model whether it loops and, for walk and run, how fast the game should move the character so its feet don't slide (omg character check shows it). With --from, retargets another prepared character's clips through each one's T-pose, so characters of different builds, rigs and rest poses share clips; the hips move as far as the target's legs make it. A clip of the same name is replaced.`,
        risk: "write",
        scope: "project",
        positional: ["model"],
        input: Type.Object({
          model: Type.String({ minLength: 1, maxLength: 1000, description: "The character to animate (.glb), relative to the project or absolute" }),
          from: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "The character whose clips to take (.glb); OpenStage's own clips when left out" })),
          clips: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 100, description: "Only these clips (all by default)" })),
          as: Type.Optional(Type.String({ minLength: 1, maxLength: 200, description: "The name the one clip taken gets" })),
          inPlace: Type.Optional(Type.Boolean({ description: "Keep the hips over the origin, for clips the game moves itself" })),
        }),
        async run(input, context) {
          const target = await open(context.cwd, input.model);
          const source = input.from ? await open(context.cwd, input.from) : undefined;
          return lock(target.file, async () => {
            const options = { ...(input.clips ? { clips: input.clips } : {}), ...(input.as ? { as: input.as } : {}), ...(input.inPlace ? { inPlace: true } : {}) };
            const added = source ? animate(target.glb, source.glb, { model: target.name, from: source.name }, options) : giveOwnClips(target.glb, target.name, options);
            await writeAtomicAsync(target.file, writeGlb(target.glb));
            return {
              text: `${target.name} plays ${added.join(", ")} now${source ? `, from ${source.name}` : ""}.`,
              data: { model: target.name, ...(source ? { from: source.name } : {}), clips: added, all: (target.glb.json.animations ?? []).map((animation) => animation.name) },
              files: [target.file],
            };
          });
        },
      }),
      defineEntry({
        name: "model_import",
        command: ["model", "import"],
        summary: "Turn a model of any common format into a .glb, textures inside",
        description: [
          `Reads ${FORMATS.map((each) => `.${each}`).join(", ")} with three.js's loaders, with what it loads from its folder (an .obj's .mtl, textures), and writes one .glb with everything inside, which the scene, characters and games use.`,
          "Says what it found: meshes, materials, a skeleton, clips, its size in metres, and files it asked for that weren't there. A model made in centimetres comes out a hundred times too big: give --scale 0.01.",
          "Writes .tibum/media/<name>.glb unless --to.",
        ].join(" "),
        risk: "write",
        scope: "project",
        positional: ["file"],
        input: Type.Object({
          file: Type.String({ minLength: 1, maxLength: 1000, description: "The model, relative to the project or absolute" }),
          scale: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 1000, description: "Multiply its size by this (0.01 for centimetres)" })),
          to: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "Write the .glb here" })),
        }),
        async run(input, context) {
          const root = await projectRoot(context.cwd ?? process.cwd());
          const file = path.resolve(root, input.file);
          const out = input.to ? path.resolve(root, input.to) : path.join(root, ".tibum", "media", `${path.basename(file, path.extname(file))}.glb`);
          if (!/\.glb$/i.test(out)) throw new EngineError("invalid_input", `${input.to} isn't a .glb.`);
          const model = await importModel(file, input.scale ?? 1);
          await writeAtomicAsync(out, model.glb);
          const shown = relative(root, out);
          const count = (many: number, one: string, more: string) => `${many} ${many === 1 ? one : more}`;
          const found = [count(model.meshes, "mesh", "meshes"), count(model.materials, "material", "materials"), ...(model.bones ? [`a skeleton of ${model.bones} bones`] : []), ...(model.clips.length ? [`clips ${model.clips.join(", ")}`] : [])];
          const tallest = Math.max(...model.size);
          return {
            text: [
              `${shown}: from ${relative(root, file)}, ${found.join(", ")}; ${model.size.join(" × ")} m (wide, tall, deep).`,
              ...(model.missing.length ? [`It asked for ${model.missing.join(", ")}, which ${model.missing.length === 1 ? "isn't" : "aren't"} beside it: put ${model.missing.length === 1 ? "it" : "them"} there and import again, or it goes without.`] : []),
              ...(tallest > 30 ? [`That's ${tallest} m: if it was made in centimetres, import it again with --scale 0.01.`] : []),
              `Next: omg model look ${shown}${model.bones ? `; a humanoid: omg character prepare ${shown}` : model.meshes ? `; a humanoid: omg character rig ${shown}` : ""}.`,
            ].join("\n"),
            data: { model: shown, from: relative(root, file), meshes: model.meshes, materials: model.materials, bones: model.bones, clips: model.clips, size: model.size, missing: model.missing },
            files: [out],
          };
        },
      }),
      defineEntry({
        name: "model_look",
        command: ["model", "look"],
        summary: "Draw a model as a picture to look at: four sides at rest, then its clips",
        description: [
          "Draws a .glb with three.js in the headless browser playtests use, into one PNG: the first row is the model at rest from its front, front-left, left and back; each next row is one clip at four moments, from the front-left, on a ground grid. Open the picture to check a model by eye: which way it faces, that a rig bends where it should, that feet touch the ground, that a clip reads as what it is.",
          "Writes .tibum/looks/<name>.png unless --to.",
        ].join(" "),
        risk: "write",
        scope: "project",
        positional: ["model"],
        input: Type.Object({
          model: Type.String({ minLength: 1, maxLength: 1000, description: "The .glb, relative to the project or absolute" }),
          clips: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 12, description: "Only these clips (the first eight by default)" })),
          to: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "Write the picture here (.png)" })),
        }),
        async run(input, context) {
          const { root, file, name, glb } = await open(context.cwd, input.model);
          const out = input.to ? path.resolve(root, input.to) : path.join(root, ".tibum", "looks", `${path.basename(file, path.extname(file))}.png`);
          if (!/\.png$/i.test(out)) throw new EngineError("invalid_input", `${input.to} isn't a .png.`);
          const rows = lookRows(clipsOf(glb.json), input.clips);
          await writeAtomicAsync(out, await look(writeGlb(glb), rows));
          const shown = relative(root, out);
          return {
            text: `${shown}: ${name} at rest from its front, front-left, left and back${rows.length > 1 ? `; then ${rows.slice(1).map((row) => row.clip).join(", ")}, a row each, at ${MOMENTS.map((share) => share * 100).join(", ")}% through it, from the front-left` : ""}. Open it to look.`,
            data: { model: name, picture: shown, rows: rows.map((row) => ({ ...(row.clip ? { clip: row.clip } : {}), cells: row.cells.map((cell) => cell.label) })) },
            files: [out],
          };
        },
      }),
      defineEntry({
        name: "model_sprites",
        command: ["model", "sprites"],
        summary: "Draw a 3D model as a 2D sprite sheet: a row of frames per clip, from the side",
        description: [
          "For 2D games: draws a .glb's clips (a prepared character's walk, run, jump…; omg character prepare gives it OpenStage's) as a sprite sheet PNG on a transparent background, one row per clip, from the side (--view right, so it faces right) with a flat camera, every frame in one frame so it never jumps or grows. --pixel 32 draws it at 32 pixels and scales it up sharp: pixel art. --tilt looks down from above, for top-down or isometric games.",
          "Beside the PNG, a .json says the frame size, each clip's row, first and last frame and frames per second, which a game (Phaser's spritesheet loader) reads. Writes assets/sprites/<name>.png unless --to.",
        ].join(" "),
        risk: "write",
        scope: "project",
        positional: ["model"],
        input: Type.Object({
          model: Type.String({ minLength: 1, maxLength: 1000, description: "The .glb, relative to the project or absolute" }),
          clips: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 12, description: "Only these clips, in this order (the first eight by default)" })),
          frames: Type.Optional(Type.Integer({ minimum: 1, maximum: 32, description: "Frames per clip (8)" })),
          size: Type.Optional(Type.Integer({ minimum: 16, maximum: 1024, description: "Each frame's side in pixels (128)" })),
          pixel: Type.Optional(Type.Integer({ minimum: 8, maximum: 256, description: "Pixel art: draw at this many pixels a side, then scale up sharp" })),
          view: Type.Optional(Type.Union(Object.keys(SPRITE_VIEWS).map((view) => Type.Literal(view)), { description: `From where: ${Object.keys(SPRITE_VIEWS).join(", ")} (right: it faces right)` })),
          tilt: Type.Optional(Type.Number({ minimum: 0, maximum: 90, description: "Degrees from above (0, level)" })),
          to: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "Write the sheet here (.png)" })),
        }),
        async run(input, context) {
          const { root, file, name, glb } = await open(context.cwd, input.model);
          const stem = path.basename(file, path.extname(file));
          const out = input.to ? path.resolve(root, input.to) : path.join(root, "assets", "sprites", `${stem}.png`);
          if (!/\.png$/i.test(out)) throw new EngineError("invalid_input", `${input.to} isn't a .png.`);
          const size = input.size ?? 128;
          if (input.pixel !== undefined && input.pixel > size) throw new EngineError("invalid_input", `--pixel ${input.pixel} is more than --size ${size}: pixel art is drawn smaller, then scaled up.`);
          const clips = clipsOf(glb.json);
          const chosen = input.clips?.length ? input.clips.map((clip) => clips.find((each) => each.name === clip) ?? missingClip(clip)) : clips.slice(0, 8);
          function missingClip(clip: string): never {
            throw new EngineError("not_found", `${name} has no clip ${clip}; it has ${clips.map((each) => each.name).join(", ") || "none"}.`);
          }
          const frames = input.frames ?? 8;
          const rows = chosen.length
            ? chosen.map((clip) => ({ clip: clip.name, name: clip.name, seconds: clip.seconds, frames, loop: clip.loop !== false }))
            : [{ name: "rest", seconds: 0, frames: 1, loop: false }];
          let view = (input.view ?? "right") as SpriteView;
          let tilt = input.tilt ?? 0;
          // A still thing seen edge-on (a coin lying flat, a sign from the side) draws as a thin line: drawn from where
          // it is widest unless a view was asked for, else told. Its box is enough: across and up as each level view
          // sees them, and from above.
          let thin = "";
          if (!chosen.length && !input.tilt) {
            const { min, max } = sceneBounds(glb);
            const [x, y, z] = [max.x - min.x, max.y - min.y, max.z - min.z];
            const seen: Record<string, [number, number]> = { front: [x, y], back: [x, y], right: [z, y], left: [z, y], "from above (--tilt 90)": [x, z] };
            const fill = ([a, b]: [number, number]) => Math.min(a, b) / Math.max(a, b, 1e-9);
            const here = seen[view];
            if (here && fill(here) < 0.1) {
              const best = Object.entries(seen).sort((a, b) => fill(b[1]) - fill(a[1]))[0]![0];
              const line = `From the ${view} it is a thin line (${Math.round(fill(here) * 100)}% as tall as wide or the other way round)`;
              if (input.view) thin = ` ${line}: draw it ${best.startsWith("from") ? best : `from the ${best} (--view ${best})`}.`;
              else {
                thin = ` ${line}, so it is drawn ${best.startsWith("from") ? "from above (--tilt 90)" : `from the ${best}`}.`;
                if (best.startsWith("from")) tilt = 90;
                else view = best as SpriteView;
              }
            }
          }
          const sheet = await sprites(writeGlb(glb), { rows, size, ...(input.pixel ? { pixel: input.pixel } : {}), view: SPRITE_VIEWS[view], tilt });
          const columns = Math.max(...rows.map((row) => row.frames));
          const shown = relative(root, out);
          const animations = Object.fromEntries(
            rows.map((row, line) => [row.name, { row: line, start: line * columns, end: line * columns + row.frames - 1, frames: row.frames, fps: row.seconds ? Math.max(1, Math.round(row.frames / row.seconds)) : 1, loop: row.loop }]),
          );
          const facts = { image: path.basename(out), frameWidth: size, frameHeight: size, columns, view, animations };
          const json = out.replace(/\.png$/i, ".json");
          await writeAtomicAsync(out, sheet.png);
          await writeAtomicAsync(json, `${JSON.stringify(facts, null, 2)}\n`);
          return {
            text: [
              `${shown}: ${name} ${tilt === 90 && !input.tilt ? "from above" : `from the ${view}`}, ${rows.length === 1 && !chosen.length ? "at rest (it has no clips: omg character prepare gives a humanoid OpenStage's)" : rows.map((row) => `${row.name} (${row.frames} frames)`).join(", ")}; ${size} × ${size} px frames${input.pixel ? `, pixel art from ${input.pixel} px` : ""}, ${sheet.width} × ${sheet.height} px in all.`,
              `${relative(root, json)} says each clip's frames: in Phaser, this.load.spritesheet(key, "${shown}", { frameWidth: ${size}, frameHeight: ${size} }), then an animation per clip from its start to end frame. Look at the sheet before using it.${thin}`,
            ].join("\n"),
            data: { model: name, sheet: shown, json: relative(root, json), ...facts },
            files: [out, json],
          };
        },
      }),
      defineEntry({
        name: "character_rig",
        command: ["character", "rig"],
        summary: "Give a humanoid model a skeleton and OpenStage's clips, on this computer",
        description: [
          `For a model with no skeleton, as a 3D generator makes one from a T-pose picture, or with one OpenStage doesn't know (taken off with its clips): fits the ${PROFILE} skeleton to its body (legs, arms, neck), weights each vertex to the bones near it by bone heat, prepares it (facing +Z, --height metres, feet at the origin) and gives it OpenStage's clips (${Object.keys(CLIPS).join(", ")}).`,
          "It finds which way the model faces from its feet; give --facing when it guesses (it says so). Free and offline. Writes <name>-character.glb beside the model unless --to. Works best on one character standing in a T-pose or an A-pose, arms away from the body.",
        ].join(" "),
        risk: "write",
        scope: "project",
        positional: ["model"],
        input: Type.Object({
          model: Type.String({ minLength: 1, maxLength: 1000, description: "The .glb with no skeleton, relative to the project or absolute" }),
          facing: Type.Optional(Type.Union([Type.Literal("+Z"), Type.Literal("-Z"), Type.Literal("+X"), Type.Literal("-X")], { description: "Which way the model faces as it is" })),
          height: Type.Optional(Type.Number({ minimum: 0.05, maximum: 100, description: `How tall, in metres (${DEFAULT_HEIGHT} by default)` })),
          clips: Type.Optional(Type.Boolean({ description: "Give it OpenStage's clips (yes by default)" })),
          to: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "Write the character here" })),
        }),
        async run(input, context) {
          const { root, file, name, glb } = await open(context.cwd, input.model);
          const out = input.to ? path.resolve(root, input.to) : file.replace(/\.glb$/i, "-character.glb");
          if (!/\.glb$/i.test(out)) throw new EngineError("invalid_input", `${input.to} isn't a .glb.`);
          return lock(out, async () => {
            const skinned = Boolean(glb.json.skins?.length);
            if (skinned && !profileOf(glb.json).missing.length) throw new EngineError("invalid_input", `${name} already has a humanoid skeleton OpenStage knows: run \`omg character prepare ${name}\` instead.`);
            // A skeleton OpenStage can't map goes, and the model is rigged as if it had none.
            if (skinned) unskin(glb);
            const rigged = autoRig(glb, name, input.facing ? { facing: input.facing } : {});
            const { info, bones } = prepare(glb, name, input.height);
            const clips = input.clips === false ? [] : giveOwnClips(glb, name, {});
            await writeAtomicAsync(out, writeGlb(glb));
            const shown = relative(root, out);
            return {
              text: [
                ...(skinned ? [`Its own skeleton isn't one OpenStage knows, so it was taken off with its clips.`] : []),
                `${shown}: ${bones} bones fitted and weighted over ${rigged.points} points, ${info.height} m tall, facing +Z (it faced ${rigged.facing}${rigged.guessed ? ", a guess: its feet don't say; give --facing if it looks backwards" : ""}).`,
                clips.length ? `Clips: ${clips.join(", ")}.` : "No clips: omg character animate gives it OpenStage's.",
                `Next: omg scene add ${shown}${clips.length ? " --clip idle" : ""}.`,
              ].join("\n"),
              data: { model: shown, bones, points: rigged.points, facing: rigged.facing, guessed: rigged.guessed, ...info, clips },
              files: [out],
            };
          });
        },
      }),
      ...wardrobeEntries({ open, lock }),
      ...workshopEntries({ open, lock }),
    );
    return { stop: async () => {} };
  };
}
