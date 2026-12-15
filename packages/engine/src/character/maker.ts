// Tibum's own characters, made in code from a recipe (docs/decisions.md, "A character is a recipe"): a stylized body
// on the profile's skeleton, a face, hair, clothes and accessories, each a part with a few styles and a colour. The
// recipe is kept in the .glb, so a character can be changed part by part, by an agent or a person, and made again.
import { EngineError } from "../core/errors.ts";
import { type Bone, BONES, PARENT } from "./profile.ts";
import { at, blob, Builder, loft, type Material, place, ring, type Section, type Shape, tube, type Weigh } from "./shapes.ts";
import { type Glb, Matrix4, Vector3 } from "./glb.ts";

// ── The parts ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Named colours a recipe can use besides #rgb and #rrggbb. */
export const COLORS: Record<string, string> = {
  porcelain: "#f6dfd0",
  fair: "#f1c9a8",
  light: "#e8b48c",
  tan: "#c98e62",
  olive: "#b07d4f",
  brown: "#8d5a3b",
  dark: "#5e3a24",
  deep: "#3f2617",
  red: "#d94141",
  orange: "#f08a3c",
  yellow: "#f2c94c",
  lime: "#9bd34a",
  green: "#3fa46a",
  teal: "#2fa3a0",
  cyan: "#4cc3e0",
  blue: "#3d6fd9",
  navy: "#24365f",
  purple: "#7b4fc9",
  pink: "#f07aa8",
  white: "#f2f2f2",
  grey: "#8a8f98",
  black: "#24262b",
  chestnut: "#6b4428",
  beige: "#d8c3a0",
  gold: "#e0b03c",
  silver: "#c4c9d1",
  blonde: "#e6c46a",
  ginger: "#c8602d",
  auburn: "#8a3324",
};

type Slot = { options: readonly string[]; default: string; about: string } | { color: true; default: string; about: string } | { range: [number, number]; default: number; about: string };

/** Every part of a recipe: its styles or colour, its default and what it is. One table for making, checking and listing. */
export const SLOTS = {
  "body.height": { range: [0.8, 2.4], default: 1.7, about: "Height in metres, to the top of the head" },
  "body.build": { options: ["slim", "average", "strong", "round"], default: "average", about: "Body shape" },
  "body.skin": { color: true, default: "light", about: "Skin colour" },
  "body.head": { options: ["round", "boxy", "oval"], default: "boxy", about: "Head shape" },
  "body.headSize": { options: ["small", "normal", "big"], default: "normal", about: "Head size" },
  "face.eyes": { options: ["dot", "big", "sleepy", "happy", "wink"], default: "big", about: "Eyes" },
  "face.eyeColor": { color: true, default: "chestnut", about: "Eye colour" },
  "face.brows": { options: ["none", "soft", "raised", "angry", "thick"], default: "soft", about: "Eyebrows" },
  "face.nose": { options: ["none", "button", "pointy", "round"], default: "button", about: "Nose" },
  "face.mouth": { options: ["smile", "grin", "open", "neutral", "smirk"], default: "smile", about: "Mouth" },
  "face.ears": { options: ["round", "pointy", "cat", "none"], default: "round", about: "Ears" },
  "face.facialHair": { options: ["none", "moustache", "beard", "goatee"], default: "none", about: "Facial hair, in the hair colour" },
  "face.details": { options: ["none", "blush", "freckles"], default: "none", about: "Face details" },
  "hair.style": { options: ["bald", "buzz", "short", "spiky", "bob", "long", "ponytail", "bun", "curly", "mohawk", "pigtails"], default: "short", about: "Hair style" },
  "hair.color": { color: true, default: "chestnut", about: "Hair colour" },
  "top.style": { options: ["none", "tshirt", "longsleeve", "hoodie", "sweater", "jacket", "tank", "dress"], default: "tshirt", about: "Top" },
  "top.color": { color: true, default: "teal", about: "Top colour" },
  "top.accent": { color: true, default: "white", about: "Second colour of a top: a jacket's shirt, a hoodie's strings, a sweater's stripe" },
  "bottom.style": { options: ["none", "pants", "shorts", "skirt"], default: "pants", about: "Bottoms (a dress has its own skirt)" },
  "bottom.color": { color: true, default: "navy", about: "Bottoms colour" },
  "shoes.style": { options: ["bare", "sneakers", "boots", "sandals"], default: "sneakers", about: "Shoes" },
  "shoes.color": { color: true, default: "white", about: "Shoes colour" },
  "glasses.style": { options: ["none", "round", "square", "sunglasses"], default: "none", about: "Glasses" },
  "glasses.color": { color: true, default: "black", about: "Glasses colour" },
  "headwear.style": { options: ["none", "cap", "beanie", "tophat", "crown", "helmet", "wizard", "headband", "bow"], default: "none", about: "Something on the head" },
  "headwear.color": { color: true, default: "red", about: "Headwear colour" },
  "earrings.style": { options: ["none", "studs", "hoops"], default: "none", about: "Earrings" },
  "earrings.color": { color: true, default: "gold", about: "Earrings colour" },
  "neckwear.style": { options: ["none", "scarf", "necklace", "bowtie", "tie"], default: "none", about: "Something at the neck" },
  "neckwear.color": { color: true, default: "red", about: "Neckwear colour" },
  "back.style": { options: ["none", "backpack", "cape", "wings"], default: "none", about: "Something on the back" },
  "back.color": { color: true, default: "orange", about: "Back colour" },
} as const satisfies Record<string, Slot>;
export type SlotName = keyof typeof SLOTS;
export type Recipe = { [K in SlotName]: (typeof SLOTS)[K]["default"] extends number ? number : string };

