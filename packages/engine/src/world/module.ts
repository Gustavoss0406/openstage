// A game's world (docs/decisions.md, "A world is a recipe and a seed"): `omg world make` turns a biome and a few knobs
// into world.glb and world.json beside scene.json, puts the world in the scene as the object "World", and installs
// tibum-world.js, which tells the game the ground's height, what is solid, where to start and the landmarks. An agent
// changes a knob and keeps everything else, and scatters any model over the world where it can stand.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Type } from "typebox";
import { readGlb, sceneBounds, writeGlb } from "../character/glb.ts";
import { defineEntry } from "../core/entry.ts";
import { EngineError } from "../core/errors.ts";
import type { EngineModule } from "../core/module.ts";
import { keyedLock, parseStored, refuseUnreadable, writeAtomicAsync, writeStoredAsync } from "../core/stored.ts";
import { projectRoot } from "../project/paths.ts";
import { TEMPLATES } from "../project/templates.ts";
import { bringModel, changeScene, installRuntime, RUNTIME_SOURCE, scenePlaces } from "../scene/module.ts";
import { BIOMES, changeWorld, groundOf, KNOBS, makeWorld, random, type WorldData, type WorldRecipe } from "./generate.ts";

const WORLD_RUNTIME = path.join(TEMPLATES, "three", "tibum-world.js");
const MODEL = "world.glb";
const DATA = "world.json";
const OBJECT = "World";

/** What omg world place put in the world, by object name: where, and how much room it takes. */
type Placed = Record<string, { model: string; x: number; z: number; radius: number }>;
type Stored = WorldData & { placed?: Placed };

const worldOf = (value: Record<string, unknown>) => (value.version === 1 && value.recipe && value.height && Array.isArray(value.solid) ? (value as unknown as Stored) : undefined);

async function readWorld(root: string) {
  const { folder } = await scenePlaces(root);
  const file = path.join(folder, DATA);
  const text = await readFile(file, "utf8").catch(() => undefined);
  if (text === undefined) throw new EngineError("not_found", "This game has no world yet: omg world make makes one.");
  const stored = parseStored<Stored | null>(text, null, worldOf);
  refuseUnreadable(stored, DATA);
  return { folder, file, world: stored.value! };
}

const round = (value: number) => Math.round(value * 100) / 100;
const where = ([x, y, z]: number[]) => `(${round(x!)}, ${round(y!)}, ${round(z!)})`;

function card(world: Stored) {
  const { recipe } = world;
  const props = Object.entries(world.props).map(([kind, count]) => `${count} ${kind}`);
  const placed = Object.values(world.placed ?? {}).reduce<Record<string, number>>((counts, each) => ({ ...counts, [each.model]: (counts[each.model] ?? 0) + 1 }), {});
  return [
    `World: ${recipe.biome}, seed ${recipe.seed}, ${recipe.size} × ${recipe.size} m, density ${recipe.density}, hills ${recipe.hills} (${MODEL}, ${DATA}).`,
    `Start: ${where(world.spawn.position)}, facing ${world.spawn.facing}°.`,
    `Landmarks: ${world.landmarks.map((site) => `${site.name}, ${/^[aeiou]/.test(site.kind) ? "an" : "a"} ${site.kind} at ${where(site.position)}`).join("; ") || "none"}.`,
    `${world.path.length ? "A path runs from the start through the landmarks" : "No path"}; ${world.water === null ? "no water" : `water at y ${world.water}`}.`,
    `Props: ${props.join(", ") || "none"}.`,
    ...(Object.keys(placed).length ? [`Placed: ${Object.entries(placed).map(([model, count]) => `${count} × ${model}`).join(", ")}.`] : []),
  ].join("\n");
}

const NEXT = `Change it: omg world edit --set seed=2 (omg world biomes lists the knobs); put things in it: omg world place <model.glb> --count 10 --near path. In the game, window.__tibumWorld (tibum-world.js) gives ready(), heightAt(x, z), blocked(x, z, radius), spawn(), landmark(name) and dress(scene, THREE).`;

