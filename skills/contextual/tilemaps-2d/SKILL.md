---
name: tilemaps-2d
description: 2D levels from tile grids in Phaser: tilemaps built from arrays or JSON, tilesets from library pictures, collision layers, decoration layers, auto-tiling edges, object layers for spawns, and big maps. For platformers, top-down adventures, dungeon crawlers and puzzle grids.
metadata:
  openstage-category: platform
  openstage-related: platformer-2d, top-down-camera, procedural-generation
  openstage-engines: phaser
---

# 2D tilemaps

## Use when
- A 2D level is a grid: platformer levels, top-down maps, dungeons, puzzle boards.

## Build it (Phaser)
- Data as rows of characters or numbers in the code or a JSON file; `this.make.tilemap({ data, tileWidth: 64, tileHeight: 64 })` for one layer, or a Tiled-format JSON for several (written by code; there is no map editor in OpenStage).
- Tileset: one picture with tiles in a grid (`map.addTilesetImage(key, key, 64, 64, 0, 0)`). Tiles come from library art: draw them with `omg model sprites` of tile models seen from the front (platformers) or with `--tilt` from above (top-down), or library pictures; same size, matching style.
- Layers: `ground` (collides), `decor` behind (no collision), `front` in front of the player (depth above), `objects` (spawn points, coins, enemies, the goal) read from the data and turned into sprites, not tiles.
- Collision: `layer.setCollision([ids])` or `setCollisionByExclusion([-1])`, then `this.physics.add.collider(player, layer)`. For one-way platform tiles, set `tile.setCollision(false, false, true, false)` (top only).
- Auto-tiling: choose each ground tile's picture from its neighbours (a 4-bit mask: up, right, down, left → 16 variants, or just top/inner/edges) so grass is on top and edges are rounded.
- Big maps: Phaser culls tiles outside the camera; keep layers few (≤ 4) and the tile count reasonable (≤ 500 × 100).
- Hand the level to the playtest: `__TIBUM_LEVEL__` with the same rows and solid characters (platformers).

## Common mistakes
- Tiles of different sizes or styles mixed: seams and clashing looks.
- Spawning coins and enemies as tiles: they can't move or be collected.
- One huge layer with decoration that collides: the player snags on bushes.

## Playtest check
- Report the player's tile (`col`, `row`) and, for platformers, the level.
- A walk across the map: the player stays on ground tiles and stops at walls.

## Visual check
- Tiles line up without gaps or one-pixel seams; edges and tops use edge tiles, not the same block everywhere.
- Decoration behind the player is behind, foreground in front; the ground reads as solid.