/** Characters to start from. */
export const PRESETS: Record<string, Partial<Recipe>> = {
  explorer: { "hair.style": "short", "hair.color": "chestnut", "top.style": "jacket", "top.color": "green", "top.accent": "beige", "bottom.style": "shorts", "bottom.color": "beige", "shoes.style": "boots", "shoes.color": "chestnut", "back.style": "backpack", "back.color": "orange", "headwear.style": "cap", "headwear.color": "beige" },
  student: { "hair.style": "bob", "hair.color": "black", "top.style": "sweater", "top.color": "navy", "top.accent": "white", "bottom.style": "skirt", "bottom.color": "grey", "glasses.style": "round", "face.details": "blush" },
  wizard: { "hair.style": "long", "hair.color": "silver", "face.facialHair": "beard", "top.style": "dress", "top.color": "purple", "headwear.style": "wizard", "headwear.color": "purple", "back.style": "cape", "back.color": "navy", "shoes.style": "boots", "shoes.color": "chestnut" },
  royal: { "hair.style": "bun", "hair.color": "blonde", "top.style": "dress", "top.color": "pink", "headwear.style": "crown", "headwear.color": "gold", "earrings.style": "studs", "neckwear.style": "necklace", "neckwear.color": "gold", "back.style": "cape", "back.color": "red" },
  athlete: { "body.build": "strong", "hair.style": "buzz", "hair.color": "black", "body.skin": "brown", "top.style": "tank", "top.color": "red", "bottom.style": "shorts", "bottom.color": "black", "shoes.style": "sneakers", "shoes.color": "white", "headwear.style": "headband", "headwear.color": "white" },
  rocker: { "hair.style": "mohawk", "hair.color": "pink", "top.style": "jacket", "top.color": "black", "top.accent": "red", "bottom.style": "pants", "bottom.color": "black", "shoes.style": "boots", "shoes.color": "black", "glasses.style": "sunglasses", "earrings.style": "hoops", "earrings.color": "silver" },
  knight: { "body.build": "strong", "top.style": "longsleeve", "top.color": "silver", "bottom.style": "pants", "bottom.color": "grey", "shoes.style": "boots", "shoes.color": "grey", "headwear.style": "helmet", "headwear.color": "silver", "back.style": "cape", "back.color": "blue" },
  scientist: { "hair.style": "curly", "hair.color": "ginger", "top.style": "jacket", "top.color": "white", "top.accent": "blue", "bottom.style": "pants", "bottom.color": "navy", "glasses.style": "square", "face.details": "freckles", "neckwear.style": "tie", "neckwear.color": "blue" },
};

export const DEFAULT_RECIPE = Object.fromEntries(Object.entries(SLOTS).map(([name, slot]) => [name, slot.default])) as Recipe;

/** A colour as sRGB 0–1, from a name or #rgb / #rrggbb; undefined when it's neither. */
export function colorOf(value: string): [number, number, number] | undefined {
  const hex = (COLORS[value.toLowerCase()] ?? value).replace(/^#/, "");
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return undefined;
  const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
  return [0, 2, 4].map((start) => parseInt(full.slice(start, start + 2), 16) / 255) as [number, number, number];
}

/** `value` for `name`, checked; what's wrong, in words, when it isn't one. */
export function slotValue(name: string, value: string | number): string | number {
  const slot = (SLOTS as Record<string, Slot>)[name];
  if (!slot) throw new EngineError("invalid_input", `A character has no part ${name}; it has ${Object.keys(SLOTS).join(", ")}.`);
  if ("range" in slot) {
    const number = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(number) || number < slot.range[0] || number > slot.range[1]) throw new EngineError("invalid_input", `${name} is a number from ${slot.range[0]} to ${slot.range[1]}, not ${value}.`);
    return number;
  }
  const text = String(value).trim();
  if ("color" in slot) {
    if (!colorOf(text)) throw new EngineError("invalid_input", `${name} is a colour: #rrggbb or one of ${Object.keys(COLORS).join(", ")}; not ${text}.`);
    return text.toLowerCase();
  }
  if (!slot.options.includes(text)) throw new EngineError("invalid_input", `${name} is one of ${slot.options.join(", ")}; not ${text}.`);
  return text;
}

/** A recipe from `base` with `changes` ("part=value") on it, every value checked. */
export function changeRecipe(base: Partial<Recipe>, changes: string[]): Recipe {
  const recipe = { ...DEFAULT_RECIPE, ...base } as Record<string, string | number>;
  for (const change of changes) {
    const split = change.indexOf("=");
    if (split < 1) throw new EngineError("invalid_input", `Give a change as part=value, like hair.color=red; not ${change}.`);
    const name = change.slice(0, split).trim();
    recipe[name] = slotValue(name, change.slice(split + 1));
  }
  for (const [name, value] of Object.entries(recipe)) recipe[name] = slotValue(name, value);
  return recipe as Recipe;
}

/** A random recipe, the same for the same seed. */
export function surprise(seed: number): Recipe {
  let state = seed >>> 0 || 1;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  const skins = ["porcelain", "fair", "light", "tan", "olive", "brown", "dark", "deep"];
  const hairs = ["black", "chestnut", "brown", "blonde", "ginger", "auburn", "silver", "pink", "blue", "purple"];
  const clothes = ["red", "orange", "yellow", "lime", "green", "teal", "cyan", "blue", "navy", "purple", "pink", "white", "grey", "black", "beige"];
  const rare = (slot: { options: readonly string[] }, chance: number) => (next() < chance ? pick(slot.options.filter((option) => option !== "none")) : "none");
  const recipe: Record<string, string | number> = { ...DEFAULT_RECIPE };
  for (const [name, slot] of Object.entries(SLOTS) as [string, Slot][]) {
    if ("range" in slot) continue;
    if ("color" in slot) recipe[name] = name === "body.skin" ? pick(skins) : name === "hair.color" ? pick(hairs) : name === "face.eyeColor" ? pick(["chestnut", "blue", "green", "black", "teal"]) : pick(clothes);
    else if (["glasses.style", "headwear.style", "earrings.style", "neckwear.style", "back.style", "face.facialHair", "face.details"].includes(name)) recipe[name] = rare(slot, 0.3);
    else recipe[name] = pick(slot.options.filter((option) => option !== "none" || name === "face.brows"));
  }
  recipe["body.height"] = Math.round((1.45 + next() * 0.4) * 100) / 100;
  if (recipe["top.style"] === "dress") recipe["bottom.style"] = "none";
  return recipe as Recipe;
}

/** The parts that make this character what it is, in words: "short chestnut hair, a teal tshirt, …". */
export function describeRecipe(recipe: Recipe): string {
  const said: string[] = [];
  const style = (part: string) => recipe[`${part}.style` as SlotName] as string;
  const color = (part: string) => recipe[`${part}.color` as SlotName] as string;
  said.push(style("hair") === "bald" ? "bald" : `${style("hair")} ${color("hair")} hair`);
  if (style("top") !== "none") said.push(`a ${color("top")} ${style("top")}`);
  if (style("bottom") !== "none" && style("top") !== "dress") said.push(`${color("bottom")} ${style("bottom")}`);
  if (style("shoes") !== "bare") said.push(`${color("shoes")} ${style("shoes")}`);
  for (const part of ["glasses", "headwear", "earrings", "neckwear", "back"]) if (style(part) !== "none") said.push(`${part === "glasses" ? "" : `${color(part)} `}${style(part)}${part === "glasses" ? " glasses" : ""}`);
  return said.join(", ");
}

