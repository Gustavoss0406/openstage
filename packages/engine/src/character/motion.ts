// OpenStage's own clips (docs/decisions.md, "Characters share one skeleton"): made here from a few curves per bone, for
// the profile, so every character has them with no library to license and nothing to download. Each says what it
// means to a game (whether it loops, how fast it travels, when its feet land) in the clip's extras.
import { Quaternion, Vector3 } from "./glb.ts";
import type { Motion } from "./module.ts";
import { type Bone, BONES, PARENT } from "./profile.ts";

const FPS = 30;
const ORDER = Object.keys(BONES) as Bone[];
const TURN = Math.PI / 180;
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);

/** A pose: each bone's turn from the T-pose under its parent, in the T-pose's axes (degrees), and the hips' offset. */
interface Pose {
  turns: Partial<Record<Bone, [Vector3, number][]>>;
  /** In hips heights. */
  hips?: [number, number, number];
}

/** The turn that points a limb lying along `from` (in the T-pose) along `to`, as an axis and degrees. */
const aim = (from: [number, number, number], to: [number, number, number]): [Vector3, number][] => {
  const q = new Quaternion().setFromUnitVectors(new Vector3(...from).normalize(), new Vector3(...to).normalize());
  const angle = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
  const axis = angle > 1e-6 ? new Vector3(q.x, q.y, q.z).normalize().multiplyScalar(Math.sign(q.w) || 1) : X;
  return [[axis, angle / TURN]];
};

const turn = (steps: [Vector3, number][]) => steps.reduce((sum, [axis, degrees]) => new Quaternion().setFromAxisAngle(axis, degrees * TURN).multiply(sum), new Quaternion());
const up = (x: number) => Math.max(0, x);

/**
 * Arms hang from a T-pose by turning about the forward axis; legs swing about the sideways one. Positive `forward`
 * brings a limb ahead of the body. Bends are toward the front for elbows and toward the back for knees.
 */
const arms = (left: { down: number; forward?: number; bend?: number }, right: { down: number; forward?: number; bend?: number }): Pose["turns"] => ({
  leftUpperArm: [[Z, -left.down], [X, -(left.forward ?? 0)]],
  leftLowerArm: [[Y, -(left.bend ?? 0)]],
  rightUpperArm: [[Z, right.down], [X, -(right.forward ?? 0)]],
  rightLowerArm: [[Y, right.bend ?? 0]],
});
const legs = (left: { forward: number; knee: number; foot?: number }, right: { forward: number; knee: number; foot?: number }): Pose["turns"] => ({
  leftUpperLeg: [[X, -left.forward]],
  leftLowerLeg: [[X, left.knee]],
  leftFoot: [[X, left.foot ?? left.forward - left.knee]],
  rightUpperLeg: [[X, -right.forward]],
  rightLowerLeg: [[X, right.knee]],
  rightFoot: [[X, right.foot ?? right.forward - right.knee]],
});

interface Clip {
  seconds: number;
  loop: boolean;
  pose(time: number): Pose;
  /** How far one loop carries the body, in leg lengths (hips heights). */
  stride?: number;
  /** When each foot lands, as shares of the clip. */
  steps?: { left: number; right: number };
}

/** A gait: legs swing by `swing`°, knees lift by `lift`° in the swing, arms swing against the legs. */
const gait = (seconds: number, swing: number, lift: number, armSwing: number, elbow: number, lean: number, bob: number): Clip => ({
  seconds,
  loop: true,
  // Two steps a loop, each as long as the feet are apart.
  stride: 2 * 2 * Math.sin(swing * TURN),
  steps: { left: 0.25, right: 0.75 },
  pose(time) {
    const phase = (2 * Math.PI * time) / seconds;
    const left = swing * Math.sin(phase);
    // A knee lifts while its leg swings forward, most in the middle of the swing.
    const leftKnee = 5 + lift * up(Math.cos(phase)) ** 1.5;
    const rightKnee = 5 + lift * up(-Math.cos(phase)) ** 1.5;
    return {
      turns: {
        hips: [[Y, 6 * Math.sin(phase)]],
        spine: [[X, lean], [Y, -4 * Math.sin(phase)]],
        chest: [[Y, -3 * Math.sin(phase)]],
        neck: [[X, -lean * 0.6]],
        ...legs({ forward: left, knee: leftKnee }, { forward: -left, knee: rightKnee }),
        ...arms({ down: 72, forward: -armSwing * Math.sin(phase), bend: elbow }, { down: 72, forward: armSwing * Math.sin(phase), bend: elbow }),
      },
      // Feet stay on the ground (the motion is grounded); a run also leaves it between steps.
      hips: [0.012 * Math.sin(phase), bob * Math.abs(Math.cos(phase)), 0],
    };
  },
});

