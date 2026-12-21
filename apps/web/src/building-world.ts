// The little world that assembles itself where a game will be, while the agent makes it (game-building.tsx). It tells
// the work's four stages: a blueprint in lines, then bare blocks, then the blocks take their colours, then someone
// walks in it. Drawn on a canvas in isometric boxes; every block falls in from a small worker that carries it.
export interface World {
  /** Follows the work: the furthest stage reached (0–3), and the share of the agent's own tasks done (0–1). */
  stage(reached: number, done: number): void;
  stop(): void;
}

interface Box {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  color: Rgb;
  /** Drawn before everything that stands on the ground. */
  ground: boolean;
  /** Distance from the middle, for the wave of colour. */
  from: number;
  /** Drawn this much later than its place says: a roof over the walls that stand in front of its middle. */
  over: number;
  /** When it was put in, in world time; undefined until then. */
  placed?: number;
}
type Rgb = [number, number, number];

const GRID = 11;
const MIDDLE = 5.5;
/** How much of the world each stage may build by itself, and how coloured it may get. */
const BUILT = [0.2, 0.6, 0.94, 1];
const TINTED = [0, 0.3, 1, 1];
/** Seconds in which a stage gets about two thirds of the way to the next one's start. */
const PACE = 150;
const FRAME_MS = 1000 / 40;
const SPARK_LIFE = 0.55;
// The builder robot, one letter a pixel: P propeller, L its light, D outline, B body, S shade, V visor, E eyes.
const ROBOT_TOP: readonly [string, string] = [".PPPP.PPPP.", "...PPPPP..."];
const ROBOT = ["....DLD....", "..DDDDDDD..", ".DBBBBBBBD.", ".DVVVVVVVD.", ".DVEVVVEVD.", ".DVVVVVVVD.", ".DBBBBBBSD.", "..DSSSSSD.."];
const ROBOT_ARMS: readonly [readonly string[], readonly string[]] = [[".D.D...D.D.", ".D.......D."], ["D..D...D..D", "D.........D"]];

const GRASS: Rgb = [112, 178, 132];
const GRASS_2: Rgb = [124, 190, 142];
const EARTH: Rgb = [140, 108, 86];
const STONE: Rgb = [138, 142, 156];
const SAND: Rgb = [222, 196, 138];
const WATER: Rgb = [92, 150, 236];
const WOOD: Rgb = [128, 94, 70];
const LEAF: Rgb = [70, 146, 106];
const LEAF_2: Rgb = [88, 166, 118];
const WALL: Rgb = [238, 230, 214];
const ROOF: Rgb = [222, 108, 98];
const COIN: Rgb = [244, 196, 84];

const PATH = [[5, 9], [5, 8], [5, 7], [5, 6], [5, 5], [6, 5], [7, 5], [7, 4]] as const;
const POND = new Set(["2,7", "3,7", "2,8", "3,8", "1,7"]);
const TREES = [[1, 5, 1], [2, 5, 0.8], [8, 7, 1.05], [9, 6, 0.85], [7, 8, 0.8], [5, 1, 0.9], [9, 3, 0.75]] as const;

const inside = (x: number, y: number) => Math.hypot(x - 5, y - 5) + Math.sin(x * 2.1 + y * 1.3) * 0.35 < 5.15;
const hill = (x: number, y: number) => (inside(x, y) ? Math.max(0, Math.round(3.4 - Math.hypot(x - 2.4, y - 2.4) * 1.25)) : 0);