export function worldModule(): EngineModule {
  return ({ catalog }) => {
    const lock = keyedLock();

    /** Makes the world from `recipe`, writes it, puts it in the scene; objects placed before stand on the new ground. */
    const write = async (root: string, recipe: WorldRecipe, placed: Placed) => {
      await installRuntime(root, RUNTIME_SOURCE);
      await installRuntime(root, WORLD_RUNTIME);
      const { glb, data } = makeWorld(recipe);
      const { folder } = await scenePlaces(root);
      const ground = groundOf(data);
      const kept: Placed = {};
      for (const [name, each] of Object.entries(placed)) {
        kept[name] = each;
        if (each.radius) data.solid.push({ x: each.x, z: each.z, radius: each.radius });
      }
      const world: Stored = { ...data, ...(Object.keys(kept).length ? { placed: kept } : {}) };
      await writeAtomicAsync(path.join(folder, MODEL), writeGlb(glb));
      await writeStoredAsync(path.join(folder, DATA), world);
      await changeScene(root, ({ nodes, objects }) => {
        objects[OBJECT] = { model: MODEL };
        for (const [name, each] of Object.entries(kept)) {
          if (!objects[name]) continue;
          nodes[name] = { ...nodes[name], position: [each.x, round(ground.heightAt(each.x, each.z)), each.z] };
        }
        return "";
      });
      return world;
    };

    catalog.register(
      defineEntry({
        name: "world_biomes",
        command: ["world", "biomes"],
        summary: "List the kinds of world and the knobs that change one",
        description: "Lists the biomes omg world make makes, what each looks like, and every knob of a world with its values and default.",
        risk: "read",
        scope: "global",
        input: Type.Object({}),
        async run() {
          const knobs = Object.entries(KNOBS).map(([name, knob]) => `  ${name}: ${"options" in knob ? knob.options.join(" | ") : `${knob.range[0]}–${knob.range[1]}`} (default ${knob.default}). ${knob.about}.`);
          const text = ["Biomes:", ...Object.entries(BIOMES).map(([name, about]) => `  ${name}: ${about}.`), "Knobs (--set knob=value):", ...knobs].join("\n");
          return { text, data: { biomes: BIOMES, knobs: KNOBS } };
        },
      }),
      defineEntry({
        name: "world_make",
        command: ["world", "make"],
        summary: "Make a game's world: a biome's land, path, landmarks and props, from a seed",
        description: [
          `Makes the world a biome (${Object.keys(BIOMES).join(", ")}) and its knobs describe: the ground, a path from the start through named landmarks, water, and the biome's trees, rocks, buildings or crystals. The same recipe makes the same world.`,
          `Writes ${MODEL} and ${DATA} beside scene.json, puts the world in the scene as the object ${OBJECT}, and installs tibum-world.js: the game asks it the ground's height, what is solid, the start and the landmarks, and gives its scene the world's sky.`,
          "Starts from the defaults, not the world there is: omg world edit changes that one.",
        ].join(" "),
        risk: "write",
        scope: "project",
        positional: ["biome"],
        input: Type.Object({
          biome: Type.Optional(Type.Union(Object.keys(BIOMES).map((biome) => Type.Literal(biome)), { description: Object.keys(BIOMES).join(", ") })),
          set: Type.Optional(Type.Array(Type.String({ minLength: 3, maxLength: 60 }), { maxItems: 20, description: "knob=value, like density=2 or seed=7" })),
        }),
        async run(input, context) {
          const root = await projectRoot(context.cwd ?? process.cwd());
          const recipe = changeWorld(input.biome ? { biome: input.biome as WorldRecipe["biome"] } : {}, input.set ?? []);
          return lock(root, async () => {
            const world = await write(root, recipe, {});
            const { folder } = await scenePlaces(root);
            return { text: `${card(world)}\n${NEXT}`, data: { recipe, spawn: world.spawn, landmarks: world.landmarks, water: world.water, props: world.props }, files: [path.join(folder, MODEL), path.join(folder, DATA)] };
          });
        },
      }),
      defineEntry({
        name: "world_edit",
        command: ["world", "edit"],
        summary: "Change a knob of the game's world and keep the rest",
        description: "Makes the world again with knobs changed (--set biome=cave, seed=3, density=2, hills=0, size=120, landmarks=6, path=off, water=on); what omg world place put in it stays where it was, on the new ground.",
        risk: "write",
        scope: "project",
        input: Type.Object({ set: Type.Array(Type.String({ minLength: 3, maxLength: 60 }), { minItems: 1, maxItems: 20, description: "knob=value" }) }),
        async run(input, context) {
          const root = await projectRoot(context.cwd ?? process.cwd());
          return lock(root, async () => {
            const { world: before, folder } = await readWorld(root);
            const recipe = changeWorld(before.recipe, input.set);
            const changed = (Object.keys(recipe) as (keyof WorldRecipe)[]).filter((knob) => recipe[knob] !== before.recipe[knob]).map((knob) => `${knob} ${before.recipe[knob]} → ${recipe[knob]}`);
            const world = await write(root, recipe, before.placed ?? {});
            return { text: `Changed ${changed.join(", ") || "nothing"}.\n${card(world)}`, data: { recipe, changed, spawn: world.spawn, landmarks: world.landmarks }, files: [path.join(folder, MODEL), path.join(folder, DATA)] };
          });
        },
      }),
      defineEntry({
        name: "world_place",
        command: ["world", "place"],
        summary: "Scatter copies of a model over the game's world, where they can stand",
        description: [
          "Puts --count copies of a .glb in the scene, each on the ground, clear of trees, buildings, water and each other: --near spawn, path (along it), edge, anywhere, or a landmark's name, within --spread metres.",
          "The same names and model land in the same places. Each copy is an object named <name> 1, <name> 2…, which the game finds with scene.getObjectByName once __tibumScene.objectsReady() resolves; they become solid unless --passable (coins, flowers).",
        ].join(" "),
        risk: "write",
        scope: "project",
        positional: ["model"],
        input: Type.Object({
          model: Type.String({ minLength: 1, maxLength: 1000, description: "The .glb" }),
          count: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, description: "How many (1)" })),
          near: Type.Optional(Type.String({ minLength: 1, maxLength: 80, description: "spawn, path, edge, anywhere, or a landmark's name (anywhere)" })),
          spread: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 1000, description: "How far from it, in metres" })),
          name: Type.Optional(Type.String({ minLength: 1, maxLength: 60, pattern: "^[^%/\\[\\]]+$", description: "The copies' name; the file's when left out" })),
          scale: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 100, description: "Their size, times the model's" })),
          passable: Type.Optional(Type.Boolean({ description: "Walked through: not solid" })),
        }),
        async run(input, context) {
          const root = await projectRoot(context.cwd ?? process.cwd());
          const count = input.count ?? 1;
          const scale = input.scale ?? 1;
          return lock(root, async () => {
            const { world, file, folder } = await readWorld(root);
            const ground = groundOf(world);
            const near = (input.near ?? "anywhere").trim();
            const site = world.landmarks.find((each) => each.name.toLowerCase() === near.toLowerCase());
            if (!site && !["spawn", "path", "edge", "anywhere"].includes(near)) throw new EngineError("invalid_input", `--near is spawn, path, edge, anywhere or a landmark: ${world.landmarks.map((each) => each.name).join(", ") || "this world has none"}; not ${input.near}.`);
            const bytes = await readFile(path.resolve(context.cwd ?? root, input.model)).catch(() => undefined);
            if (!bytes) throw new EngineError("not_found", `There is no ${input.model}.`);
            const bounds = sceneBounds(readGlb(bytes, input.model));
            const radius = round((Math.max(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) / 2) * scale);
            const half = world.size / 2;
            const spread = input.spread ?? (near === "anywhere" ? half : near === "path" || near === "edge" ? 2.5 : 6);
            const base = (input.name ?? path.basename(input.model).replace(/\.(glb|gltf)$/i, "")).trim() || "model";
            let seed = world.recipe.seed;
            for (const character of `${base}|${near}`) seed = Math.imul(seed ^ character.charCodeAt(0), 2654435761) >>> 0;
            const r = random(seed);
            const spots: { x: number; z: number; yaw: number }[] = [];
            const taken = (x: number, z: number) => spots.some((spot) => Math.hypot(spot.x - x, spot.z - z) < radius * 2 + 0.3);
            for (let attempt = 0; attempt < count * 60 && spots.length < count; attempt++) {
              let [x, z] = [0, 0];
              if (near === "path" && world.path.length) {
                const [px, pz] = world.path[Math.floor(r.next() * world.path.length)]!;
                [x, z] = [px + r.range(-spread, spread), pz + r.range(-spread, spread)];
              } else if (near === "edge") {
                const along = r.range(-half, half);
                const inward = half - r.range(radius + 0.5, radius + 0.5 + spread);
                const side = Math.floor(r.next() * 4);
                [x, z] = side < 2 ? [along, side ? -inward : inward] : [side === 2 ? inward : -inward, along];
              } else {
                const [cx, cz] = site ? [site.position[0], site.position[2]] : [0, 0];
                const angle = r.range(0, Math.PI * 2);
                const reach = Math.sqrt(r.next()) * spread;
                [x, z] = [cx + Math.cos(angle) * reach, cz + Math.sin(angle) * reach];
              }
              if (ground.blocked(x, z, Math.max(radius, 0.2)) || taken(x, z)) continue;
              if (world.water !== null && ground.heightAt(x, z) < world.water + 0.05) continue;
              spots.push({ x: round(x), z: round(z), yaw: Math.round(r.range(0, 360)) });
            }
            if (!spots.length) throw new EngineError("invalid_input", `There is no room for ${base} ${near === "anywhere" ? "in this world" : `near ${near}`}: try a bigger --spread, a smaller --scale, or omg world edit --set density=0.5.`);
            const names: string[] = [];
            await changeScene(root, async ({ nodes, objects }, { folder: sceneFolder }) => {
              const { model } = await bringModel(context.cwd ?? root, sceneFolder, input.model);
              let number = 1;
              for (const spot of spots) {
                while (objects[`${base} ${number}`]) number++;
                const name = `${base} ${number}`;
                objects[name] = { model };
                nodes[name] = { position: [spot.x, round(ground.heightAt(spot.x, spot.z)), spot.z], rotation: [0, spot.yaw, 0], ...(scale === 1 ? {} : { scale: [scale, scale, scale] }) };
                names.push(name);
              }
              return "";
            });
            world.placed = { ...world.placed };
            for (const [index, name] of names.entries()) {
              const spot = spots[index]!;
              if (!input.passable) world.solid.push({ x: spot.x, z: spot.z, radius });
              world.placed[name] = { model: path.basename(input.model), x: spot.x, z: spot.z, radius: input.passable ? 0 : radius };
            }
            await writeStoredAsync(file, world);
            const short = spots.length < count ? ` (room for ${spots.length} of ${count})` : "";
            return {
              text: `Placed ${names.length} × ${path.basename(input.model)}${short} ${near === "anywhere" ? "over the world" : `near ${site?.name ?? near}`}: ${names[0]}${names.length > 1 ? ` to ${names.at(-1)}` : ""}.\nLook: omg world check; move one: omg scene set "${names[0]}" --position x,y,z.`,
              data: { placed: names.map((name, index) => ({ name, position: [spots[index]!.x, round(ground.heightAt(spots[index]!.x, spots[index]!.z)), spots[index]!.z] })) },
              files: [file, path.join(folder, "scene.json")],
            };
          });
        },
      }),
      defineEntry({
        name: "world_check",
        command: ["world", "check"],
        summary: "Say what the game's world is: biome, start, landmarks, props, and the ground at any point",
        description: "Reads world.json: its recipe, where the player starts, each landmark and where it is, the path and water, what stands on it and what omg world place put there. --at x,z gives the ground's height there and whether it is blocked.",
        risk: "read",
        scope: "project",
        input: Type.Object({ at: Type.Optional(Type.Array(Type.String({ minLength: 3, maxLength: 40 }), { maxItems: 20, description: "x,z points to ask about" })) }),
        async run(input, context) {
          const root = await projectRoot(context.cwd ?? process.cwd());
          const { world } = await readWorld(root);
          const ground = groundOf(world);
          const points = (input.at ?? []).map((given) => {
            const [x, z, extra] = given.split(",").map((part) => Number(part.trim()));
            if (!Number.isFinite(x) || !Number.isFinite(z) || extra !== undefined) throw new EngineError("invalid_input", `Give --at as x,z; not ${given}.`);
            return { x: x!, z: z!, height: round(ground.heightAt(x!, z!)), blocked: ground.blocked(x!, z!) };
          });
          const text = [card(world), ...points.map((point) => `At (${point.x}, ${point.z}): ground at y ${point.height}, ${point.blocked ? "blocked" : "clear"}.`)].join("\n");
          const { height: _, solid: __, ...rest } = world;
          return { text, data: { ...rest, solid: world.solid.length, ...(points.length ? { points } : {}) } };
        },
      }),
    );
    return { stop: async () => {} };
  };
}