/** Eases from 0 to 1 and back over keys at shares of the clip. */
const keys = (time: number, seconds: number, points: [number, number][]) => {
  const share = time / seconds;
  const next = points.findIndex(([at]) => at >= share);
  if (next <= 0) return points[next < 0 ? points.length - 1 : 0]![1];
  const [a, from] = points[next - 1]!;
  const [b, to] = points[next]!;
  const t = (share - a) / (b - a);
  return from + (to - from) * (t * t * (3 - 2 * t));
};

/** A direction eased through keys at shares of the clip, one per axis. */
const along = (time: number, seconds: number, points: [number, [number, number, number]][]): [number, number, number] =>
  [0, 1, 2].map((axis) => keys(time, seconds, points.map(([at, to]) => [at, to[axis]!]))) as [number, number, number];

export const CLIPS: Record<string, Clip> = {
  idle: {
    seconds: 3,
    loop: true,
    pose(time) {
      const breath = Math.sin((2 * Math.PI * time) / 3);
      return {
        turns: {
          chest: [[X, -1.5 * breath]],
          neck: [[X, 1 * breath]],
          head: [[Y, 3 * Math.sin((2 * Math.PI * time) / 3 + 1)]],
          ...arms({ down: 73 + breath, bend: 12 }, { down: 73 + breath, bend: 12 }),
          ...legs({ forward: 0, knee: 3 }, { forward: 0, knee: 3 }),
        },
        hips: [0, 0, 0],
      };
    },
  },
  walk: gait(1, 24, 40, 22, 18, 3, 0),
  run: gait(0.66, 38, 85, 38, 85, 12, 0.05),
  jump: {
    seconds: 1.1,
    loop: false,
    pose(time) {
      const crouch = keys(time, 1.1, [[0, 0], [0.22, 1], [0.38, -0.15], [0.62, 0], [0.8, 0.8], [1, 0]]);
      const air = keys(time, 1.1, [[0, 0], [0.32, 0], [0.5, 1], [0.7, 0], [1, 0]]);
      const reach = keys(time, 1.1, [[0, 0], [0.22, -0.6], [0.45, 1], [0.7, 0.3], [1, 0]]);
      const bent = Math.max(0, crouch);
      return {
        turns: {
          spine: [[X, 18 * bent]],
          neck: [[X, -10 * bent]],
          ...legs({ forward: 45 * bent, knee: 90 * bent }, { forward: 45 * bent, knee: 90 * bent }),
          // Arms swing back as it crouches and reach forward and up as it leaps.
          ...arms({ down: 72, forward: -45 * up(-reach), bend: 20 }, { down: 72, forward: -45 * up(-reach), bend: 20 }),
          ...(reach > 0
            ? {
                leftUpperArm: aim([1, 0, 0], [0.35 * (1 - reach) + 0.3 * reach, -0.95 * (1 - reach) + 0.75 * reach, 0.6 * reach]),
                rightUpperArm: aim([-1, 0, 0], [-(0.35 * (1 - reach) + 0.3 * reach), -0.95 * (1 - reach) + 0.75 * reach, 0.6 * reach]),
              }
            : {}),
        },
        // Crouching lowers the hips by itself (the feet stay down); this is the leap.
        hips: [0, 0.45 * air, 0],
      };
    },
  },
  wave: {
    seconds: 2,
    loop: true,
    pose(time) {
      const wave = Math.sin((2 * Math.PI * time) / 0.5);
      return {
        turns: {
          spine: [[Z, 3]],
          head: [[Z, -4], [Y, -8]],
          ...arms({ down: 74, bend: 10 }, { down: -30, forward: 10, bend: 0 }),
          // The raised forearm stands up from the elbow and swings side to side.
          rightLowerArm: [[Z, -60 + 20 * wave]],
          rightHand: [[Z, 10 * wave]],
          ...legs({ forward: 0, knee: 3 }, { forward: 0, knee: 3 }),
        },
      };
    },
  },
  victory: {
    seconds: 1.5,
    loop: true,
    pose(time) {
      const pump = Math.sin((2 * Math.PI * time) / 0.75);
      const hop = up(pump);
      return {
        turns: {
          spine: [[X, -6]],
          neck: [[X, -10]],
          leftUpperArm: [[Z, 65 + 8 * pump]],
          leftLowerArm: [[Z, 25 + 15 * pump]],
          rightUpperArm: [[Z, -(65 + 8 * pump)]],
          rightLowerArm: [[Z, -(25 + 15 * pump)]],
          ...legs({ forward: 10 * hop, knee: 20 * hop }, { forward: 10 * hop, knee: 20 * hop }),
        },
        hips: [0, 0.08 * hop, 0],
      };
    },
  },
  // A right-handed swing: the arm draws back over the shoulder, cuts down in front and comes back, the body turning
  // into it over a lunge. OpenStage's clips have no weapon: one attached to the right hand follows it.
  attack: {
    seconds: 0.8,
    loop: false,
    pose(time) {
      const reach = along(time, 0.8, [[0, [-0.35, -0.95, 0]], [0.3, [-0.3, 0.85, -0.4]], [0.48, [-0.1, 0.1, 1]], [0.62, [0.1, -0.7, 0.7]], [1, [-0.35, -0.95, 0]]]);
      const cut = keys(time, 0.8, [[0, 0], [0.3, -1], [0.5, 1], [0.7, 0.8], [1, 0]]);
      const lunge = up(cut);
      return {
        turns: {
          spine: [[Y, -25 * cut], [X, 10 * lunge]],
          chest: [[Y, -10 * cut]],
          neck: [[Y, 20 * cut]],
          ...arms({ down: 72, forward: 20, bend: 40 }, { down: 0 }),
          rightUpperArm: aim([-1, 0, 0], reach),
          rightLowerArm: [[Y, 10 + 70 * up(-cut)]],
          ...legs({ forward: 20 * lunge, knee: 25 * lunge }, { forward: -15 * lunge, knee: 10 * lunge }),
        },
        hips: [0, 0, 0.06 * lunge],
      };
    },
  },
  hurt: {
    seconds: 0.5,
    loop: false,
    pose(time) {
      const hit = keys(time, 0.5, [[0, 0], [0.2, 1], [1, 0]]);
      return {
        turns: {
          spine: [[X, -14 * hit], [Z, 5 * hit]],
          neck: [[X, -18 * hit]],
          ...arms({ down: 60 - 20 * hit, forward: 25 * hit, bend: 30 + 40 * hit }, { down: 60 - 20 * hit, forward: 25 * hit, bend: 30 + 40 * hit }),
          ...legs({ forward: 0, knee: 3 + 12 * hit }, { forward: -10 * hit, knee: 3 + 12 * hit }),
        },
        hips: [0, 0, -0.08 * hit],
      };
    },
  },
  // Falls on its back and stays down: a game holds the last frame.
  die: {
    seconds: 1.2,
    loop: false,
    pose(time) {
      const buckle = keys(time, 1.2, [[0, 0], [0.3, 1], [1, 0.3]]);
      const fall = keys(time, 1.2, [[0, 0], [0.25, 0], [0.75, 1], [1, 1]]);
      return {
        turns: {
          hips: [[X, -80 * fall]],
          spine: [[X, 20 * buckle]],
          neck: [[X, 15 * buckle - 10 * fall]],
          ...arms({ down: 72 - 40 * fall, forward: 20 * buckle, bend: 20 }, { down: 72 - 40 * fall, forward: 20 * buckle, bend: 20 }),
          ...legs({ forward: 30 * buckle, knee: 60 * buckle }, { forward: 20 * buckle, knee: 45 * buckle }),
        },
        hips: [0, 0, -0.5 * fall],
      };
    },
  },
};

