// Worlds made from a recipe and a seed (docs/decisions.md, "A world is a recipe and a seed"): a terrain, a loop path
// through named landmarks round a clearing where the player starts, and props of the biome, all from shapes made in
// code. The same recipe and seed make the same world, so an agent changes one thing and keeps the rest.
import { EngineError } from "../core/errors.ts";
import { type Glb, Matrix4, Quaternion, Vector3 } from "../character/glb.ts";
import { colorOf } from "../character/maker.ts";
import { at, blob, box, Builder, type Material, place, ring, type Shape, tube } from "../character/shapes.ts";

// ── The recipe ───────────────────────────────────────────────────────────────────────────────────────────────────

export const BIOMES = {
  forest: "Rolling grass under pines and oaks, ferns, mushrooms and flowers, a dirt path, a pond",
  mountains: "High rocky ground with snow on the peaks, sparse pines and boulders, cliffs round the edge",
  village: "Flat grass with cottages along a path, fences, a well, round trees and hay",
  city: "A street grid with towers, lamps and benches on the pavements",
  cave: "A rocky hollow walled in by stone, with stalagmites and glowing crystals and mushrooms",
  dungeon: "Stone rooms joined by corridors, walls, pillars, barrels and torches",
  underwater: "A sandy sea floor of dunes with coral, seaweed, rocks and shells",
  alien: "Purple ground with craters, glowing crystal spires, odd mushrooms and floating rocks",
} as const;
export type Biome = keyof typeof BIOMES;

type Knob = { options: readonly string[]; default: string; about: string } | { range: [number, number]; default: number; about: string; integer?: boolean };
export const KNOBS = {
  biome: { options: Object.keys(BIOMES), default: "forest", about: "What kind of place" },
  seed: { range: [0, 2 ** 31], default: 1, about: "Which of the biome's worlds: the same seed makes the same world", integer: true },
  size: { range: [30, 300], default: 80, about: "Width and depth in metres" },
  density: { range: [0, 3], default: 1, about: "How many props: 0 bare, 1 as the biome is, 3 packed" },
  hills: { range: [0, 3], default: 1, about: "How hilly the ground is" },
  landmarks: { range: [0, 8], default: 4, about: "How many named places the path joins", integer: true },
  path: { options: ["on", "off"], default: "on", about: "A path from the clearing through the landmarks" },
  water: { options: ["auto", "on", "off"], default: "auto", about: "A pond or lake in low ground (auto: as the biome is)" },
} as const satisfies Record<string, Knob>;
export type WorldRecipe = { biome: Biome; seed: number; size: number; density: number; hills: number; landmarks: number; path: "on" | "off"; water: "auto" | "on" | "off" };
export const DEFAULT_WORLD = Object.fromEntries(Object.entries(KNOBS).map(([name, knob]) => [name, knob.default])) as WorldRecipe;

/** A recipe from `base` with `changes` ("knob=value") on it, every value checked. */
export function changeWorld(base: Partial<WorldRecipe>, changes: string[]): WorldRecipe {
  const recipe = { ...DEFAULT_WORLD, ...base } as Record<string, string | number>;
  for (const change of changes) {
    const split = change.indexOf("=");
    if (split < 1) throw new EngineError("invalid_input", `Give a change as knob=value, like density=2; not ${change}.`);
    recipe[change.slice(0, split).trim()] = change.slice(split + 1).trim();
  }
  for (const [name, value] of Object.entries(recipe)) {
    const knob = (KNOBS as Record<string, Knob>)[name];
    if (!knob) throw new EngineError("invalid_input", `A world has no knob ${name}; it has ${Object.keys(KNOBS).join(", ")}.`);
    if ("range" in knob) {
      const number = Number(value);
      if (!Number.isFinite(number) || number < knob.range[0] || number > knob.range[1] || (knob.integer && !Number.isInteger(number))) throw new EngineError("invalid_input", `${name} is ${knob.integer ? "a whole number" : "a number"} from ${knob.range[0]} to ${knob.range[1]}, not ${value}.`);
      recipe[name] = number;
    } else if (!knob.options.includes(String(value))) throw new EngineError("invalid_input", `${name} is one of ${knob.options.join(", ")}; not ${value}.`);
  }
  return recipe as WorldRecipe;
}

// ── Randomness and noise ─────────────────────────────────────────────────────────────────────────────────────────

export function random(seed: number) {
  let state = seed >>> 0 || 1;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return { next, range: (low: number, high: number) => low + next() * (high - low), pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]! };
}

