// Whether things in a game go into or through what is solid (docs/decisions.md, "A playtest checks the physics"): the
// game lists its collision boxes in window.__TIBUM_BODIES__, and every frame of a playtest the page compares each
// moving one with each solid one. Going deep into a solid (a wall, the ground) or from one side of it to the other
// between two frames is reported, with the names the game gave, when it happened and how far.

/** What the page keeps between frames and hands back at the end. */
export interface BodiesSeen {
  frames: number;
  /** The most bodies one frame listed. */
  bodies: number;
  moving: number;
  problems: string[];
  /** Problems past the ones kept. */
  more: number;
  /** Why __TIBUM_BODIES__ couldn't be read, the first time. */
  error?: string;
}

/** What a playtest says about the bodies: a line saying how it went, and each problem. */
export interface PhysicsReport {
  text: string;
  problems: string[];
}

/** Of a moving body's size along an axis, how far into a solid counts as going into it, not touching it. */
export const DEPTH = 0.2;
/** Problems kept, each a body and a solid and a kind, with how often it happened. */
export const MAX_PROBLEMS = 10;
/** Bodies a frame looks at; more than this, the first ones. */
export const MAX_BODIES = 2000;

/**
 * Runs in the page from its start. Reads __TIBUM_BODIES__ (a function returning the list, or the list itself) every
 * animation frame: each body `{ name, box, moving? }`, box `[minX, minY, maxX, maxY]` or with z
 * `[minX, minY, minZ, maxX, maxY, maxZ]`, in the game's own units. Bodies without `moving` are solids.
 */
export const BODIES_PROBE = `(() => {
  if (window !== window.top) return;
  const DEPTH = ${DEPTH}, MAX_PROBLEMS = ${MAX_PROBLEMS}, MAX_BODIES = ${MAX_BODIES};
  const seen = (window.__omgBodies = { frames: 0, bodies: 0, moving: 0, problems: [], more: 0 });
  const kept = new Map();
  let before = new Map();
  const started = performance.now();
  const AXES = ["x", "y", "z"];
  const number = (value) => { const fixed = Math.abs(value) >= 10 ? value.toFixed(0) : value.toFixed(2); return String(+fixed); };
  const valid = (body) => body && typeof body.name === "string" && Array.isArray(body.box) && (body.box.length === 4 || body.box.length === 6) && body.box.every(Number.isFinite) && body.box.slice(0, body.box.length / 2).every((low, at) => low <= body.box[at + body.box.length / 2]);
  // A problem keeps the frame it was first seen and the most it got (deepest, fastest).
  const note = (key, most, text) => {
    const had = kept.get(key);
    if (had) {
      had.count++;
      if (most > had.most) Object.assign(had, { most, text: text(had.at) });
      return;
    }
    if (kept.size >= MAX_PROBLEMS) return seen.more++;
    const at = ((performance.now() - started) / 1000).toFixed(1);
    const entry = { text: text(at), count: 1, most, at };
    kept.set(key, entry);
    seen.problems.push(entry);
  };
  const check = (list) => {
    const bodies = list.filter(valid).slice(0, MAX_BODIES);
    if (list.length && !bodies.length && !seen.error) seen.error = "no body in it has a name and a box [minX, minY, maxX, maxY] (or with z: [minX, minY, minZ, maxX, maxY, maxZ])";
    const moving = bodies.filter((body) => body.moving);
    const solids = bodies.filter((body) => !body.moving);
    seen.frames++;
    seen.bodies = Math.max(seen.bodies, bodies.length);
    seen.moving = Math.max(seen.moving, moving.length);
    const now = new Map();
    for (const body of moving) {
      const n = body.box.length / 2;
      const low = body.box.slice(0, n), high = body.box.slice(n);
      now.set(body.name, { low, high });
      const last = before.get(body.name);
      for (const solid of solids) {
        if (solid.box.length !== body.box.length || solid.name === body.name) continue;
        const sLow = solid.box.slice(0, n), sHigh = solid.box.slice(n);
        const overlap = low.map((value, axis) => Math.min(high[axis], sHigh[axis]) - Math.max(value, sLow[axis]));
        if (overlap.every((value) => value > 0)) {
          // Pushed out along the axis it is least deep on: that is how far in it is.
          let axis = 0;
          for (let each = 1; each < n; each++) if (overlap[each] < overlap[axis]) axis = each;
          const size = high[axis] - low[axis];
          if (size > 0 && overlap[axis] > DEPTH * size) {
            const depth = overlap[axis];
            note("in " + body.name + "\\n" + solid.name, depth / size, (at) => body.name + " went " + number(depth) + " into " + solid.name + " along " + AXES[axis] + " (" + Math.round((100 * depth) / size) + "% of its size there), first at " + at + "s");
          }
          continue;
        }
        if (!last) continue;
        // From one side of the solid to the other between two frames, while lined up with it on the other axes.
        for (let axis = 0; axis < n; axis++) {
          const crossed = (last.high[axis] <= sLow[axis] && low[axis] >= sHigh[axis]) || (last.low[axis] >= sHigh[axis] && high[axis] <= sLow[axis]);
          if (!crossed) continue;
          const lined = low.every((_value, other) => other === axis || (Math.min(Math.max(high[other], last.high[other]), sHigh[other]) - Math.max(Math.min(low[other], last.low[other]), sLow[other]) > 0));
          const moved = Math.abs(low[axis] - last.low[axis]);
          // A jump across the level (a respawn, a teleport) isn't a frame's movement.
          const step = high[axis] - low[axis] + sHigh[axis] - sLow[axis];
          if (lined && moved <= 4 * step) {
            note("through " + body.name + "\\n" + solid.name, moved, (at) => body.name + " passed through " + solid.name + " along " + AXES[axis] + " between two frames (moved " + number(moved) + "; it is " + number(sHigh[axis] - sLow[axis]) + " thick), first at " + at + "s");
          }
          break;
        }
      }
    }
    before = now;
  };
  const tick = () => {
    const hook = window.__TIBUM_BODIES__;
    if (hook !== undefined) {
      try {
        const list = typeof hook === "function" ? hook() : hook;
        if (Array.isArray(list)) check(list);
        else if (!seen.error) seen.error = "it isn't a list, or a function that returns one";
      } catch (cause) {
        if (!seen.error) seen.error = String((cause && cause.message) || cause);
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();`;

/** What a playtest says about the bodies the page saw, or nothing when the game lists none. */
export function physicsReport(seen: (Omit<BodiesSeen, "problems"> & { problems: { text: string; count: number }[] }) | undefined): PhysicsReport | undefined {
  if (!seen) return undefined;
  if (seen.error) return { text: `__TIBUM_BODIES__ can't be checked: ${seen.error}.`, problems: [`__TIBUM_BODIES__ can't be checked: ${seen.error}.`] };
  if (!seen.frames) return undefined;
  if (!seen.moving) return { text: `${seen.bodies} bodies, none moving, so nothing could go into a solid: mark the player and what moves with moving: true.`, problems: [] };
  const problems = seen.problems.map((problem) => `${problem.text}${problem.count > 1 ? ` (${problem.count} frames)` : ""}`);
  if (seen.more) problems.push(`and ${seen.more} more`);
  const checked = `${seen.frames} frames of ${seen.bodies} bodies (${seen.moving} moving)`;
  return problems.length ? { text: `${checked}: ${problems.join("; ")}`, problems } : { text: `${checked}: nothing went into or through a solid.`, problems: [] };
}