// ── Building it ──────────────────────────────────────────────────────────────────────────────────────────────────

const ORDER = Object.keys(BONES) as Bone[];
const J = Object.fromEntries(ORDER.map((bone, index) => [bone, index])) as Record<Bone, number>;
/** Where the joints are on the 1.7 m body every character is drawn as, then scaled to its height. */
const JOINTS: Record<Bone, [number, number, number]> = {
  hips: [0, 0.84, 0],
  spine: [0, 0.92, 0],
  chest: [0, 1.0, 0],
  upperChest: [0, 1.08, 0],
  neck: [0, 1.22, 0],
  head: [0, 1.3, 0],
  leftShoulder: [0.04, 1.18, 0],
  leftUpperArm: [0.16, 1.18, 0],
  leftLowerArm: [0.4, 1.18, 0],
  leftHand: [0.61, 1.18, 0],
  rightShoulder: [-0.04, 1.18, 0],
  rightUpperArm: [-0.16, 1.18, 0],
  rightLowerArm: [-0.4, 1.18, 0],
  rightHand: [-0.61, 1.18, 0],
  leftUpperLeg: [0.085, 0.8, 0],
  leftLowerLeg: [0.085, 0.44, 0.005],
  leftFoot: [0.085, 0.085, 0],
  leftToes: [0.085, 0.025, 0.11],
  rightUpperLeg: [-0.085, 0.8, 0],
  rightLowerLeg: [-0.085, 0.44, 0.005],
  rightFoot: [-0.085, 0.085, 0],
  rightToes: [-0.085, 0.025, 0.11],
};

const smooth = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** Weights along a chain of joints at `stops` (ascending): each bone owns the stretch up to the next, blended across it. */
function chain(value: number, stops: [Bone, number][], blend: number): [number, number][] {
  for (let index = stops.length - 1; index > 0; index--) {
    const [bone, start] = stops[index]!;
    if (value >= start - blend) {
      const share = smooth(start - blend, start + blend, value);
      return [
        [J[bone], share],
        [J[stops[index - 1]![0]], 1 - share],
      ];
    }
  }
  return [[J[stops[0]![0]], 1]];
}

const side = (x: number) => (x >= 0 ? "left" : "right");
const one = (bone: Bone): Weigh => () => [[J[bone], 1]];
/** The hand on the side a point is on. */
const hand: Weigh = (point) => [[J[`${side(point.x)}Hand`], 1]];

/** The torso's bones by height, the shoulders taking the top corners. */
const torsoWeights: Weigh = (point) => {
  const bones = chain(point.y, [["hips", 0.84], ["spine", 0.92], ["chest", 1.0], ["upperChest", 1.08], ["neck", 1.23]], 0.035);
  const shoulder = smooth(0.11, 0.17, Math.abs(point.x)) * smooth(1.1, 1.17, point.y) * 0.6;
  return shoulder ? [...bones.map(([bone, weight]) => [bone, weight * (1 - shoulder)] as [number, number]), [J[`${side(point.x)}Shoulder`], shoulder]] : bones;
};
const armWeights: Weigh = (point) => {
  const s = side(point.x);
  return chain(Math.abs(point.x), [[`${s}Shoulder`, 0.04], [`${s}UpperArm`, 0.15], [`${s}LowerArm`, 0.4], [`${s}Hand`, 0.6]], 0.045);
};
const legWeights: Weigh = (point) => {
  const s = side(point.x);
  // Down the leg is up the chain.
  const bones = chain(-point.y, [[`${s}UpperLeg`, -0.86], [`${s}LowerLeg`, -0.44], [`${s}Foot`, -0.1]], 0.05);
  const hip = smooth(0.8, 0.88, point.y);
  return hip ? [...bones.map(([bone, weight]) => [bone, weight * (1 - hip)] as [number, number]), [J.hips, hip]] : bones;
};
const footWeights: Weigh = (point) => {
  const s = side(point.x);
  const toes = smooth(0.06, 0.1, point.z);
  return [
    [J[`${s}Foot`], 1 - toes],
    [J[`${s}Toes`], toes],
  ];
};
/** A skirt or a cape's hem follows the legs a little, so they don't push through it. */
const skirtWeights: Weigh = (point) => {
  const legs = smooth(0.86, 0.5, point.y) * 0.55;
  return [
    [J.hips, 1 - legs],
    [J[`${side(point.x)}UpperLeg`], legs],
  ];
};
const capeWeights: Weigh = (point) => chain(point.y, [["hips", 0.5], ["spine", 0.92], ["chest", 1.0], ["upperChest", 1.08]], 0.06);

interface Build {
  /** Torso and limbs radii. */
  torso: number;
  limbs: number;
  belly: number;
}
const BUILDS: Record<string, Build> = {
  slim: { torso: 0.88, limbs: 0.86, belly: 1 },
  average: { torso: 1, limbs: 1, belly: 1 },
  strong: { torso: 1.14, limbs: 1.2, belly: 1 },
  round: { torso: 1.1, limbs: 1.08, belly: 1.28 },
};

/** The torso's sections, bottom up, as [height, half-width, half-depth]. */
const TORSO: [number, number, number][] = [
  [0.775, 0.12, 0.09],
  [0.82, 0.165, 0.11],
  [0.88, 0.17, 0.112],
  [0.95, 0.15, 0.103],
  [1.03, 0.165, 0.11],
  [1.11, 0.18, 0.112],
  [1.17, 0.175, 0.105],
  [1.215, 0.13, 0.085],
  [1.24, 0.06, 0.055],
];
/** An arm's sections from the shoulder out, as [distance out, half-height, half-depth]. */
const ARM: [number, number, number][] = [
  [0.1, 0.062, 0.062],
  [0.17, 0.06, 0.058],
  [0.28, 0.054, 0.052],
  [0.4, 0.046, 0.045],
  [0.5, 0.045, 0.043],
  [0.59, 0.037, 0.035],
];
/** A leg's sections from the ankle up, as [height, half-width, half-depth]. */
const LEG: [number, number, number][] = [
  [0.07, 0.04, 0.042],
  [0.14, 0.042, 0.044],
  [0.3, 0.056, 0.06],
  [0.44, 0.058, 0.062],
  [0.62, 0.075, 0.08],
  [0.78, 0.088, 0.092],
  [0.86, 0.09, 0.095],
];