/** Smooth value noise in -1..1 on a lattice hashed from the seed. */
function noise(seed: number) {
  const hash = (x: number, z: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(seed, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
  };
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const at = (x: number, z: number) => {
    const x0 = Math.floor(x);
    const z0 = Math.floor(z);
    const fx = fade(x - x0);
    const fz = fade(z - z0);
    const a = hash(x0, z0) + (hash(x0 + 1, z0) - hash(x0, z0)) * fx;
    const b = hash(x0, z0 + 1) + (hash(x0 + 1, z0 + 1) - hash(x0, z0 + 1)) * fx;
    return a + (b - a) * fz;
  };
  return (x: number, z: number, octaves = 4) => {
    let total = 0;
    let amplitude = 1;
    let frequency = 1;
    let sum = 0;
    for (let octave = 0; octave < octaves; octave++) {
      total += at(x * frequency + octave * 17.3, z * frequency - octave * 9.1) * amplitude;
      sum += amplitude;
      amplitude *= 0.5;
      frequency *= 2;
    }
    return total / sum;
  };
}

const smooth = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

// ── What a world is made of ──────────────────────────────────────────────────────────────────────────────────────

interface Look {
  ground: string;
  rock: string;
  path: string;
  low: string;
  high?: string;
  water?: string;
  sky: string;
  fog: string;
  fogFar: number;
  sun: string;
  sunIntensity: number;
  ambient: number;
  /** Height range of the ground (metres), how wide its features are, and whether the edge rises. */
  relief: number;
  scale: number;
  walls: number;
  /** Whether it has a pond in low ground unless the recipe says otherwise. */
  lakes: boolean;
}

const LOOKS: Record<Biome, Look> = {
  forest: { ground: "#5f9e4a", rock: "#7d7f7c", path: "#a57f55", low: "#c9b98a", water: "#3f8fbf", sky: "#a9d3f0", fog: "#c4e0d0", fogFar: 1.1, sun: "#fff1d6", sunIntensity: 2.4, ambient: 0.9, relief: 3, scale: 26, walls: 0, lakes: true },
  mountains: { ground: "#7b9a5a", rock: "#8a8784", path: "#9c8a6a", low: "#a89f7a", high: "#f2f4f7", water: "#4a87b5", sky: "#b9d7ee", fog: "#d5e2ec", fogFar: 1.4, sun: "#ffffff", sunIntensity: 2.6, ambient: 0.9, relief: 12, scale: 34, walls: 22, lakes: false },
  village: { ground: "#7fb35a", rock: "#8d8a83", path: "#b8986a", low: "#cdbd8c", water: "#4f97c6", sky: "#b4dcf5", fog: "#d8ecf2", fogFar: 1.3, sun: "#fff4dc", sunIntensity: 2.5, ambient: 1, relief: 1.2, scale: 30, walls: 0, lakes: true },
  city: { ground: "#8a8f98", rock: "#6c7078", path: "#3c4048", low: "#8a8f98", sky: "#c3d4e6", fog: "#c8d0da", fogFar: 1.3, sun: "#fff6e8", sunIntensity: 2.4, ambient: 1, relief: 0, scale: 30, walls: 0, lakes: false },
  cave: { ground: "#5b5249", rock: "#6e6660", path: "#7c6f5f", low: "#4c453f", sky: "#14121a", fog: "#1d1a24", fogFar: 0.8, sun: "#b9a8ff", sunIntensity: 0.9, ambient: 0.45, relief: 2, scale: 18, walls: 16, lakes: false },
  dungeon: { ground: "#6d6a66", rock: "#55524e", path: "#7a7670", low: "#6d6a66", sky: "#0f0e12", fog: "#17151b", fogFar: 0.7, sun: "#ffd8a8", sunIntensity: 0.8, ambient: 0.5, relief: 0, scale: 20, walls: 0, lakes: false },
  underwater: { ground: "#d9c590", rock: "#8a8a7e", path: "#e6d6a8", low: "#cdb985", sky: "#1f6f9a", fog: "#1c6b93", fogFar: 0.7, sun: "#cfefff", sunIntensity: 1.6, ambient: 1, relief: 2.5, scale: 16, walls: 0, lakes: false },
  alien: { ground: "#7a4fb0", rock: "#4b3a6e", path: "#b98fe0", low: "#5e3c8c", high: "#d6c2ff", sky: "#2a1645", fog: "#3d2466", fogFar: 1, sun: "#ffc4f0", sunIntensity: 1.8, ambient: 0.8, relief: 4, scale: 22, walls: 0, lakes: false },
};

const mat = (name: string, color: string, extra: Partial<Material> = {}): Material => ({ name, color: colorOf(color)!, ...extra });

/** A prop: what it adds, how much room it takes, and where it may stand. */
interface Prop {
  kind: string;
  /** Per 100 m² at density 1. */
  per100: number;
  radius: number;
  /** Steepest ground it stands on (rise over run). */
  slope?: number;
  solid?: boolean;
  draw: (b: Builder, m: Matrix4, r: ReturnType<typeof random>) => void;
}

const put = (b: Builder, shape: Shape, m: Matrix4, local: Matrix4, material: Material) => b.add(place(shape, m.clone().multiply(local)), material);

const PROPS: Record<string, Prop> = {
  pine: {
    kind: "pine", per100: 1.1, radius: 1.1, slope: 0.9, solid: true,
    draw: (b, m, r) => {
      const tall = r.range(3.5, 6.5);
      put(b, tube(0.18, 0.12, tall * 0.35), m, at([0, 0, 0]), mat("bark", "#6b4a2f", { roughness: 0.9 }));
      const leaves = mat("pine", r.pick(["#2f6b3f", "#2a5f39", "#356f45"]), { roughness: 0.85 });
      for (let layer = 0; layer < 3; layer++) put(b, tube(1.2 - layer * 0.3, 0, tall * 0.45, { segments: 9 }), m, at([0, tall * (0.22 + layer * 0.2), 0], [0, layer * 20, 0]), leaves);
    },
  },
  oak: {
    kind: "oak", per100: 0.7, radius: 1.5, slope: 0.6, solid: true,
    draw: (b, m, r) => {
      const tall = r.range(2.6, 4);
      put(b, tube(0.26, 0.18, tall * 0.6), m, at([0, 0, 0]), mat("bark", "#6b4a2f", { roughness: 0.9 }));
      const leaves = mat("leaves", r.pick(["#4f9a3f", "#5aa646", "#468c39"]), { roughness: 0.85 });
      for (const [x, y, z, s] of [[0, 1, 0, 1.4], [0.7, 0.8, 0.2, 1], [-0.6, 0.85, -0.3, 1.05], [0.1, 1.45, -0.2, 0.9]] as [number, number, number, number][])
        put(b, blob(s, s * 0.85, s, { segments: 10, rings: 7 }), m, at([x, tall * 0.55 + y, z]), leaves);
    },
  },
  round: {
    kind: "round tree", per100: 0.6, radius: 1.2, slope: 0.6, solid: true,
    draw: (b, m, r) => {
      const tall = r.range(2.2, 3.2);
      put(b, tube(0.16, 0.12, tall * 0.55), m, at([0, 0, 0]), mat("bark", "#6b4a2f", { roughness: 0.9 }));
      put(b, blob(1.1, 1.2, 1.1, { segments: 12, rings: 8 }), m, at([0, tall * 0.55 + 0.9, 0]), mat("leaves", r.pick(["#6fb24e", "#5ea845", "#83bf52"]), { roughness: 0.85 }));
    },
  },
  bush: {
    kind: "bush", per100: 1.6, radius: 0.7, slope: 0.8,
    draw: (b, m, r) => {
      const leaves = mat("bush", r.pick(["#4f9a3f", "#3f8a3a", "#5aa646"]), { roughness: 0.9 });
      for (let at2 = 0; at2 < 3; at2++) put(b, blob(0.55, 0.45, 0.55, { segments: 9, rings: 6 }), m, at([r.range(-0.35, 0.35), 0.3, r.range(-0.35, 0.35)]), leaves);
    },
  },
  rock: {
    kind: "rock", per100: 0.8, radius: 0.8, solid: true,
    draw: (b, m, r) => {
      const s = r.range(0.4, 1.1);
      put(b, blob(s, s * 0.7, s * 0.85, { round: 0.55, segments: 8, rings: 6 }), m, at([0, s * 0.35, 0], [r.range(-15, 15), r.range(0, 360), r.range(-15, 15)]), mat("stone", r.pick(["#8a8784", "#7a7874", "#94918b"]), { roughness: 0.95 }));
    },
  },
  boulder: {
    kind: "boulder", per100: 0.5, radius: 2.2, solid: true,
    draw: (b, m, r) => {
      const s = r.range(1.4, 2.6);
      put(b, blob(s, s * 0.75, s * 0.9, { round: 0.5, segments: 9, rings: 7 }), m, at([0, s * 0.4, 0], [r.range(-20, 20), r.range(0, 360), r.range(-20, 20)]), mat("stone", r.pick(["#8a8784", "#7a7874"]), { roughness: 0.95 }));
    },
  },
  fern: {
    kind: "fern", per100: 2, radius: 0.4,
    draw: (b, m, r) => {
      const leaves = mat("fern", "#3f8f45", { roughness: 0.9 });
      for (let leaf = 0; leaf < 5; leaf++) put(b, tube(0.07, 0, 0.6, { segments: 4, depth: 0.3 }), m, at([0, 0, 0], [r.range(25, 50), leaf * 72, 0]), leaves);
    },
  },
  mushroom: {
    kind: "mushroom", per100: 0.6, radius: 0.3,
    draw: (b, m, r) => {
      const s = r.range(0.6, 1.2);
      put(b, tube(0.05 * s, 0.04 * s, 0.22 * s, { segments: 8 }), m, at([0, 0, 0]), mat("stem", "#efe6d2"));
      put(b, blob(0.16 * s, 0.1 * s, 0.16 * s, { segments: 10, rings: 6, keep: (p) => p.y > -0.01 }), m, at([0, 0.2 * s, 0]), mat("cap", r.pick(["#d94141", "#c8602d", "#a0603a"]), { doubleSided: true }));
    },
  },
  flowers: {
    kind: "flowers", per100: 2.5, radius: 0.3,
    draw: (b, m, r) => {
      const petal = mat(`flower ${r.pick(["white", "yellow", "pink", "purple"])}`, r.pick(["#f2f2f2", "#f2c94c", "#f07aa8", "#a37be0"]), { roughness: 0.6 });
      for (let at2 = 0; at2 < 4; at2++) {
        const x = r.range(-0.25, 0.25);
        const z = r.range(-0.25, 0.25);
        put(b, tube(0.01, 0.01, 0.18, { segments: 4 }), m, at([x, 0, z]), mat("stem green", "#4f9a3f"));
        put(b, blob(0.05, 0.03, 0.05, { segments: 6, rings: 4 }), m, at([x, 0.2, z]), petal);
      }
    },
  },
  log: {
    kind: "log", per100: 0.15, radius: 1.3, solid: true,
    draw: (b, m, r) => put(b, tube(0.25, 0.22, r.range(1.8, 2.6), { segments: 10 }), m, at([-1.1, 0.24, 0], [0, 0, -90]), mat("bark", "#6b4a2f", { roughness: 0.9 })),
  },
  hay: {
    kind: "hay", per100: 0.12, radius: 0.9, solid: true,
    draw: (b, m) => put(b, tube(0.7, 0.7, 0.9, { segments: 16 }), m, at([0, 0, 0]), mat("hay", "#e0c06a", { roughness: 0.95 })),
  },
  stalagmite: {
    kind: "stalagmite", per100: 1, radius: 0.8, solid: true,
    draw: (b, m, r) => {
      const tall = r.range(1, 3.5);
      put(b, tube(r.range(0.3, 0.6), 0, tall, { segments: 7 }), m, at([0, 0, 0], [r.range(-6, 6), 0, r.range(-6, 6)]), mat("stone", "#7a726a", { roughness: 0.95 }));
    },
  },
  crystal: {
    kind: "crystal", per100: 0.6, radius: 0.7, solid: true,
    draw: (b, m, r) => {
      const glow = mat(`crystal ${r.pick(["violet", "cyan"])}`, r.pick(["#b48cff", "#6fe0ff", "#ff7ad9"]), { roughness: 0.2, glow: 0.7 });
      for (let at2 = 0; at2 < 4; at2++) put(b, tube(0.16, 0, r.range(0.6, 1.6), { segments: 5 }), m, at([r.range(-0.3, 0.3), 0, r.range(-0.3, 0.3)], [r.range(-25, 25), 0, r.range(-25, 25)]), glow);
    },
  },
  spire: {
    kind: "spire", per100: 0.35, radius: 1.2, solid: true,
    draw: (b, m, r) => {
      const tall = r.range(3, 7);
      put(b, tube(0.5, 0, tall, { segments: 6 }), m, at([0, 0, 0], [r.range(-8, 8), 0, r.range(-8, 8)]), mat("spire", r.pick(["#7df3e1", "#e07dff", "#7d9bff"]), { roughness: 0.25, glow: 0.6 }));
    },
  },
  glowshroom: {
    kind: "glowing mushroom", per100: 0.7, radius: 0.6,
    draw: (b, m, r) => {
      const s = r.range(1.2, 3);
      put(b, tube(0.06 * s, 0.05 * s, 0.4 * s, { segments: 8 }), m, at([0, 0, 0]), mat("pale stem", "#e8def5"));
      put(b, blob(0.25 * s, 0.14 * s, 0.25 * s, { segments: 12, rings: 6, keep: (p) => p.y > -0.01 }), m, at([0, 0.38 * s, 0]), mat("glow cap", r.pick(["#7df3e1", "#ffb3f0", "#b0ff7a"]), { glow: 0.6, doubleSided: true }));
    },
  },
  floater: {
    kind: "floating rock", per100: 0.12, radius: 1.5,
    draw: (b, m, r) => {
      const s = r.range(0.8, 1.6);
      put(b, tube(s, 0, s * 1.6, { segments: 7 }), m, at([0, r.range(4, 8), 0], [180, 0, 0]), mat("floating rock", "#4b3a6e", { roughness: 0.9 }));
    },
  },
  coral: {
    kind: "coral", per100: 1.2, radius: 0.8, solid: true,
    draw: (b, m, r) => {
      const color = mat(`coral ${r.pick(["pink", "orange", "violet"])}`, r.pick(["#f07aa8", "#f08a3c", "#b48cff", "#ffd166"]), { roughness: 0.7 });
      for (let branch = 0; branch < 5; branch++) put(b, tube(0.1, 0.06, r.range(0.6, 1.4), { segments: 6 }), m, at([r.range(-0.3, 0.3), 0, r.range(-0.3, 0.3)], [r.range(-30, 30), 0, r.range(-30, 30)]), color);
    },
  },
  seaweed: {
    kind: "seaweed", per100: 2, radius: 0.4,
    draw: (b, m, r) => {
      const weed = mat("seaweed", r.pick(["#2e8b57", "#3fa46a"]), { roughness: 0.8 });
      for (let blade = 0; blade < 3; blade++) put(b, blob(0.06, r.range(0.8, 1.8), 0.03, { segments: 6, rings: 6 }), m, at([r.range(-0.2, 0.2), 0.8, r.range(-0.2, 0.2)], [r.range(-12, 12), r.range(0, 180), r.range(-12, 12)]), weed);
    },
  },
  shell: {
    kind: "shell", per100: 0.8, radius: 0.3,
    draw: (b, m, r) => put(b, blob(0.14, 0.06, 0.12, { segments: 8, rings: 5, keep: (p) => p.y > -0.01 }), m, at([0, 0.01, 0], [0, r.range(0, 360), 0]), mat("shell", r.pick(["#f5d6c6", "#fff1e0"]), { doubleSided: true })),
  },
  lamp: {
    kind: "lamp", per100: 0, radius: 0.4, solid: true,
    draw: (b, m) => {
      put(b, tube(0.07, 0.06, 3.6, { segments: 8 }), m, at([0, 0, 0]), mat("lamp post", "#2b2f36", { metalness: 0.6, roughness: 0.4 }));
      put(b, blob(0.22, 0.22, 0.22), m, at([0, 3.7, 0]), mat("lamp light", "#ffe7a3", { glow: 0.9 }));
    },
  },
  bench: {
    kind: "bench", per100: 0, radius: 1, solid: true,
    draw: (b, m) => {
      const wood = mat("bench wood", "#8a5a36");
      put(b, box(0.8, 0.04, 0.22), m, at([0, 0.45, 0]), wood);
      put(b, box(0.8, 0.2, 0.03), m, at([0, 0.7, -0.22]), wood);
      for (const x of [-0.7, 0.7]) put(b, box(0.04, 0.22, 0.2), m, at([x, 0.22, 0]), mat("bench iron", "#2b2f36", { metalness: 0.6 }));
    },
  },
  torch: {
    kind: "torch", per100: 0, radius: 0.3,
    draw: (b, m) => {
      put(b, tube(0.05, 0.07, 0.5, { segments: 6 }), m, at([0, 1.6, 0]), mat("torch wood", "#5a3c24"));
      put(b, blob(0.12, 0.2, 0.12, { segments: 8, rings: 6 }), m, at([0, 2.2, 0]), mat("flame", "#ffb347", { glow: 1 }));
    },
  },
  barrel: {
    kind: "barrel", per100: 0, radius: 0.5, solid: true,
    draw: (b, m) => {
      put(b, blob(0.4, 0.5, 0.4, { round: 0.6, roundSides: 1, segments: 12 }), m, at([0, 0.5, 0]), mat("barrel wood", "#8a5a36"));
      for (const y of [0.2, 0.8]) put(b, ring(0.39, 0.04, { segments: 16 }), m, at([0, y, 0]), mat("barrel band", "#3a3a3a", { metalness: 0.6 }));
    },
  },
  pillar: {
    kind: "pillar", per100: 0, radius: 0.6, solid: true,
    draw: (b, m) => {
      const stone = mat("pillar", "#8d8a83", { roughness: 0.9 });
      put(b, box(0.4, 0.1, 0.4), m, at([0, 0.1, 0]), stone);
      put(b, tube(0.3, 0.3, 3, { segments: 10 }), m, at([0, 0.2, 0]), stone);
      put(b, box(0.4, 0.1, 0.4), m, at([0, 3.25, 0]), stone);
    },
  },
};

/** Which props each biome scatters. */
const FLORA: Record<Biome, string[]> = {
  forest: ["pine", "oak", "bush", "rock", "fern", "mushroom", "flowers", "log"],
  mountains: ["pine", "boulder", "rock", "bush"],
  village: ["round", "oak", "bush", "flowers", "rock", "hay"],
  city: [],
  cave: ["stalagmite", "crystal", "glowshroom", "rock", "boulder"],
  dungeon: [],
  underwater: ["coral", "seaweed", "rock", "shell", "boulder"],
  alien: ["spire", "crystal", "glowshroom", "floater", "rock"],
};
/** What the landmarks are, per biome: their kind and the words their names are made from. */
const SITES: Record<Biome, { kinds: string[]; first: string[]; second: string[] }> = {
  forest: { kinds: ["stone circle", "giant tree", "old well", "shrine"], first: ["Mossy", "Whispering", "Old", "Hidden", "Sunlit", "Fern"], second: ["Hollow", "Glade", "Stones", "Oak", "Spring", "Grove"] },
  mountains: { kinds: ["cairn", "stone circle", "shrine", "lookout"], first: ["Windy", "High", "Frost", "Eagle", "Grey", "Lonely"], second: ["Pass", "Peak", "Ridge", "Cairn", "Ledge", "Crag"] },
  village: { kinds: ["old well", "statue", "shrine", "stone circle"], first: ["Market", "Miller's", "Church", "Old", "Green", "Baker's"], second: ["Square", "Corner", "Well", "Yard", "Green", "Cross"] },
  city: { kinds: ["statue", "fountain", "plaza", "tower"], first: ["Central", "Union", "Harbour", "Old", "Park", "North"], second: ["Plaza", "Square", "Station", "Fountain", "Court", "Gate"] },
  cave: { kinds: ["crystal cluster", "stone circle", "pool", "shrine"], first: ["Glimmer", "Echo", "Deep", "Shadow", "Drip", "Silent"], second: ["Pool", "Chamber", "Grotto", "Hollow", "Vault", "Den"] },
  dungeon: { kinds: ["altar", "statue", "pillar ring", "throne"], first: ["Forgotten", "Iron", "Bone", "Sealed", "Guard", "Black"], second: ["Hall", "Crypt", "Vault", "Chamber", "Cell", "Sanctum"] },
  underwater: { kinds: ["coral arch", "sunken pillar", "giant shell", "stone circle"], first: ["Sunken", "Coral", "Pearl", "Blue", "Drowned", "Kelp"], second: ["Arch", "Garden", "Ruin", "Reef", "Bed", "Grotto"] },
  alien: { kinds: ["monolith", "crystal cluster", "crater", "beacon"], first: ["Pulsing", "Violet", "Hollow", "Star", "Silent", "Twin"], second: ["Spire", "Crater", "Beacon", "Field", "Ring", "Monolith"] },
};

function drawSite(b: Builder, kind: string, m: Matrix4, r: ReturnType<typeof random>, look: Look) {
  const stone = mat("site stone", "#9a978f", { roughness: 0.9 });
  switch (kind) {
    case "stone circle":
    case "pillar ring":
    case "cairn":
      for (let stoneAt = 0; stoneAt < (kind === "cairn" ? 1 : 7); stoneAt++) {
        if (kind === "cairn") {
          for (let level = 0; level < 5; level++) put(b, blob(0.6 - level * 0.09, 0.25, 0.55 - level * 0.08, { round: 0.6, segments: 8, rings: 6 }), m, at([0, 0.2 + level * 0.42, 0], [0, level * 40, 0]), stone);
          continue;
        }
        const angle = (stoneAt / 7) * Math.PI * 2;
        put(b, box(0.35, kind === "pillar ring" ? 1.6 : r.range(0.8, 1.3), 0.25), m, at([Math.sin(angle) * 3, 0.9, Math.cos(angle) * 3], [0, (angle * 180) / Math.PI, 0]), stone);
      }
      return;
    case "giant tree":
      put(b, tube(0.9, 0.6, 6, { segments: 12 }), m, at([0, 0, 0]), mat("bark", "#6b4a2f", { roughness: 0.9 }));
      for (const [x, y, z, s] of [[0, 7.5, 0, 3.4], [2, 6.4, 0.5, 2.4], [-1.8, 6.6, -0.6, 2.5], [0.4, 8.6, -0.5, 2.2]] as [number, number, number, number][]) put(b, blob(s, s * 0.8, s, { segments: 12, rings: 8 }), m, at([x, y, z]), mat("leaves", "#468c39"));
      return;
    case "old well":
    case "fountain":
    case "pool":
      put(b, tube(1.3, 1.3, 0.8, { segments: 20 }), m, at([0, 0, 0]), stone);
      put(b, tube(1.05, 1.05, 0.02, { segments: 20 }), m, at([0, 0.79, 0]), mat("site water", look.water ?? "#3f8fbf", { roughness: 0.1, glow: kind === "pool" ? 0.3 : 0 }));
      if (kind === "old well") {
        for (const x of [-1.1, 1.1]) put(b, box(0.08, 1.1, 0.08), m, at([x, 1.6, 0]), mat("well wood", "#6b4a2f"));
        put(b, box(1.5, 0.08, 1, 0.5), m, at([0, 2.8, 0.5]), mat("roof", "#8a3324"));
        put(b, box(1.5, 0.08, 1, 0.5), m, at([0, 2.8, -0.5], [0, 180, 0]), mat("roof", "#8a3324"));
      }
      if (kind === "fountain") put(b, tube(0.15, 0.15, 1.6, { segments: 10 }), m, at([0, 0.8, 0]), stone);
      return;
    case "statue":
    case "monolith":
    case "sunken pillar":
    case "tower":
    case "lookout":
      put(b, box(1, 0.3, 1), m, at([0, 0.3, 0]), stone);
      put(b, box(kind === "monolith" ? 0.5 : 0.4, kind === "tower" ? 4 : 1.4, kind === "monolith" ? 0.15 : 0.4), m, at([0, kind === "tower" ? 4.6 : 2, 0]), kind === "monolith" ? mat("monolith", "#1d1428", { roughness: 0.2, glow: 0.15 }) : stone);
      if (kind === "statue") put(b, blob(0.35, 0.4, 0.35), m, at([0, 3.8, 0]), stone);
      return;
    case "shrine":
    case "altar":
    case "throne":
      put(b, box(1.4, 0.25, 1, 0), m, at([0, 0.25, 0]), stone);
      put(b, box(0.9, 0.5, 0.6), m, at([0, 1, 0]), stone);
      put(b, blob(0.25, 0.25, 0.25), m, at([0, 1.75, 0]), mat("site glow", "#ffd166", { glow: 0.8 }));
      return;
    case "crystal cluster":
    case "beacon":
      for (let shard = 0; shard < 7; shard++) put(b, tube(0.35, 0, r.range(1.5, 3.5), { segments: 5 }), m, at([r.range(-0.8, 0.8), 0, r.range(-0.8, 0.8)], [r.range(-25, 25), 0, r.range(-25, 25)]), mat("site crystal", "#b48cff", { glow: 0.8, roughness: 0.2 }));
      return;
    case "coral arch":
      put(b, ring(2, 0.6, { arc: 0.5, segments: 16 }), m, at([0, 0, 0], [0, 90, 90]), mat("arch coral", "#f07aa8"));
      return;
    case "giant shell":
      put(b, blob(1.4, 0.8, 1.2, { keep: (p) => p.y > -0.01 }), m, at([0, 0, 0]), mat("giant shell", "#f5d6c6", { doubleSided: true }));
      return;
    case "plaza":
    case "crater":
      put(b, tube(2.6, 2.6, 0.08, { segments: 24 }), m, at([0, 0, 0]), mat("plaza", kind === "crater" ? "#3d2466" : "#c4c9d1"));
      return;
  }
}

function drawHouse(b: Builder, m: Matrix4, r: ReturnType<typeof random>) {
  const wide = r.range(3.2, 4.6);
  const deep = r.range(3, 4);
  const tall = r.range(2.4, 3);
  put(b, box(wide / 2, tall / 2, deep / 2), m, at([0, tall / 2, 0]), mat(`house wall ${r.pick(["cream", "white", "sand"])}`, r.pick(["#efe3c8", "#f2f2f2", "#e8d3a8"])));
  const roof = mat(`roof ${r.pick(["red", "brown", "blue"])}`, r.pick(["#a8432f", "#6b4428", "#3d5a80"]), { roughness: 0.8 });
  put(b, box(wide / 2 + 0.25, 0.8, deep / 4 + 0.15, 1), m, at([0, tall + 0.8, deep / 4 + 0.05], [0, 180, 0]), roof);
  put(b, box(wide / 2 + 0.25, 0.8, deep / 4 + 0.15, 1), m, at([0, tall + 0.8, -deep / 4 - 0.05]), roof);
  put(b, box(0.45, 0.85, 0.05), m, at([0, 0.85, deep / 2 + 0.03]), mat("door", "#6b4428"));
  for (const x of [-wide / 3, wide / 3]) put(b, box(0.35, 0.3, 0.05), m, at([x, tall * 0.62, deep / 2 + 0.03]), mat("window", "#a9d3f0", { roughness: 0.2, glow: 0.1 }));
  put(b, box(0.25, 0.6, 0.25), m, at([wide / 3, tall + 1.1, -deep / 5]), mat("chimney", "#8d8a83"));
  return Math.max(wide, deep) / 2 + 0.6;
}

function drawTower(b: Builder, m: Matrix4, wide: number, deep: number, tall: number, r: ReturnType<typeof random>) {
  put(b, box(wide / 2, tall / 2, deep / 2), m, at([0, tall / 2, 0]), mat(`tower ${r.pick(["grey", "sand", "blue", "brick"])}`, r.pick(["#9aa0a8", "#c9b99a", "#7d93ad", "#a05a48"]), { roughness: 0.8 }));
  const glass = mat("tower windows", "#cfe4f5", { roughness: 0.15, glow: 0.12 });
  for (let floor = 1.5; floor < tall - 0.8; floor += 2.2) {
    put(b, box(wide / 2 + 0.02, 0.45, deep / 2 + 0.02), m, at([0, floor + 0.5, 0]), glass);
  }
  put(b, box(wide / 2 - 0.3, 0.4, deep / 2 - 0.3), m, at([0, tall + 0.4, 0]), mat("roof box", "#5f646c"));
}

// ── Making it ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Collider {
  x: number;
  z: number;
  /** A circle's radius, or a box's half width and depth turned by yaw. */
  radius?: number;
  half?: [number, number];
  yaw?: number;
}
export interface WorldData {
  version: 1;
  recipe: WorldRecipe;
  size: number;
  spawn: { position: [number, number, number]; facing: number };
  landmarks: { name: string; kind: string; position: [number, number, number] }[];
  /** The path's centre line, [x, z] every few metres. */
  path: [number, number][];
  water: number | null;
  atmosphere: { sky: string; fog: { color: string; near: number; far: number }; sun: { color: string; intensity: number; direction: [number, number, number] }; ambient: number };
  /** Heights on a grid of `cells + 1` by `cells + 1` points across the world, from -size/2 to size/2, row by row along x. */
  height: { cells: number; data: number[] };
  solid: Collider[];
  /** Props by kind and how many, for the card. */
  props: Record<string, number>;
}

