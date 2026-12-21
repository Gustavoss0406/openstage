---
name: procedural-generation
description: Generating levels and content from seeds: seeded random numbers, rooms-and-corridors and BSP dungeons, cellular-automata caves, noise terrain, scattering props with rules, and validating that what was generated is playable (reachable, fair). For roguelikes, survival maps, endless runners and replayable levels.
metadata:
  openstage-category: levels
  openstage-related: roguelike-runs, tilemaps-2d, open-world, pathfinding
---

# Procedural generation

## Use when
- Levels, maps or loot are made by code: roguelikes, survival worlds, endless runners, daily challenges.

## Build it
- Seeded randomness only: one PRNG (mulberry32 or sfc32, a few lines) seeded from a number shown to the player; never `Math.random()` in generation, so a seed reproduces a level and bugs can be reported.
- Dungeons, rooms and corridors: place 8 to 15 random rooms without overlap (retry a set number of times), connect them with a minimum spanning tree plus 10 to 20% extra edges for loops, carve L-shaped corridors. BSP: split the map recursively (min room size 6 to 8 cells), one room per leaf, connect siblings.
- Caves: fill 45% walls randomly, then 4 to 5 steps of "a cell becomes wall if 5 or more of its 8 neighbours are walls"; keep the largest connected region, fill the rest.
- Terrain: layered value or simplex noise (write a small one, or a value-noise grid with smooth interpolation): 3 to 5 octaves, height into biomes by thresholds (water, sand, grass, rock, snow).
- Scatter props with rules: Poisson-disc sampling (minimum distance) for trees and rocks; density by biome; nothing on paths, entrances or spawn points.
- Placement: start and exit far apart (BFS distance), keys before locked doors (place the key in the part reachable without the door), difficulty rising with distance from the start.
- Validate every generated level before play: BFS from the start reaches the exit and every required item; no enemy spawns within view of the start; retry with the next seed if not (cap retries and keep a handmade fallback).
- Art: generation chooses from library models and tiles of one kit, rotated and varied, so the generated world still looks made.

## Common mistakes
- `Math.random()` everywhere: unreproducible levels.
- No validation: unbeatable seeds reach players.
- Pure noise with no structure: everything looks the same.

## Playtest check
- Report `seed`, `rooms`, `reachable: true`, and for platformers the `__TIBUM_LEVEL__` of the generated level.
- Several `omg play` runs with different seeds: each says reachable (and `Level:` beatable for platformers).

## Visual check
- The generated level has clear spaces and paths, not a noise of single tiles; props sit on the ground, none inside walls.
