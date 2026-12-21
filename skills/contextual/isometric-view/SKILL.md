---
name: isometric-view
description: Exact 2:1 isometric (dimetric) grids: converting between grid and screen, depth sorting, picking tiles with the mouse, and 3D orthographic isometric cameras. For isometric tactics, city builders, farming and dungeon games.
metadata:
  openstage-category: camera
  openstage-related: top-down-camera, turn-based-tactics, management-sim
---

# Isometric view

## Use when
- The game is drawn on a diamond grid: isometric tactics, city and base builders, farms, dungeon crawlers with a 3/4 view.

## How it fits together
- A grid of cells (col, row) is the truth; the screen is only a projection. Rules, pathfinding and saves work in grid cells.
- 2D sprites on a 2:1 diamond: tile width W, height W/2.

## Build it (2D)
```js
const toScreen = (col, row) => ({ x: (col - row) * (W / 2) + originX, y: (col + row) * (W / 4) + originY });
const toGrid = (x, y) => {
  const a = (x - originX) / (W / 2), b = (y - originY) / (W / 4);
  return { col: Math.floor((a + b) / 2), row: Math.floor((b - a) / 2) };
};
```
- Depth: draw by `col + row` ascending, then by height; for Phaser `sprite.setDepth(col + row + layer * 0.01)`. A tall object occupying several cells sorts by its front-most cell.
- Picking: `toGrid` on the pointer's world position, then confirm by testing the point inside the diamond (or keep a hit map) when tiles have height.
- Sprite art: draw from 3D models with `omg model sprites <model.glb> --tilt` (drawn from above at an angle), every sprite at the same `--pixel` size, and tiles as diamonds exactly W × W/2 so seams don't show.

## Build it (3D)
- `THREE.OrthographicCamera`, rotated 45° around y and about 35.264° down (true isometric) or 30° (game-style dimetric). Zoom with the camera's `zoom`, not by moving it.
- The grid still decides everything; meshes stand at cell centres (`col * size, 0, row * size`).

## Common mistakes
- Game logic in screen pixels: diagonal movement and collisions go wrong.
- Sorting by y alone: objects at the same y but different columns overlap the wrong way.
- Tile art not exactly 2:1: one-pixel gaps and lines appear between tiles.

## Playtest check
- Report `cursor: { col, row }` and the selected or moved unit's cell.
- `omg play --step "click 640 360" --step shot`: the cell under the click is the one highlighted.

## Visual check
- Tiles meet without gaps or overlaps; the grid's diamonds are 2:1.
- Objects nearer the viewer cover objects behind them, never the other way.
- Characters stand on their cell's centre, not floating between cells.