/** What the game's world runtime (tibum-world.js) answers, from world.json alone: keep the two the same. */
export function groundOf(data: WorldData) {
  const { cells, data: grid } = data.height;
  const half = data.size / 2;
  const step = data.size / cells;
  const heightAt = (x: number, z: number) => {
    const fx = Math.min(cells - 1e-6, Math.max(0, (x + half) / step));
    const fz = Math.min(cells - 1e-6, Math.max(0, (z + half) / step));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const g = (a: number, b: number) => grid[b * (cells + 1) + a]!;
    return (g(ix, iz) * (1 - tx) + g(ix + 1, iz) * tx) * (1 - tz) + (g(ix, iz + 1) * (1 - tx) + g(ix + 1, iz + 1) * tx) * tz;
  };
  const blocked = (x: number, z: number, radius = 0.4) => {
    if (Math.abs(x) > half - radius || Math.abs(z) > half - radius) return true;
    if (data.water !== null && heightAt(x, z) < data.water - 0.6) return true;
    return data.solid.some((solid) => {
      const dx = x - solid.x;
      const dz = z - solid.z;
      if (solid.radius !== undefined) return dx * dx + dz * dz < (solid.radius + radius) ** 2;
      const cos = Math.cos(-(solid.yaw ?? 0));
      const sin = Math.sin(-(solid.yaw ?? 0));
      return Math.abs(dx * cos - dz * sin) < solid.half![0] + radius && Math.abs(dx * sin + dz * cos) < solid.half![1] + radius;
    });
  };
  return { heightAt, blocked };
}

