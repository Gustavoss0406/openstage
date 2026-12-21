// A skeleton for a humanoid model that has none, made on this computer (docs/decisions.md, "Characters share one
// skeleton"): the profile's 22 joints are fitted to the body's shape (its legs part at the crotch, its arms reach out
// from the shoulders, its neck is where it narrows), and each vertex is weighted to the bones near it by letting each
// bone's heat spread over the surface (bone heat, Baran and Popović's "Automatic Rigging and Animation of 3D
// Characters", 2007), on the mesh's own edges so models with holes and seams work too. For a character standing in a
// T-pose or an A-pose, as a 3D generator makes one from a T-pose picture.
import { EngineError } from "../core/errors.ts";
import { addAccessor, compactGlb, type Glb, type Gltf, Matrix4, Quaternion, readAccessor, Vector3, worldOf } from "./glb.ts";
import { type Bone, BONES, PARENT } from "./profile.ts";

export type Facing = "+Z" | "-Z" | "+X" | "-X";
const YAW: Record<Facing, number> = { "+Z": 0, "-Z": Math.PI, "+X": -Math.PI / 2, "-X": Math.PI / 2 };

const ORDER = Object.keys(BONES) as Bone[];

type Region = "torso" | "leftArm" | "rightArm" | "leftLeg" | "rightLeg";
/** The bones a vertex of each part of the body may follow. */
const ALLOWED: Record<Region, Bone[]> = {
  torso: ["hips", "spine", "chest", "upperChest", "neck", "head", "leftShoulder", "rightShoulder", "leftUpperArm", "rightUpperArm", "leftUpperLeg", "rightUpperLeg"],
  leftArm: ["leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand"],
  rightArm: ["rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand"],
  leftLeg: ["hips", "leftUpperLeg", "leftLowerLeg", "leftFoot", "leftToes"],
  rightLeg: ["hips", "rightUpperLeg", "rightLowerLeg", "rightFoot", "rightToes"],
};

interface Part {
  node: number;
  primitive: NonNullable<Gltf["meshes"]>[number]["primitives"][number];
  /** Each vertex's welded point. */
  points: Int32Array;
}

/** The model's triangles in its world, with vertices at the same place welded into one point. */
function surfaceOf(glb: Glb, name: string) {
  const { json } = glb;
  const world = worldOf(json);
  const raw: { node: number; primitive: Part["primitive"]; positions: Float32Array; triangles: Uint32Array }[] = [];
  const seenMeshes = new Set<number>();
  json.nodes?.forEach((node, index) => {
    if (node.mesh === undefined) return;
    if (seenMeshes.has(node.mesh)) throw new EngineError("invalid_input", `${name} uses one mesh in two places; OpenStage rigs a model whose meshes are each used once.`);
    seenMeshes.add(node.mesh);
    for (const primitive of json.meshes?.[node.mesh]?.primitives ?? []) {
      if ((primitive.mode ?? 4) !== 4 || primitive.attributes.POSITION === undefined) continue;
      const local = readAccessor(glb, primitive.attributes.POSITION);
      const positions = new Float32Array(local.length);
      const point = new Vector3();
      for (let at = 0; at < local.length; at += 3) positions.set(point.fromArray(local, at).applyMatrix4(world[index]!).toArray(), at);
      const triangles = primitive.indices === undefined ? Uint32Array.from({ length: local.length / 3 }, (_, at) => at) : Uint32Array.from(readAccessor(glb, primitive.indices));
      raw.push({ node: index, primitive, positions, triangles });
    }
  });
  if (!raw.length) throw new EngineError("invalid_input", `${name} has no triangles to rig.`);

  let min = new Vector3(Infinity, Infinity, Infinity);
  let max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const { positions } of raw)
    for (let at = 0; at < positions.length; at += 3) {
      min = min.min(new Vector3().fromArray(positions, at));
      max = max.max(new Vector3().fromArray(positions, at));
    }
  const size = max.clone().sub(min).length();
  const grid = size * 1e-5;
  const welded = new Map<string, number>();
  const xyz: number[] = [];
  const edges = new Map<number, Map<number, number>>();
  const triangles: number[] = [];
  const parts: Part[] = raw.map(({ node, primitive, positions, triangles: corners }) => {
    const points = new Int32Array(positions.length / 3);
    for (let vertex = 0; vertex < points.length; vertex++) {
      const key = `${Math.round(positions[vertex * 3]! / grid)},${Math.round(positions[vertex * 3 + 1]! / grid)},${Math.round(positions[vertex * 3 + 2]! / grid)}`;
      let point = welded.get(key);
      if (point === undefined) {
        point = xyz.length / 3;
        welded.set(key, point);
        xyz.push(positions[vertex * 3]!, positions[vertex * 3 + 1]!, positions[vertex * 3 + 2]!);
      }
      points[vertex] = point;
    }
    for (let at = 0; at + 2 < corners.length; at += 3) {
      triangles.push(points[corners[at]!]!, points[corners[at + 1]!]!, points[corners[at + 2]!]!);
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
        const p = points[corners[at + a]!]!;
        const q = points[corners[at + b]!]!;
        if (p === q) continue;
        const [low, high] = p < q ? [p, q] : [q, p];
        if (!edges.has(low)) edges.set(low, new Map());
        edges.get(low)!.set(high, 0);
      }
    }
    return { node, primitive, points };
  });
  return { parts, xyz: Float64Array.from(xyz), triangles: Uint32Array.from(triangles), edges, world, size };
}

