---
name: base-building
description: Placing and building structures: grid or freeform placement with a ghost preview, snapping walls, floors and roofs, placement validation (ground, overlap, support), resource costs, rotating, upgrading, repairing and destroying, and saving the base. For survival shelters, base builders, city builders and tower placement.
metadata:
  openstage-category: building
  openstage-related: gathering-crafting, survival-needs, management-sim, tower-defense
---

# Base building

## Use when
- The player places structures: shelters, walls, floors, furniture, defences, buildings in a town.

## How it fits together
```
build mode: pick piece → ghost follows the aim, snapped → valid? (green / red) → place: pay cost, spawn piece, update
  collision and navigation → piece has health, can be upgraded, repaired, removed (refund part)
```

## Build it
- Grid placement: a building grid of 1 to 2 m (or tiles in 2D); the ghost snaps to the cell under the aim (a ray against the ground plane or terrain); rotation in 90° steps (R or a button).
- Modular snapping (walls, floors, roofs): pieces have sockets (floor edges accept walls, wall tops accept roofs); the ghost snaps to the nearest free socket within 1 m of the aim.
- Freeform (furniture, decorations): placed on a surface at the aim point, aligned to its normal, with rotation in 15° steps.
- Validation, shown by tinting the ghost green or red with a reason line: not overlapping other pieces or characters (box tests), on ground or supported by a piece below, slope under 30°, within range (6 m) of the player, resources enough.
- Cost: deducted on placing; removing refunds 50%.
- Structure (if collapse is wanted): each piece's support = distance in pieces from the ground; beyond 6 unsupported pieces it can't be placed; destroying a support collapses what depended on it.
- Pieces from the libraries in one style (a KayKit or Polyfork kit), measured with `omg vision model`, sized to the grid with `omg model edit --height`.
- Placed pieces join the collision solids and the navigation grid at once (pathfinding).
- Save the placed pieces (type, cell, rotation, health) with the SDK's storage.

## Common mistakes
- The ghost following the mouse in screen space: it floats or sinks into the ground.
- Placing anywhere: pieces inside each other or hanging in the air.
- Pieces added visually but not to collision: the player walks through their own walls.

## Playtest check
- Report `build: { mode, piece, valid, placed: count }` and resources.
- Steps that enter build mode and place a piece in front: placed increases, resources drop; placing on the same spot again is invalid.

## Visual check
- The ghost preview sits on the ground or snaps to existing pieces, green when valid and red when not.
- Placed pieces stand on the ground, aligned to each other without gaps or overlaps.