/** A clip of OpenStage's own as a motion for a character whose hips are `hipsHeight` metres up. */
export function builtInMotion(name: string, hipsHeight: number): Motion {
  const clip = CLIPS[name]!;
  const frames = Math.round(clip.seconds * FPS) + 1;
  const times = Float32Array.from({ length: frames }, (_, frame) => frame / FPS);
  const turns: Partial<Record<Bone, Quaternion[]>> = Object.fromEntries(ORDER.map((bone) => [bone, []]));
  const hips: Vector3[] = [];
  for (const time of times) {
    const pose = clip.pose(time);
    const world: Partial<Record<Bone, Quaternion>> = {};
    for (const bone of ORDER) {
      const parent = PARENT[bone];
      world[bone] = (parent ? world[parent]!.clone() : new Quaternion()).multiply(turn(pose.turns[bone] ?? []));
      turns[bone]!.push(world[bone]!);
    }
    hips.push(new Vector3(...(pose.hips ?? [0, 0, 0])));
  }
  const metresPerSecond = clip.stride ? Math.round(((clip.stride * hipsHeight) / clip.seconds) * 100) / 100 : undefined;
  return {
    name,
    times,
    turns,
    hips,
    grounded: true,
    extras: {
      tibum: {
        loop: clip.loop,
        seconds: clip.seconds,
        ...(metresPerSecond ? { metresPerSecond } : {}),
        ...(clip.steps ? { footsteps: { left: clip.steps.left * clip.seconds, right: clip.steps.right * clip.seconds } } : {}),
        source: "tibum",
      },
    },
  };
}