/**
 * Points spread evenly over the triangles, `count` of them by area: the body's shape, which a low-poly mesh's own
 * vertices are too sparse to show (a ring of a few vertices has none where a slice looks for one).
 */
function sampleSurface(xyz: Float64Array, triangles: Uint32Array, count: number): Float64Array {
  const areas = new Float64Array(triangles.length / 3);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  let total = 0;
  for (let at = 0; at < areas.length; at++) {
    a.fromArray(xyz, triangles[at * 3]! * 3);
    b.fromArray(xyz, triangles[at * 3 + 1]! * 3).sub(a);
    c.fromArray(xyz, triangles[at * 3 + 2]! * 3).sub(a);
    total += areas[at] = b.cross(c).length() / 2;
  }
  const out: number[] = [];
  let owed = 0;
  let sequence = 0;
  for (let at = 0; at < areas.length; at++) {
    owed += (areas[at]! / (total || 1)) * count;
    for (; owed >= 1; owed--, sequence++) {
      // A low-discrepancy pair folded into the triangle.
      let u = (sequence * 0.7548776662466927) % 1;
      let v = (sequence * 0.5698402909980532) % 1;
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      a.fromArray(xyz, triangles[at * 3]! * 3);
      b.fromArray(xyz, triangles[at * 3 + 1]! * 3).sub(a);
      c.fromArray(xyz, triangles[at * 3 + 2]! * 3).sub(a);
      out.push(...a.addScaledVector(b, u).addScaledVector(c, v).toArray());
    }
  }
  // And the vertices themselves, so thin parts with little area still show.
  return Float64Array.from([...out, ...xyz]);
}

/** Which way the character faces: its arms reach across that, and its toes point along it. */
function facingOf(xyz: Float64Array, low: number, height: number): { facing: Facing; guessed: boolean } {
  const count = xyz.length / 3;
  const spread = (axis: number) => {
    const values: number[] = [];
    for (let point = 0; point < count; point++) {
      const y = xyz[point * 3 + 1]!;
      if (y > low + 0.6 * height && y < low + 0.9 * height) values.push(xyz[point * 3 + axis]!);
    }
    values.sort((a, b) => a - b);
    return values.length ? values[Math.floor(values.length * 0.99)]! - values[Math.floor(values.length * 0.01)]! : 0;
  };
  const sideways = spread(2) > spread(0) * 1.15 ? 2 : 0;
  const forward = sideways === 0 ? 2 : 0;
  const mean = (from: number, to: number) => {
    let sum = 0;
    let n = 0;
    for (let point = 0; point < count; point++) {
      const y = xyz[point * 3 + 1]!;
      if (y >= low + from * height && y <= low + to * height) {
        sum += xyz[point * 3 + forward]!;
        n++;
      }
    }
    return n ? sum / n : 0;
  };
  const toes = mean(0, 0.03) - mean(0.07, 0.12);
  const guessed = Math.abs(toes) < 0.008 * height;
  const positive = guessed || toes > 0;
  return { facing: (forward === 2 ? (positive ? "+Z" : "-Z") : positive ? "+X" : "-X") as Facing, guessed };
}