/** Makes the character a recipe describes: a skinned mesh on the profile's skeleton, standing at the origin facing +Z. */
export function makeCharacter(recipe: Recipe): Glb {
  const build = BUILDS[recipe["body.build"]]!;
  const paint = (name: string, color: string, extra: Partial<Material> = {}): Material => ({ name, color: colorOf(color)!, ...extra });
  const skinColor = colorOf(recipe["body.skin"])!;
  const skin = paint("skin", recipe["body.skin"]);
  const shade = (color: [number, number, number], by: number): [number, number, number] => color.map((value) => Math.max(0, Math.min(1, value * by))) as [number, number, number];
  const skinShade: Material = { name: "skin shade", color: shade(skinColor, 0.86) };
  const hair = paint("hair", recipe["hair.color"], { roughness: 0.6, doubleSided: true });
  const ink: Material = { name: "ink", color: [0.1, 0.09, 0.1], roughness: 0.4 };
  const white: Material = { name: "eye white", color: [0.97, 0.97, 0.97], roughness: 0.3 };
  const top = paint("top", recipe["top.color"]);
  const accent = paint("top accent", recipe["top.accent"]);
  const bottom = paint("bottom", recipe["bottom.color"]);
  const shoes = paint("shoes", recipe["shoes.color"]);
  const metal = (color: string) => ["gold", "silver"].includes(color) || color === "grey";
  const part = (name: string) => paint(name, recipe[`${name}.color` as SlotName] as string, metal(recipe[`${name}.color` as SlotName] as string) ? { metalness: 0.65, roughness: 0.35 } : {});
  const out = new Builder();
  const add = (shape: Shape, material: Material, weigh: Weigh) => out.add(shape, material, weigh);
  const mirror = new Matrix4().makeScale(-1, 1, 1);
  const both = (shape: Shape, material: Material, weigh: Weigh) => {
    add(shape, material, weigh);
    add(place(shape, mirror), material, weigh);
  };

  // Body.
  const torsoSections = (grow = 0, from = 0, to = Infinity, flare = 1): Section[] =>
    TORSO.filter(([y]) => y >= from - 1e-6 && y <= to + 1e-6).map(([y, x, z]) => {
      const belly = 1 + (build.belly - 1) * smooth(0.8, 0.95, y) * smooth(1.12, 1.0, y);
      return { centre: new Vector3(0, y, 0.004), x: x * build.torso * belly * flare + grow, z: z * build.torso * belly * flare + grow, round: 0.85 };
    });
  add(loft(torsoSections(), { axis: "y", segments: 24 }), skin, torsoWeights);
  add(place(tube(0.048 * build.limbs, 0.046 * build.limbs, 0.16, { caps: false }), at([0, 1.2, 0])), skin, (point) => chain(point.y, [["upperChest", 1.08], ["neck", 1.23], ["head", 1.31]], 0.03));
  const armSections = (grow = 0, from = 0, to = Infinity): Section[] => ARM.filter(([x]) => x >= from - 1e-6 && x <= to + 1e-6).map(([x, y, z]) => ({ centre: new Vector3(x, JOINTS.leftUpperArm[1], 0), x: y * build.limbs + grow, z: z * build.limbs + grow }));
  const legSections = (grow = 0, from = 0, to = Infinity): Section[] => LEG.filter(([y]) => y >= from - 1e-6 && y <= to + 1e-6).map(([y, x, z]) => ({ centre: new Vector3(0.085, y, 0.004), x: x * build.limbs + grow, z: z * build.limbs + grow }));
  both(loft(armSections(), { axis: "x", segments: 16 }), skin, armWeights);
  both(loft(legSections(), { axis: "y", segments: 16 }), skin, legWeights);
  // Hands: a mitten and a thumb.
  both(place(blob(0.068, 0.033, 0.05, { round: 0.8 }), at([0.66, 1.18, 0.002])), skin, hand);
  both(place(blob(0.032, 0.02, 0.02), at([0.625, 1.178, 0.045], [0, -35, 0])), skin, hand);
  // Feet, under whatever shoes cover them.
  if (recipe["shoes.style"] === "bare" || recipe["shoes.style"] === "sandals") both(place(blob(0.046, 0.04, 0.1, { round: 0.6 }), at([0.085, 0.04, 0.045])), skin, footWeights);

  // Head.
  const scale = { small: 0.9, normal: 1, big: 1.14 }[recipe["body.headSize"]]!;
  const shapeOf = { round: { round: 0.92, a: 0.16, b: 0.17, c: 0.155 }, boxy: { round: 0.45, a: 0.16, b: 0.165, c: 0.15 }, oval: { round: 0.8, a: 0.15, b: 0.185, c: 0.15 } }[recipe["body.head"]]!;
  const a = shapeOf.a * scale;
  const b = shapeOf.b * scale;
  const c = shapeOf.c * scale;
  const centre = new Vector3(0, 1.3 + b * 0.92, 0.01);
  const power = 2 / shapeOf.round;
  /** How far forward the head's surface is at (x, y) from its centre. */
  const front = (x: number, y: number) => c * Math.max(0, 1 - Math.abs(x / a) ** power - Math.abs(y / b) ** power) ** (1 / power);
  const head = one("head");
  add(place(blob(a, b, c, { round: shapeOf.round, segments: 32, rings: 24 }), at(centre.toArray() as [number, number, number])), skin, head);
  /** A point on the face: `x`, `y` from the head's centre, `out` past its surface. */
  const onFace = (x: number, y: number, out = 0): [number, number, number] => [centre.x + x, centre.y + y, centre.z + front(x, y) + out];
  const facing = (x: number, y: number) => {
    // Turned to the surface's slope, so features sit flat on a round head.
    const dx = front(x + 0.002, y) - front(x - 0.002, y);
    const dy = front(x, y + 0.002) - front(x, y - 0.002);
    return [(Math.atan2(dy, 0.004) * 180) / Math.PI, (-Math.atan2(dx, 0.004) * 180) / Math.PI, 0] as [number, number, number];
  };
  const feature = (shape: Shape, material: Material, x: number, y: number, out: number, turn: [number, number, number] = [0, 0, 0], size: [number, number, number] = [1, 1, 1]) => {
    const [tx, ty] = facing(x, y);
    add(place(shape, at(onFace(x, y, out), [tx + turn[0], ty + turn[1], turn[2]], size)), material, head);
  };
  /** An arc in the face's plane, curving down (a smile) or up (a happy eye). */
  const arc = (radius: number, thickness: number, share: number, x: number, y: number, up: boolean, material: Material, tilt = 0) => {
    const centred = new Matrix4().makeRotationY(-share * Math.PI);
    const upright = new Matrix4().makeRotationX(up ? -Math.PI / 2 : Math.PI / 2);
    const [tx, ty] = facing(x, y);
    const turned = at(onFace(x, y, 0.004), [tx, ty, tilt]).multiply(upright).multiply(centred);
    add(place(ring(radius, thickness, { arc: share, segments: 16, sides: 6 }), turned), material, head);
  };

  const eyeX = 0.064 * scale;
  const eyeY = -0.01 * b / 0.17;
  const iris = paint("iris", recipe["face.eyeColor"], { roughness: 0.3 });
  const eye = (x: number, kind: string) => {
    if (kind === "happy") return arc(0.026 * scale, 0.011, 0.5, x, eyeY - 0.012, true, ink);
    if (kind === "dot") {
      feature(blob(0.022, 0.03, 0.012), ink, x, eyeY, -0.003, [0, 0, 0], [scale, scale, 1]);
      return feature(blob(0.007, 0.007, 0.004), white, x + 0.008 * scale, eyeY + 0.012 * scale, 0.007);
    }
    feature(blob(0.036, 0.041, 0.01), white, x, eyeY, -0.002, [0, 0, 0], [scale, scale, 1]);
    feature(blob(0.024, 0.029, 0.011), iris, x, eyeY - 0.004 * scale, 0.002, [0, 0, 0], [scale, scale, 1]);
    feature(blob(0.012, 0.015, 0.011), ink, x, eyeY - 0.004 * scale, 0.005, [0, 0, 0], [scale, scale, 1]);
    feature(blob(0.007, 0.007, 0.004), white, x + 0.009 * scale, eyeY + 0.008 * scale, 0.012);
    if (kind === "sleepy") feature(blob(0.04, 0.022, 0.014), skinShade, x, eyeY + 0.022 * scale, 0.004, [0, 0, 0], [scale, scale, 1]);
  };
  const eyes = recipe["face.eyes"];
  eye(eyeX, eyes === "wink" ? "big" : eyes);
  eye(-eyeX, eyes === "wink" ? "happy" : eyes);

  const brows = recipe["face.brows"];
  if (brows !== "none") {
    const tilt = { soft: 0, raised: -10, angry: 16, thick: 4 }[brows]!;
    const thick = brows === "thick" ? 1.7 : 1;
    for (const x of [eyeX, -eyeX]) feature(blob(0.03, 0.007 * thick, 0.007), hair, x, eyeY + 0.058 * scale, 0.002, [0, 0, x > 0 ? tilt : -tilt], [scale, 1, 1]);
  }
  const nose = recipe["face.nose"];
  if (nose === "button") feature(blob(0.016, 0.013, 0.012), skinShade, 0, -0.05 * scale, 0.004);
  if (nose === "round") feature(blob(0.024, 0.02, 0.02), skinShade, 0, -0.05 * scale, 0.004);
  if (nose === "pointy") feature(tube(0.016, 0, 0.035, { segments: 10 }), skin, 0, -0.045 * scale, -0.004, [90, 0, 0]);
  const mouthY = -0.092 * scale;
  const mouth = recipe["face.mouth"];
  const lips: Material = { name: "mouth", color: [0.45, 0.13, 0.15], roughness: 0.5 };
  if (mouth === "smile") arc(0.032 * scale, 0.009, 0.4, 0, mouthY + 0.02 * scale, false, lips);
  if (mouth === "smirk") arc(0.028 * scale, 0.009, 0.3, 0.012, mouthY + 0.015 * scale, false, lips, 12);
  if (mouth === "neutral") feature(blob(0.026, 0.005, 0.006), lips, 0, mouthY, 0.001);
  if (mouth === "open") {
    feature(blob(0.026, 0.022, 0.01), lips, 0, mouthY, -0.002);
    feature(blob(0.016, 0.009, 0.006), paint("tongue", "#e27a86"), 0, mouthY - 0.01, 0.004);
  }
  if (mouth === "grin") {
    feature(blob(0.036, 0.02, 0.009), lips, 0, mouthY, -0.002);
    feature(blob(0.032, 0.01, 0.006), white, 0, mouthY + 0.006, 0.003);
  }
  const details = recipe["face.details"];
  if (details === "blush") for (const x of [0.1, -0.1]) feature(blob(0.026, 0.014, 0.006), paint("blush", "#f2a0a8", { roughness: 0.9 }), x * scale, -0.055 * scale, 0);
  if (details === "freckles")
    for (const [x, y] of [
      [0.085, -0.05],
      [0.1, -0.06],
      [0.07, -0.062],
      [0.092, -0.072],
    ] as [number, number][])
      for (const sign of [1, -1]) feature(blob(0.004, 0.004, 0.003), paint("freckles", "#a0603a"), sign * x * scale, y * scale, 0.001);

  const ears = recipe["face.ears"];
  if (ears === "round") both(place(blob(0.022, 0.035, 0.028), at([a * 0.98, centre.y - 0.012, centre.z - 0.01])), skin, head);
  if (ears === "pointy") both(place(tube(0.024, 0, 0.09, { segments: 10, depth: 0.5 }), at([a * 0.92, centre.y, centre.z - 0.01], [0, 0, -62])), skin, head);
  if (ears === "cat") both(place(tube(0.05, 0, 0.08, { segments: 4, depth: 0.45 }), at([a * 0.62, centre.y + b * 0.88, centre.z - 0.01], [0, 45, -18])), hair, head);

  /** A shell of the head's own shape, `grow` out, kept where `keep` says (its arguments run -1..1 across the head). */
  const shell = (grow: number, keep: (x: number, y: number, z: number) => boolean, material: Material = hair) =>
    add(place(blob(a + grow, b + grow, c + grow, { round: shapeOf.round, segments: 32, rings: 24, keep: (p) => keep(p.x / (a + grow), p.y / (b + grow), p.z / (c + grow)) }), at(centre.toArray() as [number, number, number])), { ...material, doubleSided: true }, head);
  const facialHair = recipe["face.facialHair"];
  if (facialHair === "moustache") for (const sign of [1, -1]) feature(blob(0.028, 0.011, 0.01), hair, sign * 0.022 * scale, -0.07 * scale, 0.002, [0, 0, sign * -12]);
  if (facialHair === "goatee") feature(blob(0.028, 0.03, 0.016), hair, 0, -0.135 * scale, -0.004);
  if (facialHair === "beard") {
    // Along the jaw and up the sideburns, the mouth left clear.
    shell(0.008, (x, y, z) => z > -0.35 && (y < -0.42 || (Math.abs(x) > 0.78 && y < 0.15)) && !(z > 0.4 && Math.abs(x) < 0.36 && y > -0.78));
    for (const sign of [1, -1]) feature(blob(0.03, 0.011, 0.01), hair, sign * 0.024 * scale, -0.07 * scale, 0.002, [0, 0, sign * -12]);
  }

  // Hair: shells over the head, open where the face is.
  const style = recipe["hair.style"];
  const headwear = recipe["headwear.style"];
  const covered = ["cap", "beanie", "tophat", "helmet", "wizard"].includes(headwear);
  /** Kept above a line that is low at the back and high over the forehead. */
  const capLine = (forehead: number, back: number) => (x: number, y: number, z: number) => y > forehead + (back - forehead) * smooth(0.4, -0.6, z) && !(z > 0.2 && Math.abs(x) < 0.62 && y < forehead);
  if (style !== "bald") {
    const grow = style === "buzz" ? 0.006 : 0.014;
    const long = ["bob", "long", "pigtails"].includes(style);
    shell(grow, long ? capLine(0.35, -0.95) : style === "curly" ? capLine(0.3, -0.5) : capLine(0.42, -0.45));
    if (long) shell(grow * 0.6, (x, y, z) => z < 0.45 && y < 0.5 && y > -0.95 && Math.abs(x) > 0.55);
    if (style === "long") add(place(blob(0.15 * scale, 0.24, 0.05, { round: 0.7 }), at([0, centre.y - 0.2, centre.z - c - 0.005], [-8, 0, 0])), hair, head);
    if (style === "ponytail") {
      add(place(blob(0.05, 0.13, 0.05), at([0, centre.y - 0.06, centre.z - c - 0.06], [-25, 0, 0])), hair, head);
      add(place(ring(0.03, 0.014), at([0, centre.y + 0.05, centre.z - c - 0.015], [65, 0, 0])), paint("hair tie", recipe["top.color"]), head);
    }
    if (style === "pigtails") both(place(blob(0.045, 0.1, 0.045), at([a + 0.02, centre.y - 0.08, centre.z - 0.03], [0, 0, 18])), hair, head);
    if (style === "bun" && !covered) add(place(blob(0.07, 0.065, 0.07), at([0, centre.y + b + 0.03, centre.z - 0.04])), hair, head);
    if (style === "spiky" && !covered)
      for (const [x, z, lean] of [
        [0, 0.05, 0],
        [0.07, 0.02, -25],
        [-0.07, 0.02, 25],
        [0.04, -0.07, -15],
        [-0.04, -0.07, 15],
        [0, -0.04, 0],
        [0.1, -0.04, -40],
        [-0.1, -0.04, 40],
      ] as [number, number, number][])
        add(place(tube(0.045, 0, 0.09, { segments: 8 }), at([x * scale, centre.y + b * 0.82, centre.z + z * scale], [z < 0 ? -25 : 15, 0, lean])), hair, head);
    if (style === "mohawk" && !covered)
      for (let step = 0; step < 6; step++) {
        const angle = (-35 + step * 22) * (Math.PI / 180);
        add(place(tube(0.03, 0, 0.1, { segments: 6, depth: 2 }), at([0, centre.y + Math.cos(angle) * b, centre.z + Math.sin(angle) * c], [(angle * 180) / Math.PI, 0, 0])), hair, head);
      }
    if (style === "curly")
      for (let step = 0; step < 14; step++) {
        const around = step * 2.4;
        const up = 0.15 + (step % 4) * 0.22;
        const point = new Vector3(Math.sin(around) * Math.cos(up), Math.sin(up), Math.cos(around) * Math.cos(up));
        if (point.z > 0.45 && point.y < 0.55) continue;
        add(place(blob(0.05, 0.05, 0.05), at([centre.x + point.x * (a + 0.02), centre.y + point.y * (b + 0.02), centre.z + point.z * (c + 0.02)])), hair, head);
      }
  }

  // Headwear.
  const hat = part("headwear");
  const crown = centre.y + b;
  // Hats are shells of the head's shape, outside the hair.
  const over = style === "bald" ? 0.012 : style === "curly" ? 0.05 : 0.026;
  if (headwear === "cap") {
    shell(over, (x, y) => y > 0.3, hat);
    add(place(blob(0.13 * scale, 0.009, 0.1 * scale, { round: 0.8 }), at([0, centre.y + (b + over) * 0.4, centre.z + c + over + 0.06 * scale], [-6, 0, 0])), hat, head);
    add(place(blob(0.016, 0.01, 0.016), at([0, crown + over, centre.z])), hat, head);
  }
  if (headwear === "beanie") {
    shell(over + 0.004, (x, y) => y > 0.15, hat);
    add(place(ring(1, 0.04, { segments: 32 }), at([centre.x, centre.y + 0.2 * (b + over), centre.z], [0, 0, 0], [(a + over) * 0.98, 1, (c + over) * 0.98])), hat, head);
    add(place(blob(0.035, 0.035, 0.035), at([0, crown + over + 0.02, centre.z])), hat, head);
  }
  if (headwear === "tophat") {
    add(place(tube(0.11 * scale, 0.115 * scale, 0.22, { depth: 0.9 }), at([0, crown - 0.03, centre.z])), hat, head);
    add(place(tube(0.2 * scale, 0.2 * scale, 0.012, { depth: 0.85 }), at([0, crown - 0.03, centre.z])), hat, head);
  }
  if (headwear === "wizard") {
    add(place(tube(0.16 * scale, 0, 0.42, { segments: 24 }), at([0, crown - 0.05, centre.z], [-10, 0, 0])), hat, head);
    add(place(tube(0.26 * scale, 0.26 * scale, 0.012), at([0, crown - 0.05, centre.z])), hat, head);
  }
  if (headwear === "crown") {
    add(place(tube(0.1 * scale, 0.11 * scale, 0.05, { caps: false, segments: 20 }), at([0, crown - 0.03, centre.z])), { ...hat, doubleSided: true }, head);
    for (let step = 0; step < 5; step++) {
      const angle = (step / 5) * 2 * Math.PI;
      add(place(tube(0.022, 0, 0.05, { segments: 6 }), at([Math.sin(angle) * 0.105 * scale, crown + 0.02, centre.z + Math.cos(angle) * 0.105 * scale])), hat, head);
    }
    add(place(blob(0.014, 0.014, 0.01), at([0, crown - 0.005, centre.z + 0.112 * scale])), paint("gem", "red", { roughness: 0.2, glow: 0.2 }), head);
  }
  if (headwear === "helmet") {
    shell(over + 0.006, (x, y, z) => y > -0.75 && !(z > 0.3 && Math.abs(x) < 0.7 && y < 0.3), hat);
    add(place(blob(0.012, 0.06, 0.1), at([0, crown + 0.02, centre.z - 0.02])), paint("plume", recipe["back.color"]), head);
  }
  if (headwear === "headband") add(place(ring(1, 0.03), at([centre.x, centre.y + b * 0.45, centre.z], [0, 0, 0], [a * 0.96 + 0.012, 1, c * 0.96 + 0.012])), hat, head);
  if (headwear === "bow") for (const sign of [1, -1]) add(place(tube(0.04, 0, 0.07, { segments: 8, depth: 0.5 }), at([sign * 0.07, crown - 0.01, centre.z - 0.02], [0, 0, sign * 90])), hat, head);

  // Glasses.
  const glasses = recipe["glasses.style"];
  if (glasses !== "none") {
    const frame = paint("glasses", recipe["glasses.color"], { roughness: 0.3, metalness: metal(recipe["glasses.color"]) ? 0.65 : 0 });
    const lensY = eyeY;
    for (const x of [eyeX, -eyeX]) {
      const [tx, ty] = facing(x, lensY);
      const where = onFace(x, lensY, 0.016);
      if (glasses === "sunglasses") add(place(blob(0.042 * scale, 0.03 * scale, 0.006), at(where, [tx, ty, 0])), { name: "lens", color: [0.08, 0.08, 0.1], roughness: 0.15, metalness: 0.3 }, head);
      else add(place(ring(glasses === "square" ? 0.05 * scale : 0.036 * scale, 0.008, { segments: glasses === "square" ? 4 : 24 }), at(where, [tx + 90, ty, glasses === "square" ? 45 : 0], glasses === "square" ? [1, 1, 0.75] : [1, 1, 1])), frame, head);
      // The arm back to the ear.
      add(place(tube(0.004, 0.004, c * 0.95, { segments: 6 }), at([Math.sign(x) * a * 0.97, centre.y + lensY, centre.z + front(eyeX * 1.5, lensY) * 0.4], [-90, 0, 0])), frame, head);
    }
    add(place(tube(0.004, 0.004, eyeX * 0.6, { segments: 6 }), at(onFace(eyeX * 0.3, lensY + 0.006, 0.014), [0, 0, 90])), frame, head);
  }
  const earrings = recipe["earrings.style"];
  if (earrings !== "none" && ears !== "none")
    both(place(earrings === "hoops" ? ring(0.016, 0.005) : blob(0.009, 0.009, 0.009), at([a * 0.99, centre.y - 0.05 - (earrings === "hoops" ? 0.014 : 0), centre.z - 0.01], [0, 90, 90])), part("earrings"), head);

  // Clothes: shells over the body, following the same bones.
  const topStyle = recipe["top.style"];
  const bottomStyle = topStyle === "dress" ? "none" : recipe["bottom.style"];
  const shell2 = (sections: Section[], axis: "x" | "y", material: Material, weigh: Weigh, mirrored: boolean) => {
    const shape = loft(sections, { axis, segments: axis === "y" ? 24 : 16, caps: false });
    if (mirrored) both(shape, { ...material, doubleSided: true }, weigh);
    else add(shape, { ...material, doubleSided: true }, weigh);
  };
  if (topStyle !== "none") {
    shell2(torsoSections(0.009, topStyle === "dress" ? 0.88 : 0.86, 1.24), "y", top, torsoWeights, false);
    const sleeve = { tshirt: 0.3, longsleeve: 0.585, hoodie: 0.585, sweater: 0.585, jacket: 0.585, tank: 0, dress: 0.22 }[topStyle]!;
    if (sleeve) shell2(armSections(0.01, 0.1, sleeve), "x", top, armWeights, true);
    if (sleeve > 0.5) both(place(ring(1, 0.016, { segments: 16 }), at([sleeve - 0.005, JOINTS.leftUpperArm[1], 0], [0, 0, 90], [0.043 * build.limbs + 0.012, 1, 0.041 * build.limbs + 0.012])), topStyle === "sweater" ? accent : top, armWeights);
    if (topStyle === "hoodie") {
      add(place(ring(1, 0.06, { segments: 20 }), at([0, 1.25, -0.03], [-20, 0, 0], [0.1, 1, 0.09])), top, (point) => chain(point.y, [["upperChest", 1.1], ["neck", 1.24]], 0.03));
      add(place(blob(0.1, 0.05, 0.02, { round: 0.6 }), at([0, 0.95, 0.105 * build.torso * build.belly + 0.01])), top, torsoWeights);
      for (const sign of [1, -1]) add(place(tube(0.005, 0.005, 0.09, { segments: 6 }), at([sign * 0.035, 1.12, 0.1 * build.torso + 0.016])), accent, torsoWeights);
    }
    if (topStyle === "jacket") {
      // The shirt showing down the open front, and a collar.
      add(place(blob(0.05, 0.15, 0.012, { round: 0.6 }), at([0, 1.07, 0.112 * build.torso * build.belly + 0.012])), accent, torsoWeights);
      add(place(ring(1, 0.03, { segments: 24 }), at([0, 1.225, 0.01], [-12, 0, 0], [0.085 * build.torso, 1, 0.075 * build.torso])), top, (point) => chain(point.y, [["upperChest", 1.08], ["neck", 1.24]], 0.04));
    }
    if (topStyle === "sweater") add(place(ring(1, 0.03, { segments: 24 }), at([0, 1.05, 0.004], [0, 0, 0], [0.165 * build.torso + 0.012, 1, 0.11 * build.torso + 0.012])), accent, torsoWeights);
    if (topStyle === "dress") shell2([{ centre: new Vector3(0, 0.88, 0.004), x: 0.172 * build.torso * build.belly + 0.012, z: 0.114 * build.torso * build.belly + 0.012 }, { centre: new Vector3(0, 0.7, 0.004), x: 0.24, z: 0.19 }, { centre: new Vector3(0, 0.46, 0.01), x: 0.31, z: 0.26 }], "y", top, skirtWeights, false);
  }
  if (bottomStyle !== "none") {
    shell2(torsoSections(0.012, 0.775, 0.95), "y", bottom, torsoWeights, false);
    add(place(blob(0.115 * build.torso, 0.03, 0.09 * build.torso), at([0, 0.785, 0.004])), bottom, () => [[J.hips, 1]]);
    if (bottomStyle === "pants") shell2(legSections(0.012, 0.07, 0.86), "y", bottom, legWeights, true);
    if (bottomStyle === "shorts") shell2(legSections(0.014, 0.6, 0.86), "y", bottom, legWeights, true);
    if (bottomStyle === "skirt") shell2([{ centre: new Vector3(0, 0.95, 0.004), x: 0.152 * build.torso * build.belly + 0.014, z: 0.105 * build.torso * build.belly + 0.014 }, { centre: new Vector3(0, 0.78, 0.004), x: 0.22, z: 0.17 }, { centre: new Vector3(0, 0.58, 0.008), x: 0.28, z: 0.23 }], "y", bottom, skirtWeights, false);
  }
  const shoeStyle = recipe["shoes.style"];
  if (shoeStyle === "sneakers" || shoeStyle === "boots") {
    both(place(blob(0.056, 0.05, 0.115, { round: 0.5 }), at([0.085, 0.05, 0.05])), shoes, footWeights);
    both(place(blob(0.058, 0.014, 0.118, { round: 0.4 }), at([0.085, 0.014, 0.05])), shoeStyle === "sneakers" ? paint("sole", "white") : paint("sole", "#3a2a20"), footWeights);
    if (shoeStyle === "boots") shell2(legSections(0.016, 0.07, 0.3), "y", shoes, legWeights, true);
  }
  if (shoeStyle === "sandals") both(place(blob(0.052, 0.01, 0.11, { round: 0.4 }), at([0.085, 0.009, 0.05])), shoes, footWeights);

  // Neckwear.
  const neckwear = recipe["neckwear.style"];
  const neckPart = part("neckwear");
  const neckWeights: Weigh = (point) => chain(point.y, [["upperChest", 1.08], ["neck", 1.24]], 0.04);
  if (neckwear === "scarf") {
    add(place(ring(0.062, 0.05, { segments: 20 }), at([0, 1.235, 0.005])), neckPart, neckWeights);
    add(place(blob(0.035, 0.09, 0.016, { round: 0.6 }), at([0.04, 1.14, 0.118 * build.torso], [-10, 0, 8])), neckPart, torsoWeights);
  }
  if (neckwear === "necklace") {
    add(place(ring(1, 0.008, { segments: 32 }), at([0, 1.2, 0.02], [-25, 0, 0], [0.085, 1, 0.1])), neckPart, neckWeights);
    add(place(blob(0.016, 0.02, 0.008), at([0, 1.145, 0.112 * build.torso])), neckPart, torsoWeights);
  }
  if (neckwear === "bowtie") for (const sign of [1, -1]) add(place(tube(0.024, 0.005, 0.04, { segments: 6, depth: 0.5 }), at([0, 1.215, 0.075 * build.torso + 0.01], [0, 0, sign * 90])), neckPart, neckWeights);
  if (neckwear === "tie") {
    add(place(blob(0.016, 0.014, 0.01), at([0, 1.21, 0.08 * build.torso + 0.012])), neckPart, neckWeights);
    add(place(blob(0.022, 0.11, 0.008, { round: 0.5 }), at([0, 1.08, 0.112 * build.torso + 0.012], [-6, 0, 0])), neckPart, torsoWeights);
  }

  // On the back.
  const back = recipe["back.style"];
  const backPart = part("back");
  const behind = -0.112 * build.torso - 0.012;
  if (back === "backpack") {
    add(place(blob(0.13, 0.16, 0.06, { round: 0.5 }), at([0, 1.04, behind - 0.05])), backPart, () => [[J.upperChest, 0.6], [J.chest, 0.4]]);
    add(place(blob(0.09, 0.06, 0.03, { round: 0.5 }), at([0, 0.95, behind - 0.1])), backPart, () => [[J.chest, 1]]);
    for (const sign of [1, -1]) add(place(ring(1, 0.012, { segments: 20 }), at([sign * 0.09, 1.08, -0.01], [0, 0, 90], [0.13, 1, 0.125 * build.torso])), backPart, torsoWeights);
  }
  if (back === "cape") {
    const cape: Section[] = [1.22, 1.0, 0.75, 0.5].map((y, index) => ({ centre: new Vector3(0, y, behind - 0.01 - index * 0.025), x: 0.17 + index * 0.035, z: 0.004 }));
    add(loft(cape, { axis: "y", caps: false, segments: 16 }), { ...backPart, doubleSided: true }, capeWeights);
  }
  if (back === "wings") both(place(blob(0.2, 0.12, 0.012, { round: 0.7 }), at([0.15, 1.15, behind - 0.03], [0, 25, 20])), { ...backPart, glow: 0.15 }, () => [[J.upperChest, 1]]);

  // On the profile's skeleton; `prepare` scales it to its height.
  return out.write("Body", {
    names: ORDER.map((bone) => BONES[bone]),
    parents: ORDER.map((bone) => (PARENT[bone] ? J[PARENT[bone]!] : undefined)),
    places: ORDER.map((bone) => new Vector3(...JOINTS[bone])),
  });
}
