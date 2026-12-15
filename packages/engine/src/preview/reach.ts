// Whether a platformer's level can be beaten from its start (docs/decisions.md, "A level is proved beatable"): the game
// describes its tile map and its movement in window.__TIBUM_LEVEL__, and every run, jump and fall a player can make is
// tried from each place they can stand, until the goal is touched or nothing new is reached.

/** What a game puts in `window.__TIBUM_LEVEL__`. Cells are [column, row], rows counted from the top. */
export interface Level {
  /** Pixels a cell. */
  tile: number;
  /** The map, top row first, a character a cell. */
  rows: string[];
  /** Characters of the cells the player stands on and can't pass. */
  solid: string;
  /** Characters of the cells that kill (spikes, lava). */
  hazard?: string;
  /** The cell the player's feet start in, and the cell to touch. */
  start: [number, number];
  goal: [number, number];
  /** The player's body, in pixels: width and height. */
  player: [number, number];
  /** Run speed and jump speed in pixels a second, gravity in pixels a second squared. */
  run: number;
  jump: number;
  gravity: number;
}

export interface Reach {
  beatable: boolean;
  /** Where a player gets furthest toward the goal, when it can't be beaten. */
  furthest?: [number, number];
  text: string;
}

const STEP = 1 / 120;

/** Checks that what a game gave is a level, so a mistake in it reads as one. */
export function levelProblem(value: unknown): string | undefined {
  const level = value as Partial<Level> | null;
  if (typeof level !== "object" || level === null) return "it isn't an object";
  const numbers = (["tile", "run", "jump", "gravity"] as const).filter((key) => !(typeof level[key] === "number" && level[key]! > 0));
  if (numbers.length) return `${numbers.join(", ")} must be numbers above 0`;
  if (!Array.isArray(level.rows) || !level.rows.length || level.rows.some((row) => typeof row !== "string")) return "rows must be the map's rows as strings, top first";
  if (typeof level.solid !== "string" || !level.solid) return "solid must name the characters of solid cells";
  const pair = (key: "start" | "goal" | "player") => Array.isArray(level[key]) && level[key]!.length === 2 && level[key]!.every((n) => typeof n === "number" && Number.isFinite(n));
  const pairs = (["start", "goal", "player"] as const).filter((key) => !pair(key));
  if (pairs.length) return `${pairs.join(", ")} must be [x, y] pairs`;
  return undefined;
}