/** The joints fitted to a body whose surface is sampled at `xyz`, facing +Z with its left at +X; and which part any point is of. */
function fit(xyz: Float64Array, name: string) {
  const count = xyz.length / 3;
  const X = (point: number) => xyz[point * 3]!;
  const Y = (point: number) => xyz[point * 3 + 1]!;
  const Z = (point: number) => xyz[point * 3 + 2]!;
  let low = Infinity;
  let top = -Infinity;
  for (let point = 0; point < count; point++) {
    low = Math.min(low, Y(point));
    top = Math.max(top, Y(point));
  }
  const height = top - low;
  const level = (share: number) => low + share * height;
  const all = Array.from({ length: count }, (_, point) => point);
  const within = (points: number[], from: number, to: number) => points.filter((point) => Y(point) >= from && Y(point) <= to);
  const median = (values: number[]) => (values.length ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]! : 0);
  const centre = (points: number[]) => {
    const sum = new Vector3();
    for (const point of points) sum.add(new Vector3(X(point), Y(point), Z(point)));
    return points.length ? sum.divideScalar(points.length) : sum;
  };
  const cx = median(within(all, level(0.45), level(0.6)).map(X));
  /** How far the body's middle reaches sideways in these points: out to the first gap of air. */
  const halfWidth = (points: number[]) => {
    const sideways = points.map((point) => Math.abs(X(point) - cx)).sort((a, b) => a - b);
    for (let at = 0; at + 1 < sideways.length; at++) if (sideways[at + 1]! - sideways[at]! > 0.02 * height) return sideways[at]!;
    return sideways.at(-1) ?? 0;
  };
  const torsoHalf = halfWidth(within(all, level(0.6), level(0.7)));

  // Arms: what reaches out past the chest above the waist; each one's long axis runs from the shoulder to the hand.
  const region: Region[] = Array.from({ length: count }, () => "torso");
  const isArm = (x: number, y: number, side: 1 | -1) => y > level(0.4) && (x - cx) * side > torsoHalf + 0.01 * height;
  const arm = (side: 1 | -1) => {
    const points = all.filter((point) => isArm(X(point), Y(point), side));
    if (points.length < 20) throw new EngineError("invalid_input", `${name} has no arms OpenStage can find: rig a humanoid standing in a T-pose or an A-pose, arms away from its body.`);
    for (const point of points) region[point] = side > 0 ? "leftArm" : "rightArm";
    const middle = centre(points);
    // The long axis: the direction the points spread most along (power iteration on their covariance).
    const covariance = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const point of points) {
      const d = [X(point) - middle.x, Y(point) - middle.y, Z(point) - middle.z];
      for (let row = 0; row < 3; row++) for (let column = 0; column < 3; column++) covariance[row * 3 + column]! += d[row]! * d[column]!;
    }
    let axis = new Vector3(side, 0, 0);
    for (let step = 0; step < 50; step++) {
      const [a, b, c] = axis.toArray();
      axis = new Vector3(covariance[0]! * a + covariance[1]! * b + covariance[2]! * c, covariance[3]! * a + covariance[4]! * b + covariance[5]! * c, covariance[6]! * a + covariance[7]! * b + covariance[8]! * c).normalize();
    }
    if (axis.x * side < 0) axis.negate();
    const along = points.map((point) => new Vector3(X(point), Y(point), Z(point)).sub(middle).dot(axis));
    const root = Math.min(...along);
    const length = Math.max(...along) - root;
    const at = (share: number) => {
      const near = points.filter((_, index) => Math.abs(along[index]! - (root + share * length)) < 0.04 * length);
      return near.length ? centre(near) : middle.clone().addScaledVector(axis, root + share * length);
    };
    const upper = at(0.03).addScaledVector(axis, -0.05 * length);
    return { upper, lower: at(0.45), hand: at(0.78), tip: middle.clone().addScaledVector(axis, root + length) };
  };
  const left = arm(1);
  const right = arm(-1);

  // Legs: below where the body parts in two at the crotch.
  const inMiddle = all.filter((point) => region[point] === "torso" && Math.abs(X(point) - cx) < torsoHalf * 1.5);
  let crotch = level(0.45);
  for (let y = level(0.55); y > level(0.2); y -= 0.004 * height) {
    const slice = inMiddle.filter((point) => Math.abs(Y(point) - y) < 0.004 * height);
    if (slice.length && !slice.some((point) => Math.abs(X(point) - cx) < 0.012 * height)) {
      crotch = y;
      break;
    }
  }
  const isLeg = (x: number, y: number, side: 1 | -1) => y < crotch && Math.abs(x - cx) < torsoHalf * 1.5 && (x - cx) * side > 0;
  const leg = (side: 1 | -1) => {
    const points = inMiddle.filter((point) => isLeg(X(point), Y(point), side));
    for (const point of points) region[point] = side > 0 ? "leftLeg" : "rightLeg";
    const band = (from: number, to: number) => centre(within(points, from, to));
    const top = band(crotch - 0.06 * height, crotch - 0.01 * height);
    const upper = new Vector3(top.x, crotch + 0.035 * height, top.z);
    const ankle = band(level(0.07), level(0.11));
    const foot = new Vector3(ankle.x, level(0.045), ankle.z);
    const kneeY = (upper.y + foot.y) / 2;
    const knee = band(kneeY - 0.02 * height, kneeY + 0.02 * height).setY(kneeY);
    knee.z += 0.005 * height;
    const front = Math.max(foot.z, ...within(points, low, level(0.04)).map(Z));
    return { upper, lower: knee, foot, toes: new Vector3(foot.x, level(0.015), foot.z + (front - foot.z) * 0.6), tip: new Vector3(foot.x, level(0.015), front) };
  };
  const leftLeg = leg(1);
  const rightLeg = leg(-1);

  // The spine runs from the hips to the neck, which is where the body narrows most above the shoulders.
  const torso = all.filter((point) => region[point] === "torso");
  const zAt = (y: number) => centre(torso.filter((point) => Math.abs(Y(point) - y) < 0.02 * height && Math.abs(X(point) - cx) < torsoHalf)).z;
  const shoulders = Math.max(left.upper.y, right.upper.y);
  let narrow = shoulders + 0.05 * height;
  let narrowest = Infinity;
  for (let y = shoulders + 0.01 * height; y < shoulders + 0.6 * (top - shoulders); y += 0.005 * height) {
    const width = halfWidth(torso.filter((point) => Math.abs(Y(point) - y) < 0.004 * height));
    if (width > 0 && width < narrowest) {
      narrowest = width;
      narrow = y;
    }
  }
  const hipsY = (leftLeg.upper.y + rightLeg.upper.y) / 2 + 0.01 * height;
  const neckY = narrow - 0.25 * (narrow - shoulders);
  const spineAt = (share: number) => {
    const y = hipsY + share * (neckY - hipsY);
    return new Vector3(cx, y, zAt(y));
  };
  const upperChest = spineAt(0.75);
  const headY = narrow + 0.02 * height;
  const joints: Record<Bone, Vector3> = {
    hips: new Vector3(cx, hipsY, zAt(hipsY)),
    spine: spineAt(0.2),
    chest: spineAt(0.5),
    upperChest,
    neck: new Vector3(cx, neckY, zAt(neckY)),
    head: new Vector3(cx, headY, zAt(headY)),
    leftShoulder: new Vector3(cx + (left.upper.x - cx) * 0.3, left.upper.y + 0.01 * height, left.upper.z),
    leftUpperArm: left.upper,
    leftLowerArm: left.lower,
    leftHand: left.hand,
    rightShoulder: new Vector3(cx + (right.upper.x - cx) * 0.3, right.upper.y + 0.01 * height, right.upper.z),
    rightUpperArm: right.upper,
    rightLowerArm: right.lower,
    rightHand: right.hand,
    leftUpperLeg: leftLeg.upper,
    leftLowerLeg: leftLeg.lower,
    leftFoot: leftLeg.foot,
    leftToes: leftLeg.toes,
    rightUpperLeg: rightLeg.upper,
    rightLowerLeg: rightLeg.lower,
    rightFoot: rightLeg.foot,
    rightToes: rightLeg.toes,
  };
  /** Where each bone ends: its child, or the tip of what it carries. */
  const ends: Record<Bone, Vector3> = {
    ...(Object.fromEntries(ORDER.map((bone) => [bone, joints[bone]])) as Record<Bone, Vector3>),
    hips: joints.spine,
    spine: joints.chest,
    chest: joints.upperChest,
    upperChest: joints.neck,
    neck: joints.head,
    head: new Vector3(cx, top, joints.head.z),
    leftShoulder: joints.leftUpperArm,
    leftUpperArm: joints.leftLowerArm,
    leftLowerArm: joints.leftHand,
    leftHand: left.tip,
    rightShoulder: joints.rightUpperArm,
    rightUpperArm: joints.rightLowerArm,
    rightLowerArm: joints.rightHand,
    rightHand: right.tip,
    leftUpperLeg: joints.leftLowerLeg,
    leftLowerLeg: joints.leftFoot,
    leftFoot: joints.leftToes,
    leftToes: leftLeg.tip,
    rightUpperLeg: joints.rightLowerLeg,
    rightLowerLeg: joints.rightFoot,
    rightFoot: joints.rightToes,
    rightToes: rightLeg.tip,
  };
  const regionOf = (x: number, y: number): Region => (isArm(x, y, 1) ? "leftArm" : isArm(x, y, -1) ? "rightArm" : isLeg(x, y, 1) ? "leftLeg" : isLeg(x, y, -1) ? "rightLeg" : "torso");
  return { joints, ends, regionOf, height };
}

