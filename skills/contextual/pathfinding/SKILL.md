---
name: pathfinding
description: Getting characters and units from A to B around obstacles: grids and A*, path smoothing, flow fields for many units, steering (seek, arrive, separation, avoidance), stuck detection, and navigation in 3D levels built from boxes. For enemies, RTS units, tower defense creeps, NPCs and companions.
metadata:
  openstage-category: ai
  openstage-related: enemy-ai, rts-units, tower-defense
---

# Pathfinding and steering

## Use when
- Something must move to a place around obstacles: enemies chasing, units ordered to a point, creeps following a road, NPCs walking a town.

## Build it
- A navigation grid over the walkable area: cells of 0.5 to 1 m (3D) or the tile size (2D), blocked where a solid box covers the cell's centre (inflate obstacles by the agent's radius). Rebuild cells only where something placed or destroyed changes them.
- A*: 8 neighbours, cost 1 straight and 1.414 diagonal, no diagonal through blocked corners, octile heuristic; a binary heap for the open list. Cap the search (e.g. 4000 nodes); if no path, go to the reachable cell closest to the goal.
- Smooth the path: drop waypoints while the straight line to a later one is clear (a grid line-of-sight check or a ray); follow the next waypoint, switching at 0.3 m.
- Many units to one goal (RTS, tower defense, hordes): a flow field: one breadth-first (or Dijkstra) pass from the goal over the grid gives every cell a direction; each unit reads its cell. Recompute only when the goal or the grid changes.
- Steering every frame on top of the path: arrive (slow down within 1.5 m), separation (push from neighbours within 1 m, using a spatial hash for neighbours), obstacle avoidance (a short ray ahead).
- Stuck: if an agent moved less than 0.2 m in 2 s while having a path, repath; after 3 tries, give up or teleport if out of view.
- Repath the chase target only when it moved more than 1 to 2 m from the path's end, and at most a few times a second per agent.

## In this runtime
- No navmesh library: the grid is built from the same solid boxes as the collision (`__TIBUM_BODIES__` lists them); 2D tilemaps give the grid directly.

## Common mistakes
- Pathing every agent every frame: frame rate collapses.
- Grid ignoring agent size: agents clip corners and get stuck on walls.
- Following waypoints exactly: zig-zag movement on grid diagonals.

## Playtest check
- Report each agent's `state`, `x`, `y(, z)` and `pathLength`.
- An agent ordered around a wall: it arrives (distance to goal under 1 m) and `Physics:` says nothing went through the wall.

## Visual check
- Characters walk around walls and obstacles, not into or through them, along smooth lines.
- Crowds spread out instead of overlapping into one sprite.
