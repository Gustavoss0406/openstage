---
name: open-world
description: Large open worlds that run in a browser: chunks loaded and unloaded around the player, level of detail and instancing for vegetation, a world map with points of interest, fast travel, streaming saves of changed things, and filling the world with reasons to explore. For open-world adventures, survival maps and sandbox worlds.
metadata:
  openstage-category: levels
  openstage-related: procedural-generation, quests-and-dialogue, survival-needs, character-controller-3d
  openstage-engines: three
---

# Open worlds in the browser

## Use when
- The world is bigger than what can be loaded at once: open-world adventures, large survival maps, sandboxes.

## Build it
- Chunks: a grid of 50 to 100 m chunks; load those within 2 to 3 chunks of the player, unload beyond 4 (with hysteresis so crossing a border doesn't thrash); generate or load each chunk's content from its coordinates (procedural-generation with the chunk's seed) or from data.
- Instancing: trees, grass, rocks as `THREE.InstancedMesh` per model per chunk (one draw call for hundreds); grass only near the player.
- Level of detail: far chunks with simpler models or impostors (a billboard of the tree); `THREE.LOD` for big landmarks; fog hides the load edge.
- Budget: under a million triangles in view and a few hundred draw calls (the OpenStage Skill's performance numbers); test on the playtest's fps.
- Landmarks visible from far (a tower, a mountain) give direction; points of interest every 150 to 300 m of travel so there is always something to go to.
- Map: a world map (M) drawn from the terrain's height/biome data, with discovered POIs, the player arrow and markers; a compass bar at the top with POI icons.
- Fast travel between discovered POIs, with a fade and the destination's chunks loaded before showing.
- Saves: only what changed (opened chests, destroyed objects, placed structures) per chunk, plus the player's state; not the whole world.

## Common mistakes
- Everything loaded at start: long loads and low fps.
- One mesh per tree: thousands of draw calls.
- An empty world: big but nothing to find.

## Playtest check
- Report `player: { x, z, chunk }`, `chunksLoaded`, `poisFound`.
- `omg play --step "hold w+Shift 6000"`: chunk changes as the player moves, chunksLoaded stays bounded, fps stays near 60.

## Visual check
- The world fades into fog at the distance instead of ending; no pop-in of large objects right in front of the player.
- Vegetation and props sit on the terrain, not floating above slopes.