export function reach(level: Level): Reach {
  const { tile, rows, run, jump, gravity } = level;
  const [width, height] = level.player;
  const columns = Math.max(...rows.map((row) => row.length));
  const cell = (column: number, row: number) => (row < 0 ? " " : (rows[row]?.[column] ?? " "));
  // The world's sides are walls; above the top is open; below the bottom is a fall.
  const solid = (column: number, row: number) => column < 0 || column >= columns || (row >= 0 && row < rows.length && level.solid.includes(cell(column, row)));
  const hazard = (column: number, row: number) => Boolean(level.hazard) && level.hazard!.includes(cell(column, row));
  /** The cells a body whose feet are at (x, bottom) covers. */
  const covers = (x: number, bottom: number) => {
    const out: [number, number][] = [];
    for (let column = Math.floor((x - width / 2 + 0.01) / tile); column <= Math.floor((x + width / 2 - 0.01) / tile); column++)
      for (let row = Math.floor((bottom - height + 0.01) / tile); row <= Math.floor((bottom - 0.01) / tile); row++) out.push([column, row]);
    return out;
  };
  const blocked = (x: number, bottom: number) => covers(x, bottom).some(([column, row]) => solid(column, row));
  const deadly = (x: number, bottom: number) => covers(x, bottom).some(([column, row]) => hazard(column, row));
  const touches = (x: number, bottom: number) => covers(x, bottom).some(([column, row]) => column === level.goal[0] && row === level.goal[1]);
  const centre = (column: number) => column * tile + tile / 2;
  const standable = (column: number, row: number) => solid(column, row + 1) && !blocked(centre(column), (row + 1) * tile) && !deadly(centre(column), (row + 1) * tile);

  /** A flight from feet at (x, bottom): where it lands (the column under its middle, or the nearest one holding it up), or "goal". */
  const fly = (x: number, bottom: number, vx: number, vy: number): [number, number] | "goal" | undefined => {
    for (let time = 0; time < 6; time += STEP) {
      const nextX = x + vx * STEP;
      if (blocked(nextX, bottom)) vx = 0;
      else x = nextX;
      vy += gravity * STEP;
      const nextBottom = bottom + vy * STEP;
      if (blocked(x, nextBottom)) {
        if (vy > 0) {
          const row = Math.floor((nextBottom - 0.01) / tile) - 1;
          const under = [Math.floor(x / tile), Math.floor((x - width / 2 + 0.01) / tile), Math.floor((x + width / 2 - 0.01) / tile)].find((column) => solid(column, row + 1));
          if (under === undefined || !standable(under, row)) return undefined;
          return [under, row];
        }
        vy = 0;
      } else bottom = nextBottom;
      if (deadly(x, bottom)) return undefined;
      if (touches(x, bottom)) return "goal";
      if (bottom - height > rows.length * tile) return undefined;
    }
    return undefined;
  };

  const key = ([column, row]: [number, number]) => `${column},${row}`;
  let first: [number, number] | "goal" | undefined = [level.start[0], level.start[1]];
  if (!standable(...first)) first = fly(centre(level.start[0]), (level.start[1] + 1) * tile, 0, 0);
  if (first === "goal") return { beatable: true, text: "beatable: the player starts at the goal." };
  if (!first) return { beatable: false, text: `the start [${level.start.join(", ")}] has no ground under it to land on.` };
  const seen = new Set([key(first)]);
  const queue: [number, number][] = [first];
  const distance = ([column, row]: [number, number]) => Math.abs(column - level.goal[0]) * 1000 + Math.abs(row - level.goal[1]);
  let furthest = first;
  const speeds = [1, 0.6, 0.3];
  const jumps = [1, 0.75, 0.5];
  while (queue.length) {
    const [column, row] = queue.shift()!;
    if (distance([column, row]) < distance(furthest)) furthest = [column, row];
    const x = centre(column);
    const bottom = (row + 1) * tile;
    if (touches(x, bottom)) return { beatable: true, text: describe(true) };
    const landings: ([number, number] | "goal" | undefined)[] = [];
    for (const side of [-1, 1]) {
      // A walk to the next cell, or off a ledge.
      const next = column + side;
      if (standable(next, row)) landings.push(touches(centre(next), bottom) ? "goal" : [next, row]);
      else if (!blocked(centre(next), bottom)) for (const speed of speeds) landings.push(fly(x + (side * tile) / 2, bottom, side * run * speed, 0));
      for (const speed of [...speeds, 0]) for (const share of jumps) landings.push(fly(x, bottom, side * run * speed, -jump * share));
    }
    for (const landing of landings) {
      if (landing === "goal") return { beatable: true, text: describe(true) };
      if (landing && !seen.has(key(landing))) {
        seen.add(key(landing));
        queue.push(landing);
      }
    }
  }
  return { beatable: false, furthest, text: describe(false, furthest) };

  function describe(beatable: boolean, at?: [number, number]): string {
    const rise = (jump * jump) / (2 * gravity);
    const carry = (run * 2 * jump) / gravity;
    const blocks = (pixels: number) => `${+(pixels / tile).toFixed(1)} blocks`;
    const moves = `a jump rises ${Math.round(rise)} px (${blocks(rise)}) and carries about ${Math.round(carry)} px (${blocks(carry)})`;
    if (beatable) return `beatable: runs, jumps and falls take a player from the start to the goal; ${moves}. Enemies and moving platforms aren't counted.`;
    const [column, row] = at!;
    const side = Math.sign(level.goal[0] - column) || 1;
    // What's just past where it got stuck: a wall (how high above the feet) or a pit (how wide).
    let wall = 0;
    while (solid(column + side, row - wall) && wall < rows.length) wall++;
    let pit = 0;
    if (!wall) while (pit < columns && !Array.from({ length: rows.length - row }, (_, below) => solid(column + side * (pit + 1), row + 1 + below)).some(Boolean)) pit++;
    const ahead = wall ? `a wall ${wall} block${wall === 1 ? "" : "s"} high` : pit ? `a pit ${pit} block${pit === 1 ? "" : "s"} wide` : "a ceiling, hazard or gap too tight";
    return `not beatable: the furthest a player gets is column ${column}, row ${row}, before ${ahead} at column ${column + side}; ${moves}. Lower it or give the jump more, then check again.`;
  }
}