/** Every block, in the order it is put in: the ground from the middle out, then the hill, trees, house and flag. */
function blocks(): Box[] {
  const made: Box[] = [];
  const add = (x: number, y: number, z: number, color: Rgb, size = 1, h = 1, ground = false, over = 0) =>
    made.push({ x: x + (1 - size) / 2, y: y + (1 - size) / 2, z, w: size, h, color, ground, over, from: Math.hypot(x + 0.5 - MIDDLE, y + 0.5 - MIDDLE) / 6 });
  const path = new Set(PATH.map(([x, y]) => `${x},${y}`));
  const ground: [number, number][] = [];
  for (let x = 0; x < GRID; x++) for (let y = 0; y < GRID; y++) if (inside(x, y)) ground.push([x, y]);
  ground.sort((a, b) => Math.hypot(a[0] - 5, a[1] - 5) - Math.hypot(b[0] - 5, b[1] - 5));
  for (const [x, y] of ground) {
    const key = `${x},${y}`;
    // The earth under it, only where the island's front edge shows it, shorter towards the rim.
    const reach = Math.hypot(x - 5, y - 5);
    if (!inside(x + 1, y) || !inside(x, y + 1)) add(x, y, -1.6 - (reach < 4.6 ? 0.6 : 0), EARTH, 1, 1.6 + (reach < 4.6 ? 0.6 : 0), true);
    const pond = POND.has(key);
    add(x, y, 0, pond ? WATER : path.has(key) ? SAND : (x + y) % 2 ? GRASS : GRASS_2, 1, pond ? 0.72 : 1, true);
  }
  for (let z = 1; z <= 3; z++) for (const [x, y] of ground) if (hill(x, y) >= z) add(x, y, z, hill(x, y) === z ? GRASS : STONE);
  for (const [x, y, size] of TREES) {
    const base = 1 + hill(x, y);
    add(x, y, base, WOOD, 0.26, 0.7);
    add(x, y, base + 0.7, LEAF, 0.92 * size, 0.8);
    add(x, y, base + 1.5, LEAF_2, 0.6 * size, 0.6);
  }
  for (const z of [1, 2]) for (const [x, y] of [[7, 2], [8, 2], [7, 3], [8, 3]] as const) add(x, y, z, WALL);
  add(7.5, 2.5, 3, ROOF, 2.2, 0.45, false, 1.4);
  add(7.5, 2.5, 3.45, ROOF, 1.3, 0.45, false, 2.3);
  // The flag's pole, on the hill.
  add(2, 2, 1 + hill(2, 2), STONE, 0.14, 1.9);
  return made;
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = ([r, g, b]: Rgb, alpha = 1) => `rgb(${r | 0} ${g | 0} ${b | 0} / ${alpha})`;
const shade = (color: Rgb, by: number): Rgb => [color[0] * by, color[1] * by, color[2] * by];
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const settle = (t: number) => 1 - (1 - t) ** 3;

function rgbOf(value: string, otherwise: Rgb): Rgb {
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim())?.[1];
  return hex ? [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Rgb : otherwise;
}

/** Runs the world on `canvas` until stopped; `still` (reduced motion) draws each state once, without movement. */
export function startWorld(canvas: HTMLCanvasElement, still: boolean): World {
  const context = canvas.getContext("2d")!;
  const all = blocks();
  const standing = all.filter((box) => !box.ground).sort((a, b) => depth(a) - depth(b) || a.z - b.z);
  const floor = all.filter((box) => box.ground).sort((a, b) => depth(a) - depth(b) || a.z - b.z);
  let accent: Rgb = [91, 140, 255];
  let clay: Rgb = [92, 93, 102];
  let dark = true;
  let width = 0;
  let height = 0;
  let unit = 20;
  let originX = 0;
  let originY = 0;
  // Where the work is, and since when; `time` runs only while the page shows.
  let reached = 0;
  let done = 0;
  let stageAt = 0;
  let time = 0;
  let put = 0;
  let nextPut = 1.3;
  let tint = 0;
  let life = 0;
  let nudged: { box: Box; at: number } | undefined;
  let nextNudge = 4;
  const worker = { x: MIDDLE, y: MIDDLE, z: 6 };
  // Sparks where a block was just set, in the world's units, each with its speed and age.
  const sparks: { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number }[] = [];
  let frame = 0;
  let last = 0;

  function depth(box: Box): number {
    return box.x + box.y + box.w + box.over;
  }
  const screen = (x: number, y: number, z: number): [number, number] => [originX + (x - y) * unit, originY + (x + y) * unit * 0.5 - z * unit * 0.98];

  const readTheme = () => {
    const style = getComputedStyle(canvas);
    accent = rgbOf(style.getPropertyValue("--color-accent"), accent);
    // The surfaces' lightness says which theme this is, whatever it is called.
    const text = /(\d+(?:\.\d+)?)/.exec(style.color)?.[1];
    dark = Number(text) > 127;
    clay = dark ? [98, 100, 110] : [206, 207, 214];
  };
  const measure = () => {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(2, devicePixelRatio || 1);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    unit = Math.min(width / (GRID * 2 + 1), height / (GRID + 7.5));
    originX = width / 2;
    originY = height / 2 - unit * (GRID * 0.5 - 2);
  };

  const target = () => {
    const before = reached ? BUILT[reached - 1]! : 0;
    // It slows as it nears the next stage's start, so it never finishes before the work does.
    const crept = 1 - Math.exp(-(time - stageAt) / PACE);
    return before + (BUILT[reached]! - before) * (reached === 3 ? 1 : Math.max(crept, done * 0.9));
  };

  const face = (points: [number, number][], fill: string, edge?: string) => {
    context.beginPath();
    points.forEach(([x, y], index) => (index ? context.lineTo(x, y) : context.moveTo(x, y)));
    context.closePath();
    context.fillStyle = fill;
    context.fill();
    // A hairline of its own colour closes the seams between neighbouring faces.
    context.strokeStyle = edge ?? fill;
    context.lineWidth = edge ? 1.2 : 0.6;
    context.stroke();
  };
  const cuboid = (x: number, y: number, z: number, w: number, h: number, color: Rgb, alpha = 1, edge = 0) => {
    const top = [screen(x, y, z + h), screen(x + w, y, z + h), screen(x + w, y + w, z + h), screen(x, y + w, z + h)] as const;
    const rim = edge > 0 ? css(mix(color, accent, edge), alpha) : undefined;
    face([top[3], top[2], screen(x + w, y + w, z), screen(x, y + w, z)], css(mix(shade(color, 0.8), accent, edge * 0.35), alpha), rim);
    face([top[2], top[1], screen(x + w, y, z), screen(x + w, y + w, z)], css(mix(shade(color, 0.62), accent, edge * 0.35), alpha), rim);
    face([...top], css(mix(color, [255, 255, 255], dark ? 0.05 : 0.1), alpha), rim);
  };
  /** A block not yet there, as the blueprint has it. */
  const planned = (box: Box, alpha: number) => {
    if (alpha <= 0.01) return;
    const { x, y, w } = box;
    const z = box.z + box.h;
    context.strokeStyle = css(accent, alpha);
    context.lineWidth = 1;
    context.beginPath();
    const top = [screen(x, y, z), screen(x + w, y, z), screen(x + w, y + w, z), screen(x, y + w, z)] as const;
    top.forEach(([px, py], index) => (index ? context.lineTo(px, py) : context.moveTo(px, py)));
    context.closePath();
    if (!box.ground)
      for (const [from, to] of [[top[1], screen(x + w, y, box.z)], [top[2], screen(x + w, y + w, box.z)], [top[3], screen(x, y + w, box.z)]] as const) {
        context.moveTo(...from);
        context.lineTo(...to);
      }
    context.stroke();
  };

  const block = (box: Box) => {
    // The blueprint is drawn outwards from the middle at the start.
    if (box.placed === undefined) return planned(box, (box.ground ? (box.z < 0 ? 0 : 0.34) : 0.2) * clamp((still ? 9 : time) * 1.1 - box.from * 1.2));
    const age = still ? 9 : time - box.placed;
    const fall = settle(clamp(age / 0.5));
    let z = box.z + (1 - fall) * 2.6;
    let glow = 0.85 * (1 - clamp((age - 0.25) / 0.9));
    if (nudged?.box === box) {
      const t = (time - nudged.at) / 1.1;
      if (t < 1) {
        z += Math.sin(t * Math.PI) * 0.4;
        glow = Math.sin(t * Math.PI) * 0.8;
      }
    }
    if (box.color === WATER && tint > 0.5 && !still) z += Math.sin(time * 1.6 + box.x * 1.4 + box.y) * 0.035;
    const coloured = clamp(tint * 2.1 - box.from);
    cuboid(box.x, box.y, z, box.w, box.h, mix((Math.floor(box.x) + Math.floor(box.y)) % 2 ? clay : shade(clay, 0.95), box.color, coloured), clamp(age / 0.18), glow);
  };

  /** Where the walker is along the path: there and back, resting a moment at each end. */
  const walker = () => {
    const length = PATH.length - 1;
    const lap = (time * 0.9) % (length * 2 + 4);
    const along = lap < length ? lap : lap < length + 2 ? length : lap < length * 2 + 2 ? length * 2 + 2 - lap : 0;
    const at = Math.min(length - 1, Math.floor(along));
    const t = along - at;
    const [fromX, fromY] = PATH[at]!;
    const [toX, toY] = PATH[at + 1]!;
    const moving = lap < length || (lap >= length + 2 && lap < length * 2 + 2);
    return { x: fromX + (toX - fromX) * t + 0.5, y: fromY + (toY - fromY) * t + 0.5, hop: moving && !still ? Math.abs(Math.sin(along * Math.PI * 2)) * 0.16 : 0, along, lap };
  };

  const draw = () => {
    context.clearRect(0, 0, width, height);
    const bob = still ? 0 : Math.sin(time * 0.9) * unit * 0.12;
    context.save();
    context.translate(0, bob);
    // The island's shadow on nothing.
    const [cx, cy] = screen(MIDDLE, MIDDLE, -6.2);
    const shadow = context.createRadialGradient(0, 0, 0, 0, 0, unit * 7);
    shadow.addColorStop(0, `rgb(0 0 0 / ${dark ? 0.42 : 0.1})`);
    shadow.addColorStop(1, "rgb(0 0 0 / 0)");
    context.save();
    context.translate(cx, cy - bob * 1.6);
    context.scale(1, 0.28);
    context.fillStyle = shadow;
    context.fillRect(-unit * 7, -unit * 7, unit * 14, unit * 14);
    context.restore();

    for (const box of floor) block(box);
    const walk = walker();
    const alive = settle(clamp(life));
    let walked = alive <= 0;
    const person = () => {
      walked = true;
      const z = 1 + walk.hop + (1 - alive) * 3;
      cuboid(walk.x - 0.17, walk.y - 0.17, z, 0.34, 0.38, accent, alive);
      cuboid(walk.x - 0.2, walk.y - 0.2, z + 0.38, 0.4, 0.36, [240, 206, 178], alive);
      cuboid(walk.x - 0.22, walk.y - 0.22, z + 0.72, 0.44, 0.12, [66, 70, 96], alive);
    };
    for (const box of standing) {
      if (!walked && depth(box) > walk.x + walk.y) person();
      block(box);
    }
    if (!walked) person();

    if (alive > 0) {
      // Coins over the path, taken as the walker passes and back on the next lap.
      PATH.forEach(([x, y], index) => {
        if (index % 2 === 0 || walk.lap > index - 0.2) return;
        const [px, py] = screen(x + 0.5, y + 0.5, 1.5 + (still ? 0 : Math.sin(time * 2.4 + index) * 0.07));
        context.fillStyle = css(COIN, alive);
        context.beginPath();
        context.ellipse(px, py, unit * 0.2 * (still ? 1 : Math.abs(Math.cos(time * 2.2 + index)) * 0.85 + 0.15), unit * 0.2, 0, 0, Math.PI * 2);
        context.fill();
      });
      // Smoke from the house.
      if (!still)
        for (let puff = 0; puff < 3; puff++) {
          const t = (time * 0.28 + puff / 3) % 1;
          const [px, py] = screen(8.1, 3.1, 4.2 + t * 2.2);
          context.fillStyle = css(dark ? [210, 212, 222] : [160, 163, 174], 0.3 * Math.sin(t * Math.PI) * alive);
          context.beginPath();
          context.arc(px + Math.sin(t * 5 + puff) * unit * 0.14, py, unit * (0.12 + t * 0.2), 0, Math.PI * 2);
          context.fill();
        }
    }
    // The flag goes up with its pole, the last block of all.
    const pole = all.at(-1)!;
    if (pole.placed !== undefined) {
      const up = still ? 1 : settle(clamp((time - pole.placed - 0.4) / 0.8));
      const z = pole.z + 0.5 + up * 1.3;
      context.fillStyle = css(accent, up);
      context.beginPath();
      for (let step = 0; step <= 8; step++) {
        const [px, py] = screen(2.5, 2.5, z);
        context.lineTo(px + (step / 8) * unit * 1.15, py + (still ? 0 : Math.sin(time * 4 - step * 0.7) * unit * 0.06 * (step / 8)));
      }
      for (let step = 8; step >= 0; step--) {
        const [px, py] = screen(2.5, 2.5, z - 0.6);
        context.lineTo(px + (step / 8) * unit * 1.15, py + (still ? 0 : Math.sin(time * 4 - step * 0.7) * unit * 0.06 * (step / 8)));
      }
      context.fill();
    }
    for (const spark of sparks) {
      const [sx, sy] = screen(spark.x, spark.y, spark.z);
      const size = Math.max(1.5, unit * 0.09);
      context.fillStyle = css(spark.age < 0.15 ? [255, 255, 255] : mix(accent, [255, 214, 120], 0.5), 1 - spark.age / SPARK_LIFE);
      context.fillRect(sx - size / 2, sy - size / 2, size, size);
    }
    // The builder: a small robot on a propeller that carries the next block to its place, its line down to it.
    if (!still && alive < 1 && time > 0.9) {
      const seen = clamp((time - 0.9) * 2) * (1 - alive);
      const [wx, wy] = screen(worker.x, worker.y, worker.z);
      const next = all[Math.min(put, all.length - 1)]!;
      const [tx, ty] = screen(next.x + next.w / 2, next.y + next.w / 2, next.z + next.h);
      context.strokeStyle = css(accent, 0.45 * seen);
      context.lineWidth = 1;
      context.setLineDash([3, 4]);
      context.lineDashOffset = -time * 14;
      context.beginPath();
      context.moveTo(wx, wy + unit * 1.1);
      context.lineTo(tx, ty);
      context.stroke();
      context.setLineDash([]);
      const halo = context.createRadialGradient(wx, wy, 0, wx, wy, unit * 1.6);
      halo.addColorStop(0, css(accent, 0.26 * seen));
      halo.addColorStop(1, css(accent, 0));
      context.fillStyle = halo;
      context.fillRect(wx - unit * 1.6, wy - unit * 1.6, unit * 3.2, unit * 3.2);
      // What it carries hangs below it, the colour the block will have; it lets go as the block lands.
      const carrying = time - (all[put - 1]?.placed ?? -1) > 0.25 && put < all.length;
      if (carrying) cuboid(worker.x - 0.25, worker.y - 0.25, worker.z - 1.7, 0.5, 0.5, mix(clay, next.color, tint), seen);
      robot(wx, wy, seen);
    }
    context.restore();
  };

  /** The builder, in pixels of a twelfth of a block, on frames swapped ten times a second like a GIF's. */
  const robot = (x: number, y: number, seen: number) => {
    const beat = Math.floor(time * 10);
    const rows = [beat % 2 ? ROBOT_TOP[0] : ROBOT_TOP[1], ...ROBOT, ...(beat % 4 < 2 ? ROBOT_ARMS[0] : ROBOT_ARMS[1])];
    // It blinks every few seconds, and looks where it goes.
    const blink = time % 3.2 < 0.14;
    const look = Math.round(clamp((all[Math.min(put, all.length - 1)]!.x - worker.x) * 0.5 + 0.5) * 2) - 1;
    const pixel = Math.max(2, unit * 0.17);
    const left = Math.round(x - (pixel * rows[0]!.length) / 2);
    const top = Math.round(y - pixel * rows.length * 0.55);
    const colours: Record<string, string> = {
      P: css(dark ? [150, 156, 172] : [120, 126, 142], seen),
      D: css(dark ? [44, 47, 60] : [52, 56, 70], seen),
      B: css(dark ? [226, 229, 238] : [246, 247, 251], seen),
      S: css(dark ? [176, 181, 196] : [204, 208, 218], seen),
      V: css([18, 20, 30], seen),
      E: css(mix(accent, [255, 255, 255], 0.35), seen),
      L: css(beat % 12 < 6 ? [255, 214, 120] : mix(accent, [255, 255, 255], 0.4), seen),
    };
    rows.forEach((row, rowIndex) => {
      for (let column = 0; column < row.length; column++) {
        let key = row[column]!;
        if (key === "E" && blink) key = "V";
        if (key === "." || !colours[key]) continue;
        const shift = key === "E" ? look : 0;
        context.fillStyle = colours[key]!;
        context.fillRect(left + (column + shift) * pixel, top + rowIndex * pixel, Math.ceil(pixel), Math.ceil(pixel));
      }
    });
  };

  const advance = (seconds: number) => {
    time += seconds;
    for (const spark of sparks) {
      spark.age += seconds;
      spark.x += spark.vx * seconds;
      spark.y += spark.vy * seconds;
      spark.z += spark.vz * seconds;
      spark.vz -= 9 * seconds;
    }
    while (sparks.length && sparks[0]!.age > SPARK_LIFE) sparks.shift();
    const wanted = Math.round(target() * all.length);
    while (put < wanted && time >= nextPut) {
      const box = all[put++]!;
      box.placed = nextPut;
      // Level with the work, each block lands with a few sparks; catching up, there would be too many to see.
      if (wanted - put < 3 && !still)
        for (let index = 0; index < 6; index++) {
          const angle = Math.random() * Math.PI * 2;
          sparks.push({ x: box.x + box.w / 2, y: box.y + box.w / 2, z: box.z + box.h, vx: Math.cos(angle) * 1.6, vy: Math.sin(angle) * 1.6, vz: 2 + Math.random() * 2, age: 0 });
        }
      // Far behind (a page just opened on work well under way) it catches up fast; level with the work it is unhurried.
      nextPut += 1 / Math.min(60, 3 + (wanted - put) * 1.2);
    }
    if (put >= wanted) nextPut = Math.max(nextPut, time);
    const reach = reached ? TINTED[reached - 1]! : 0;
    const aim = reached === 3 ? 1 : reach + (TINTED[reached]! - reach) * Math.max(1 - Math.exp(-(time - stageAt) / (PACE / 2)), done);
    tint += (aim - tint) * Math.min(1, seconds * 0.7);
    if (reached === 3 && put >= all.length) life = Math.min(1, life + seconds);
    // Level with the work, a block is taken up and set again now and then: it is never at a standstill.
    if (time > nextNudge && put > 12) {
      // One with nothing standing on it.
      const open = all.slice(0, put).filter((box) => box.w === 1 && box.z >= 0 && box.color !== WATER && !all.some((other) => other.placed !== undefined && other.z > box.z && Math.abs(other.x + other.w / 2 - box.x - 0.5) < 1 && Math.abs(other.y + other.w / 2 - box.y - 0.5) < 1));
      const box = open[Math.floor(Math.random() * open.length)];
      if (box) nudged = { box, at: time };
      nextNudge = time + 1.6 + Math.random() * 1.8;
    }
    const next = nudged && time - nudged.at < 1.1 ? nudged.box : all[Math.min(put, all.length - 1)]!;
    const ease = Math.min(1, seconds * 3.4);
    worker.x += (next.x + next.w / 2 - worker.x) * ease;
    worker.y += (next.y + next.w / 2 - worker.y) * ease;
    worker.z += (next.z + next.h + 2.8 + Math.sin(time * 1.7) * 0.25 - worker.z) * ease;
  };

  const tick = (at: number) => {
    frame = requestAnimationFrame(tick);
    if (at - last < FRAME_MS - 1) return;
    // A page that was hidden goes on from where it was.
    advance(Math.min(0.1, (at - last) / 1000));
    last = at;
    draw();
  };
  const drawStill = () => {
    put = Math.round((reached ? BUILT[reached]! : 0.1) * all.length);
    all.forEach((box, index) => (box.placed = index < put ? 0 : undefined));
    tint = TINTED[reached]!;
    life = reached === 3 ? 1 : 0;
    draw();
  };

  readTheme();
  measure();
  const resized = new ResizeObserver(() => {
    measure();
    if (still) drawStill();
    else draw();
  });
  resized.observe(canvas);
  const themed = new MutationObserver(() => {
    readTheme();
    if (still) drawStill();
  });
  themed.observe(document.documentElement, { attributes: true });
  if (still) drawStill();
  else
    frame = requestAnimationFrame((at) => {
      last = at;
      tick(at);
    });
  return {
    stage(next, share) {
      if (next !== reached) stageAt = time;
      reached = next;
      done = share;
      if (still) drawStill();
    },
    stop() {
      cancelAnimationFrame(frame);
      resized.disconnect();
      themed.disconnect();
    },
  };
}