/** The distance from a point to a bone's segment. */
function toSegment(point: Vector3, from: Vector3, to: Vector3) {
  const line = to.clone().sub(from);
  const share = line.lengthSq() > 0 ? Math.max(0, Math.min(1, point.clone().sub(from).dot(line) / line.lengthSq())) : 0;
  return point.distanceTo(from.clone().addScaledVector(line, share));
}

/**
 * Each point's weights: for every bone, (L + H) w = H p over the points that may follow it, where L spreads heat
 * along the mesh's edges (weighted by 1 / length²), H is 1 / d² to each point's nearest bone, and p is 1 where that
 * bone is this one. Solved by conjugate gradients with a Jacobi preconditioner.
 */
function weigh(xyz: Float64Array, edges: Map<number, Map<number, number>>, joints: Record<Bone, Vector3>, ends: Record<Bone, Vector3>, region: Region[], height: number) {
  const count = xyz.length / 3;
  const neighbours: number[][] = Array.from({ length: count }, () => []);
  const strengths: number[][] = Array.from({ length: count }, () => []);
  const shortest = 1e-4 * height;
  for (const [a, others] of edges)
    for (const b of others.keys()) {
      const length = Math.max(shortest, Math.hypot(xyz[a * 3]! - xyz[b * 3]!, xyz[a * 3 + 1]! - xyz[b * 3 + 1]!, xyz[a * 3 + 2]! - xyz[b * 3 + 2]!));
      const strength = 1 / (length * length);
      neighbours[a]!.push(b);
      strengths[a]!.push(strength);
      neighbours[b]!.push(a);
      strengths[b]!.push(strength);
    }
  const nearest = new Int32Array(count);
  const heat = new Float64Array(count);
  const point = new Vector3();
  for (let at = 0; at < count; at++) {
    point.set(xyz[at * 3]!, xyz[at * 3 + 1]!, xyz[at * 3 + 2]!);
    let best = Infinity;
    for (const bone of ALLOWED[region[at]!]) {
      const distance = toSegment(point, joints[bone], ends[bone]);
      if (distance < best) {
        best = distance;
        nearest[at] = ORDER.indexOf(bone);
      }
    }
    heat[at] = 1 / Math.max(shortest, best) ** 2;
  }

  const weights = Array.from({ length: ORDER.length }, () => new Float32Array(count));
  ORDER.forEach((bone, index) => {
    const active = new Int32Array(count).fill(-1);
    const members: number[] = [];
    for (let at = 0; at < count; at++) if (ALLOWED[region[at]!].includes(bone)) active[at] = members.push(at) - 1;
    if (!members.length || !members.some((at) => nearest[at] === index)) return;
    const n = members.length;
    const diagonal = new Float64Array(n);
    const b = new Float64Array(n);
    members.forEach((at, row) => {
      diagonal[row] = heat[at]! + strengths[at]!.reduce((sum, strength) => sum + strength, 0);
      b[row] = nearest[at] === index ? heat[at]! : 0;
    });
    const multiply = (x: Float64Array, out: Float64Array) => {
      for (let row = 0; row < n; row++) {
        const at = members[row]!;
        let sum = diagonal[row]! * x[row]!;
        const around = neighbours[at]!;
        for (let k = 0; k < around.length; k++) {
          const column = active[around[k]!]!;
          if (column >= 0) sum -= strengths[at]![k]! * x[column]!;
        }
        out[row] = sum;
      }
    };
    const x = Float64Array.from(b, (value, row) => value / diagonal[row]!);
    const r = new Float64Array(n);
    multiply(x, r);
    for (let row = 0; row < n; row++) r[row] = b[row]! - r[row]!;
    const z = Float64Array.from(r, (value, row) => value / diagonal[row]!);
    const p = Float64Array.from(z);
    const q = new Float64Array(n);
    let rz = r.reduce((sum, value, row) => sum + value * z[row]!, 0);
    const goal = 1e-10 * b.reduce((sum, value) => sum + value * value, 0);
    for (let step = 0; step < 500 && r.reduce((sum, value) => sum + value * value, 0) > goal; step++) {
      multiply(p, q);
      const alpha = rz / p.reduce((sum, value, row) => sum + value * q[row]!, 0);
      for (let row = 0; row < n; row++) {
        x[row]! += alpha * p[row]!;
        r[row]! -= alpha * q[row]!;
        z[row] = r[row]! / diagonal[row]!;
      }
      const next = r.reduce((sum, value, row) => sum + value * z[row]!, 0);
      for (let row = 0; row < n; row++) p[row] = z[row]! + (next / rz) * p[row]!;
      rz = next;
    }
    members.forEach((at, row) => (weights[index]![at] = Math.max(0, Math.min(1, x[row]!))));
  });
  // Four bones a point at most, the strongest, adding up to one.
  const joint = new Uint16Array(count * 4);
  const weight = new Float32Array(count * 4);
  for (let at = 0; at < count; at++) {
    const top = ORDER.map((_, index) => [index, weights[index]![at]!] as const)
      .filter(([, value]) => value > 0.01)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
    const total = top.reduce((sum, [, value]) => sum + value, 0);
    if (!total) {
      joint[at * 4] = nearest[at]!;
      weight[at * 4] = 1;
      continue;
    }
    top.forEach(([index, value], slot) => {
      joint[at * 4 + slot] = index;
      weight[at * 4 + slot] = value / total;
    });
  }
  return { joint, weight };
}