/** Makes the world a recipe describes. */
export function makeWorld(recipe: WorldRecipe): { glb: Glb; data: WorldData } {
  const look = LOOKS[recipe.biome];
  const r = random(recipe.seed * 7919 + Object.keys(BIOMES).indexOf(recipe.biome));
  const n = noise(recipe.seed);
  const half = recipe.size / 2;
  const relief = look.relief * recipe.hills;
  const indoor = recipe.biome === "dungeon";
  const city = recipe.biome === "city";

  // Landmarks round the clearing, and the path through them.
  const sites = SITES[recipe.biome];
  const landmarks: WorldData["landmarks"] = [];
  const names = new Set<string>();
  const count = recipe.landmarks;
  const turn0 = r.range(0, Math.PI * 2);
  for (let index = 0; index < count; index++) {
    const angle = turn0 + (index / Math.max(count, 1)) * Math.PI * 2 + r.range(-0.3, 0.3);
    const reach = half * r.range(0.45, 0.62);
    let name = `${r.pick(sites.first)} ${r.pick(sites.second)}`;
    for (let n2 = 2; names.has(name); n2++) name = `${name.replace(/ \d+$/, "")} ${n2}`;
    names.add(name);
    landmarks.push({ name, kind: sites.kinds[index % sites.kinds.length]!, position: [Math.cos(angle) * reach, 0, Math.sin(angle) * reach] });
  }
  const path: [number, number][] = [];
  if (recipe.path === "on" && landmarks.length) {
    // From the clearing to the first landmark, then round them all, as a smooth loop.
    const points = landmarks.map((site) => [site.position[0], site.position[2]] as [number, number]);
    const loop = points.length > 2;
    const spoke = 24;
    const [fx, fz] = points[0]!;
    for (let step = 0; step <= spoke; step++) path.push([(fx * step) / spoke, (fz * step) / spoke]);
    if (points.length > 1) {
      const ring2 = loop ? [...points, points[0]!] : points;
      for (let segment = 0; segment < ring2.length - 1; segment++) {
        const p0 = ring2[Math.max(0, segment - 1)]!;
        const p1 = ring2[segment]!;
        const p2 = ring2[segment + 1]!;
        const p3 = ring2[Math.min(ring2.length - 1, segment + 2)]!;
        const steps = Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 1.5);
        for (let step = 1; step <= steps; step++) {
          const t = step / steps;
          const t2 = t * t;
          const t3 = t2 * t;
          const point = [0, 1].map((axis) => 0.5 * (2 * p1[axis]! + (-p0[axis]! + p2[axis]!) * t + (2 * p0[axis]! - 5 * p1[axis]! + 4 * p2[axis]! - p3[axis]!) * t2 + (-p0[axis]! + 3 * p1[axis]! - 3 * p2[axis]! + p3[axis]!) * t3)) as [number, number];
          path.push(point);
        }
      }
    }
  }
  const toPath = (x: number, z: number) => {
    let best = Infinity;
    for (let index = 0; index < path.length - 1; index++) {
      const [ax, az] = path[index]!;
      const [bx, bz] = path[index + 1]!;
      const dx = bx - ax;
      const dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
    }
    return best;
  };

  // The dungeon's rooms on a grid of 2 m cells: floor where true.
  const CELL = 2;
  const cellsAcross = Math.floor(recipe.size / CELL);
  const floor: boolean[] = Array.from({ length: cellsAcross * cellsAcross }, () => !indoor);
  const cellOf = (x: number, z: number) => [Math.floor((x + half) / CELL), Math.floor((z + half) / CELL)] as const;
  const isFloor = (cx: number, cz: number) => cx >= 0 && cz >= 0 && cx < cellsAcross && cz < cellsAcross && floor[cz * cellsAcross + cx]!;
  if (indoor) {
    const carve = (x0: number, z0: number, x1: number, z1: number) => {
      for (let cz = Math.max(1, Math.min(z0, z1)); cz <= Math.min(cellsAcross - 2, Math.max(z0, z1)); cz++)
        for (let cx = Math.max(1, Math.min(x0, x1)); cx <= Math.min(cellsAcross - 2, Math.max(x0, x1)); cx++) floor[cz * cellsAcross + cx] = true;
    };
    const rooms = [[0, 0] as [number, number], ...landmarks.map((site) => [site.position[0], site.position[2]] as [number, number])];
    for (const [x, z] of rooms) {
      const [cx, cz] = cellOf(x, z);
      const w = Math.floor(r.range(2, 4));
      const d = Math.floor(r.range(2, 4));
      carve(cx - w, cz - d, cx + w, cz + d);
    }
    for (let index = 0; index < rooms.length; index++) {
      const [ax, az] = cellOf(...rooms[index]!);
      const [bx, bz] = cellOf(...rooms[(index + 1) % rooms.length]!);
      if (rooms.length < 2) break;
      carve(ax, az, bx, az + 1);
      carve(bx, az, bx + 1, bz);
    }
  }

  // The ground's height.
  const waterOn = recipe.water === "on" || (recipe.water === "auto" && look.lakes);
  const raw = (x: number, z: number) => {
    let h = relief * n(x / look.scale, z / look.scale) + relief * 0.6 * n(x / (look.scale * 2.7) + 40, z / (look.scale * 2.7) - 13, 2);
    if (recipe.biome === "mountains") h += relief * 0.8 * (1 - Math.abs(n(x / 30 - 7, z / 30 + 3, 3)));
    if (recipe.biome === "alien")
      for (const [cx, cz] of [[half * 0.3, -half * 0.35], [-half * 0.45, half * 0.2], [half * 0.1, half * 0.55]] as [number, number][]) {
        const d = Math.hypot(x - cx, z - cz) / 6;
        h -= d < 1 ? (1 - d * d) * 2.5 : 0;
        h += d >= 1 && d < 1.4 ? Math.sin(((d - 1) / 0.4) * Math.PI) * 0.8 : 0;
      }
    const edge = Math.max(Math.abs(x), Math.abs(z)) / half;
    if (look.walls) h += smooth(recipe.biome === "cave" ? 0.62 : 0.72, 0.98, edge) ** 1.5 * look.walls * (0.8 + 0.4 * n(x / 9, z / 9, 2));
    return h;
  };
  const base = raw(0, 0);
  const flat = (x: number, z: number) => {
    let pull = smooth(9, 5, Math.hypot(x, z));
    for (const site of landmarks) pull = Math.max(pull, smooth(6, 3.5, Math.hypot(x - site.position[0], z - site.position[2])));
    if (path.length) pull = Math.max(pull, smooth(3.2, 1.2, toPath(x, z)) * 0.85);
    return pull;
  };
  const cells = Math.min(140, Math.max(24, Math.round(recipe.size / (indoor || city ? 2 : 0.8))));
  const step = recipe.size / cells;
  const grid: number[] = [];
  for (let iz = 0; iz <= cells; iz++)
    for (let ix = 0; ix <= cells; ix++) {
      const x = -half + ix * step;
      const z = -half + iz * step;
      const h = indoor || city ? 0 : raw(x, z);
      const pull = indoor || city ? 0 : flat(x, z);
      const target = base + (h - base) * 0.25;
      grid.push(Math.round((h + (target - h) * pull) * 100) / 100);
    }
  const heightAt = (x: number, z: number) => {
    const fx = Math.min(cells - 1e-6, Math.max(0, (x + half) / step));
    const fz = Math.min(cells - 1e-6, Math.max(0, (z + half) / step));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const g = (a: number, b: number) => grid[b * (cells + 1) + a]!;
    return (g(ix, iz) * (1 - tx) + g(ix + 1, iz) * tx) * (1 - tz) + (g(ix, iz + 1) * (1 - tx) + g(ix + 1, iz + 1) * tx) * tz;
  };
  let low = Infinity;
  let high = -Infinity;
  for (const h of grid) {
    low = Math.min(low, h);
    high = Math.max(high, h);
  }
  const water = waterOn && !indoor && !city ? Math.round((low + (base - low) * 0.55) * 100) / 100 : null;
  for (const site of landmarks) site.position[1] = Math.round(heightAt(site.position[0], site.position[2]) * 100) / 100;

  // The ground.
  const b = new Builder();
  const ground = {
    ground: mat("ground", look.ground, { roughness: 0.95 }),
    rock: mat("cliff", look.rock, { roughness: 0.95 }),
    path: mat(city ? "road" : "path", look.path, { roughness: 0.95 }),
    low: mat("shore", look.low, { roughness: 0.95 }),
    high: mat("snow", look.high ?? look.ground, { roughness: 0.8 }),
    tileA: mat("floor tiles", look.ground, { roughness: 0.9 }),
    tileB: mat("floor tiles dark", look.rock, { roughness: 0.9 }),
    pavement: mat("pavement", "#b3b7be", { roughness: 0.9 }),
  };
  const byMaterial = new Map<Material, { positions: number[]; indices: number[]; index: Map<number, number> }>();
  const vertex = (into: { positions: number[]; index: Map<number, number> }, ix: number, iz: number) => {
    const key = iz * (cells + 1) + ix;
    let found = into.index.get(key);
    if (found === undefined) {
      found = into.positions.length / 3;
      into.positions.push(-half + ix * step, grid[key]!, -half + iz * step);
      into.index.set(key, found);
    }
    return found;
  };
  const block = 16;
  const onRoad = (x: number, z: number) => {
    const local = (v: number) => (((v + half) % block) + block) % block;
    return local(x) < 4 || local(z) < 4;
  };
  for (let iz = 0; iz < cells; iz++)
    for (let ix = 0; ix < cells; ix++) {
      const x = -half + (ix + 0.5) * step;
      const z = -half + (iz + 0.5) * step;
      const corners = [grid[iz * (cells + 1) + ix]!, grid[iz * (cells + 1) + ix + 1]!, grid[(iz + 1) * (cells + 1) + ix]!, grid[(iz + 1) * (cells + 1) + ix + 1]!];
      const slope = (Math.max(...corners) - Math.min(...corners)) / step;
      const h = corners.reduce((sum, value) => sum + value, 0) / 4;
      let material = ground.ground;
      if (indoor) {
        const [cx, cz] = cellOf(x, z);
        if (!isFloor(cx, cz)) continue;
        material = (cx + cz) % 2 ? ground.tileA : ground.tileB;
      } else if (city) material = onRoad(x, z) ? ground.path : ground.pavement;
      else if (look.high && h > low + (high - low) * 0.68 && slope < 1.6) material = ground.high;
      else if (slope > 1) material = ground.rock;
      else if (water !== null && h < water + Math.min(0.35, 0.05 + relief * 0.06)) material = ground.low;
      let into = byMaterial.get(material);
      if (!into) byMaterial.set(material, (into = { positions: [], indices: [], index: new Map() }));
      const a = vertex(into, ix, iz);
      const b2 = vertex(into, ix + 1, iz);
      const c = vertex(into, ix, iz + 1);
      const d = vertex(into, ix + 1, iz + 1);
      into.indices.push(a, c, b2, b2, c, d);
    }
  for (const [material, { positions, indices }] of byMaterial) b.add({ positions, indices }, material);
  if (path.length > 1 && !indoor && !city) {
    // The path: a strip following its curve just above the ground, as wide as a cart track.
    const positions: number[] = [];
    const indices: number[] = [];
    const width = 1.2;
    for (let index = 0; index < path.length; index++) {
      const [x, z] = path[index]!;
      const [ax, az] = path[Math.max(0, index - 1)]!;
      const [bx, bz] = path[Math.min(path.length - 1, index + 1)]!;
      const length = Math.hypot(bx - ax, bz - az) || 1;
      const [sx, sz] = [(-(bz - az) / length) * width, ((bx - ax) / length) * width];
      positions.push(x + sx, heightAt(x + sx, z + sz) + 0.05, z + sz, x - sx, heightAt(x - sx, z - sz) + 0.05, z - sz);
      if (index) {
        const at2 = index * 2;
        indices.push(at2 - 2, at2 - 1, at2, at2 - 1, at2 + 1, at2);
      }
    }
    // Facing up whichever way the path turns.
    for (let index = 0; index < indices.length; index += 3) {
      const [a, b2, c] = [indices[index]!, indices[index + 1]!, indices[index + 2]!].map((vertex) => new Vector3(positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]));
      if (new Vector3().crossVectors(b2!.clone().sub(a!), c!.clone().sub(a!)).y < 0) [indices[index + 1], indices[index + 2]] = [indices[index + 2]!, indices[index + 1]!];
    }
    b.add({ positions, indices }, ground.path);
  }
  if (!indoor) {
    // The world's edge: earth from the ground down, so it ends as a block cut from the land.
    const bottom = Math.min(low, water ?? low) - 2;
    const positions: number[] = [];
    const indices: number[] = [];
    const edges: [number, number, number, number][] = [[0, 0, 1, 0], [cells, 0, 0, 1], [cells, cells, -1, 0], [0, cells, 0, -1]];
    for (const [x0, z0, dx, dz] of edges)
      for (let along = 0; along < cells; along++) {
        const ax = x0 + dx * along;
        const az = z0 + dz * along;
        const bx = ax + dx;
        const bz = az + dz;
        const first = positions.length / 3;
        positions.push(-half + ax * step, grid[az * (cells + 1) + ax]!, -half + az * step, -half + bx * step, grid[bz * (cells + 1) + bx]!, -half + bz * step, -half + ax * step, bottom, -half + az * step, -half + bx * step, bottom, -half + bz * step);
        indices.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
      }
    b.add({ positions, indices, flat: true }, mat("earth", recipe.biome === "city" ? "#5f646c" : recipe.biome === "underwater" ? "#b8a374" : "#7a5a3c", { roughness: 1 }));
  }
  if (indoor) {
    // A dark ground round the rooms, under the walls.
    b.add(place(box(half, 0.05, half), at([0, -0.06, 0])), mat("rock floor", "#2a2826"));
  }
  if (water !== null) b.add(place(box(half - 0.01, 0.01, half - 0.01), at([0, water, 0])), mat("water", look.water ?? "#3f8fbf", { roughness: 0.08, metalness: 0.1 }));

  // What stands on it.
  const solid: Collider[] = [];
  const props: Record<string, number> = {};
  const taken: { x: number; z: number; radius: number }[] = [];
  const count2 = (kind: string) => (props[kind] = (props[kind] ?? 0) + 1);
  const free = (x: number, z: number, radius: number, room: { path?: boolean; clearing?: boolean } = {}) => {
    if (Math.abs(x) > half - radius || Math.abs(z) > half - radius) return false;
    if (!room.clearing && Math.hypot(x, z) < 6 + radius) return false;
    if (!room.path && path.length && toPath(x, z) < 1.6 + radius) return false;
    for (const site of landmarks) if (Math.hypot(x - site.position[0], z - site.position[2]) < 3.5 + radius) return false;
    if (indoor) {
      const [cx, cz] = cellOf(x, z);
      if (!isFloor(cx, cz)) return false;
    }
    if (water !== null && heightAt(x, z) < water + 0.1) return false;
    for (const other of taken) if (Math.hypot(x - other.x, z - other.z) < radius + other.radius) return false;
    return true;
  };
  // Standing on the ground at (x, z), turned by yaw; a little sunk so it never floats on a slope.
  const stand = (x: number, z: number, yaw: number) => new Matrix4().compose(new Vector3(x, heightAt(x, z) - 0.03, z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw), new Vector3(1, 1, 1));
  const placeProp = (prop: Prop, x: number, z: number, yaw: number) => {
    prop.draw(b, stand(x, z, yaw), r);
    taken.push({ x, z, radius: prop.radius });
    if (prop.solid) solid.push({ x: round(x), z: round(z), radius: round(prop.radius * 0.6) });
    count2(prop.kind);
  };

  for (const site of landmarks) {
    drawSite(b, site.kind, stand(site.position[0], site.position[2], Math.atan2(-site.position[0], -site.position[2])), r, look);
    solid.push({ x: round(site.position[0]), z: round(site.position[2]), radius: site.kind.includes("circle") || site.kind === "pillar ring" ? 0.5 : 1.4 });
  }
  if (recipe.biome === "village") {
    // Cottages beside the path, facing it.
    for (let index = 6; index < path.length; index += 7) {
      const [x, z] = path[index]!;
      const [nx, nz] = path[Math.min(path.length - 1, index + 1)]!;
      const along = Math.atan2(nx - x, nz - z);
      for (const side of [1, -1]) {
        if (r.next() > 0.55 * Math.min(1, recipe.density + 0.3)) continue;
        const hx = x + Math.cos(along) * side * 6.5;
        const hz = z - Math.sin(along) * side * 6.5;
        if (!free(hx, hz, 3)) continue;
        const reach = drawHouse(b, stand(hx, hz, along + (side > 0 ? -Math.PI / 2 : Math.PI / 2)), r);
        taken.push({ x: hx, z: hz, radius: reach });
        solid.push({ x: round(hx), z: round(hz), half: [round(reach - 0.6), round(reach - 0.6)], yaw: round(along) });
        count2("cottage");
      }
    }
  }
  if (city) {
    for (let bx = -half; bx < half - 4; bx += block)
      for (let bz = -half; bz < half - 4; bz += block) {
        const cx = bx + 4 + (block - 4) / 2;
        const cz = bz + 4 + (block - 4) / 2;
        if (Math.hypot(cx, cz) < 8 || landmarks.some((site) => Math.hypot(cx - site.position[0], cz - site.position[2]) < 8)) {
          for (const [dx, dz] of [[-3, -3], [3, 3]] as [number, number][]) if (free(cx + dx, cz + dz, 1, { clearing: true })) placeProp(PROPS.bench!, cx + dx, cz + dz, r.range(0, 6.28));
          continue;
        }
        const tall = r.range(6, 22) * Math.max(0.5, recipe.density);
        drawTower(b, stand(cx, cz, 0), block - 7, block - 7, tall, r);
        taken.push({ x: cx, z: cz, radius: (block - 6) / 2 });
        solid.push({ x: round(cx), z: round(cz), half: [(block - 7) / 2, (block - 7) / 2], yaw: 0 });
        count2("tower");
        for (const [dx, dz] of [[-6.5, -6.5], [6.5, 6.5]] as [number, number][]) placeProp(PROPS.lamp!, cx + dx, cz + dz, 0);
      }
  }
  if (indoor) {
    // Walls where floor meets rock, torches on some, a pillar or barrels in rooms.
    const wall = mat("dungeon wall", look.rock, { roughness: 0.95 });
    for (let cz = 0; cz < cellsAcross; cz++)
      for (let cx = 0; cx < cellsAcross; cx++) {
        if (isFloor(cx, cz)) continue;
        const touches = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => isFloor(cx + dx!, cz + dz!));
        if (!touches) continue;
        const x = -half + (cx + 0.5) * CELL;
        const z = -half + (cz + 0.5) * CELL;
        b.add(place(box(CELL / 2, 1.6, CELL / 2), at([x, 1.6, z])), wall);
        solid.push({ x: round(x), z: round(z), half: [CELL / 2, CELL / 2], yaw: 0 });
        if (r.next() < 0.08 * Math.max(0.5, recipe.density)) {
          const [dx, dz] = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([ox, oz]) => isFloor(cx + ox!, cz + oz!))!;
          PROPS.torch!.draw(b, stand(x + dx! * (CELL / 2 + 0.1), z + dz! * (CELL / 2 + 0.1), 0), r);
          count2("torch");
        }
      }
    // Pillars and barrels on the floor, off the line between doorways.
    for (let cz = 0; cz < cellsAcross; cz++)
      for (let cx = 0; cx < cellsAcross; cx++) {
        if (!isFloor(cx, cz) || r.next() > 0.07 * recipe.density) continue;
        const x = -half + (cx + 0.5) * CELL;
        const z = -half + (cz + 0.5) * CELL;
        const prop = r.next() < 0.35 ? PROPS.pillar! : PROPS.barrel!;
        if (free(x, z, prop.radius, { path: true }) && toPath(x, z) > 1.5) placeProp(prop, x, z, r.range(0, 6.28));
      }
  }

  /** Whether the ground at (x, z) is level enough for the prop. */
  const steadyFor = (prop: Prop, x: number, z: number) =>
    prop.slope === undefined || Math.max(Math.abs(heightAt(x + 0.5, z) - heightAt(x - 0.5, z)), Math.abs(heightAt(x, z + 0.5) - heightAt(x, z - 0.5))) <= prop.slope;
  // The biome's props, the border thicker so the world ends in a wall of them.
  const flora = FLORA[recipe.biome];
  const area = recipe.size * recipe.size;
  for (const kind of flora) {
    const prop = PROPS[kind]!;
    const wanted = Math.round((prop.per100 * area * recipe.density) / 100);
    for (let attempt = 0, placed = 0; attempt < wanted * 4 && placed < wanted; attempt++) {
      const x = r.range(-half, half);
      const z = r.range(-half, half);
      if (!steadyFor(prop, x, z) || !free(x, z, prop.radius * 0.8)) continue;
      placeProp(prop, x, z, r.range(0, Math.PI * 2));
      placed++;
    }
  }
  if (["forest", "village", "mountains"].includes(recipe.biome) && recipe.density > 0) {
    const tree = PROPS[recipe.biome === "village" ? "round" : "pine"]!;
    for (let attempt = 0; attempt < recipe.size * 6 * recipe.density; attempt++) {
      const side = r.next() * 4;
      const along = r.range(-half, half);
      const inward = r.range(1, half * 0.12);
      const [x, z] = side < 1 ? [along, -half + inward] : side < 2 ? [along, half - inward] : side < 3 ? [-half + inward, along] : [half - inward, along];
      if (steadyFor(tree, x, z) && free(x, z, tree.radius * 0.6)) placeProp(tree, x, z, r.range(0, Math.PI * 2));
    }
  }

  const facing = landmarks.length ? Math.atan2(landmarks[0]!.position[0], landmarks[0]!.position[2]) : 0;
  const sunTurn = r.range(0.3, 1.2);
  const data: WorldData = {
    version: 1,
    recipe,
    size: recipe.size,
    spawn: { position: [0, Math.round(heightAt(0, 0) * 100) / 100, 0], facing: round((facing * 180) / Math.PI) },
    landmarks,
    path: path.filter((_, index) => index % 2 === 0).map(([x, z]) => [round(x), round(z)]),
    water,
    atmosphere: { sky: look.sky, fog: { color: look.fog, near: round(recipe.size * 0.25 * look.fogFar), far: round(recipe.size * look.fogFar) }, sun: { color: look.sun, intensity: look.sunIntensity, direction: [round(Math.cos(sunTurn)), 0.8, round(Math.sin(sunTurn))] }, ambient: look.ambient },
    height: { cells, data: grid },
    solid,
    props,
  };
  return { glb: b.write("World"), data };
}

const round = (value: number) => Math.round(value * 100) / 100;