/**
 * Takes a skeleton OpenStage doesn't know off a model: each skinned mesh keeps its bind pose, the shape it was weighted
 * in (glTF's skinned vertices are already where that pose puts them in the world), and the skins and the clips that
 * moved them go. Libraries' models often come rigged with bones named by no convention, which `prepare` can't map
 * and `autoRig` fits anew.
 */
export function unskin(glb: Glb): void {
  const { json } = glb;
  const world = worldOf(json);
  const point = new Vector3();
  json.nodes?.forEach((node, index) => {
    if (node.skin === undefined) return;
    delete node.skin;
    if (node.mesh === undefined) return;
    // A skinned mesh ignores its node's place; once plain, the node's place would move it, so its vertices undo it.
    const back = world[index]!.clone().invert();
    for (const primitive of json.meshes?.[node.mesh]?.primitives ?? []) {
      const { attributes } = primitive;
      if (attributes.POSITION !== undefined) {
        const positions = readAccessor(glb, attributes.POSITION);
        for (let at = 0; at < positions.length; at += 3) positions.set(point.fromArray(positions, at).applyMatrix4(back).toArray(), at);
        attributes.POSITION = addAccessor(glb, positions, "VEC3");
      }
      if (attributes.NORMAL !== undefined) {
        const normals = readAccessor(glb, attributes.NORMAL);
        for (let at = 0; at < normals.length; at += 3) normals.set(point.fromArray(normals, at).transformDirection(back).toArray(), at);
        attributes.NORMAL = addAccessor(glb, normals, "VEC3");
      }
      delete attributes.JOINTS_0;
      delete attributes.WEIGHTS_0;
    }
  });
  // The old joints go too, unless a mesh hangs under one (a helmet on the head).
  const joints = new Set((json.skins ?? []).flatMap((skin) => skin.joints));
  const holdsMesh = (node: number): boolean => json.nodes![node]!.mesh !== undefined || (json.nodes![node]!.children ?? []).some(holdsMesh);
  const gone = new Set([...joints].filter((joint) => !holdsMesh(joint)));
  for (const node of json.nodes ?? []) if (node.children) node.children = node.children.filter((child) => !gone.has(child));
  for (const scene of json.scenes ?? []) if (scene.nodes) scene.nodes = scene.nodes.filter((node) => !gone.has(node));
  delete json.skins;
  delete json.animations;
  compactGlb(glb);
}

/**
 * Gives a humanoid model the profile's skeleton, named as the profile names it. Each mesh is moved to the scene's
 * top with its place put into its vertices, so every viewer skins it alike.
 */
export function autoRig(glb: Glb, name: string, options: { facing?: Facing } = {}) {
  const { json } = glb;
  const { parts, xyz, triangles, edges, world } = surfaceOf(glb, name);
  let low = Infinity;
  let top = -Infinity;
  for (let at = 1; at < xyz.length; at += 3) {
    low = Math.min(low, xyz[at]!);
    top = Math.max(top, xyz[at]!);
  }
  if (!(top > low)) throw new EngineError("invalid_input", `${name} has no height.`);
  const found = options.facing ? { facing: options.facing, guessed: false } : facingOf(sampleSurface(xyz, triangles, 40_000), low, top - low);
  // Fitted facing +Z, then turned back.
  const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), YAW[found.facing]);
  const back = turn.clone().invert();
  const facingZ = Float64Array.from(xyz);
  const point = new Vector3();
  for (let at = 0; at < xyz.length; at += 3) facingZ.set(point.set(xyz[at]!, xyz[at + 1]!, xyz[at + 2]!).applyQuaternion(turn).toArray(), at);
  const { joints, ends, regionOf, height } = fit(sampleSurface(facingZ, triangles, 40_000), name);
  const region = Array.from({ length: facingZ.length / 3 }, (_, at) => regionOf(facingZ[at * 3]!, facingZ[at * 3 + 1]!));
  const { joint, weight } = weigh(facingZ, edges, joints, ends, region, height);
  const placed = Object.fromEntries(ORDER.map((bone) => [bone, joints[bone].clone().applyQuaternion(back)])) as Record<Bone, Vector3>;

  // The joints, in the world, unturned: each one's place from its parent.
  const first = json.nodes!.length;
  ORDER.forEach((bone) => {
    const parent = PARENT[bone];
    json.nodes!.push({ name: BONES[bone], translation: placed[bone].clone().sub(parent ? placed[parent] : new Vector3()).toArray() });
  });
  ORDER.forEach((bone, index) => {
    const parent = PARENT[bone];
    if (parent) (json.nodes![first + ORDER.indexOf(parent)]!.children ??= []).push(first + index);
  });
  const scene = json.scenes![json.scene ?? 0]!;
  scene.nodes = [...(scene.nodes ?? []), first];
  const inverse = new Float32Array(ORDER.length * 16);
  ORDER.forEach((bone, index) => inverse.set(new Matrix4().makeTranslation(placed[bone]).invert().toArray(), index * 16));
  json.skins = [...(json.skins ?? []), { joints: ORDER.map((_, index) => first + index), inverseBindMatrices: addAccessor(glb, inverse, "MAT4"), skeleton: first }];
  const skin = json.skins.length - 1;

  // Each mesh at the top, unmoved, its vertices where they were, and weighted.
  const byNode = new Map<number, Part[]>();
  for (const part of parts) byNode.set(part.node, [...(byNode.get(part.node) ?? []), part]);
  for (const [node, own] of byNode) {
    const place = world[node]!;
    const normals = new Matrix4().extractRotation(place);
    const linear = place.clone().setPosition(0, 0, 0);
    for (const { primitive, points } of own) {
      const attributes = primitive.attributes;
      const positions = readAccessor(glb, attributes.POSITION!);
      for (let at = 0; at < positions.length; at += 3) positions.set(point.fromArray(positions, at).applyMatrix4(place).toArray(), at);
      attributes.POSITION = addAccessor(glb, positions, "VEC3");
      if (attributes.NORMAL !== undefined) {
        const values = readAccessor(glb, attributes.NORMAL);
        for (let at = 0; at < values.length; at += 3) values.set(point.fromArray(values, at).applyMatrix4(normals).normalize().toArray(), at);
        attributes.NORMAL = addAccessor(glb, values, "VEC3");
      }
      const joints4 = new Uint16Array(points.length * 4);
      const weights4 = new Float32Array(points.length * 4);
      points.forEach((welded, vertex) => {
        joints4.set(joint.subarray(welded * 4, welded * 4 + 4), vertex * 4);
        weights4.set(weight.subarray(welded * 4, welded * 4 + 4), vertex * 4);
      });
      attributes.JOINTS_0 = addAccessor(glb, joints4, "VEC4");
      attributes.WEIGHTS_0 = addAccessor(glb, weights4, "VEC4");
      // Tangents would need turning too; viewers make them again without.
      delete attributes.TANGENT;
      for (const target of primitive.targets ?? [])
        for (const [attribute, matrix] of [["POSITION", linear], ["NORMAL", normals]] as const) {
          if (target[attribute] === undefined) continue;
          const values = readAccessor(glb, target[attribute]);
          for (let at = 0; at < values.length; at += 3) values.set(point.fromArray(values, at).applyMatrix4(matrix).toArray(), at);
          target[attribute] = addAccessor(glb, values, "VEC3");
        }
    }
    const original = json.nodes![node]!;
    json.nodes!.push({ name: original.name ?? "Body", mesh: original.mesh!, skin });
    delete original.mesh;
    scene.nodes.push(json.nodes!.length - 1);
  }
  return { facing: found.facing, guessed: found.guessed, points: xyz.length / 3 };
}
