---
name: rts-units
description: Real-time strategy controls and armies: box selection, control groups, move/attack/patrol commands, formations, unit production queues, resource gathering by workers, fog of war, minimap and enemy AI that builds and attacks. For RTS and real-time tactics games.
metadata:
  openstage-category: strategy
  openstage-requires: pathfinding
  openstage-related: enemy-ai, base-building, management-sim, top-down-camera
---

# RTS units and commands

## Use when
- The player commands many units in real time: RTS, real-time tactics, colony defence.

## Build it
- Selection: click selects one; drag draws a rectangle (HTML or drawn) selecting own units whose screen position is inside; Shift adds; double-click selects all of that type on screen; Ctrl+1–9 makes control groups, 1–9 recalls them. Selected units show a ring under them and their health bar.
- Commands: right-click on ground = move; on an enemy = attack; A + click = attack-move (attack what is met); S = stop; H = hold position; P = patrol. A marker flashes where a command was given. Touch: tap to select, tap a place to move, a long press for the command menu.
- Group moves: compute one path (or flow field) to the target and give each unit a slot in a formation around it (a grid with spacing by unit size, facing the move direction), so they don't all fight for one point.
- Unit stats: health, armour, damage, range, attack speed, move speed, vision range, cost, build time. Rock-paper-scissors counters between types.
- Workers gather: walk to a resource, gather for N seconds, carry to the nearest drop-off, repeat until told otherwise or the node is empty.
- Production: buildings with queues (up to 5), progress shown; produced units go to a rally point.
- Fog of war: a grid with three states (unexplored black, explored greyed, visible). Each tick (5 Hz) mark cells within each own unit's vision radius as visible; enemy units are drawn only in visible cells. Draw it as a texture over the ground (a canvas updated and uploaded) or tile overlays in 2D.
- Minimap (corner): terrain colours, unit dots by team, the camera's rectangle; clicking moves the camera.
- Enemy AI: a build order script for the first minutes, then a loop: keep workers busy, build an army to a size, attack the nearest known enemy building, retreat when losing; scouting.
- Camera: pan with edge scrolling, WASD/arrows and drag; zoom with the wheel or pinch within limits; bounded to the map.

## Common mistakes
- All selected units given the same exact target: they push each other forever.
- Fog computed per frame per cell for every unit: slow; tick it and use radius stamps.
- No feedback on commands: players can't tell they were obeyed.

## Playtest check
- Report `units: [{ id, team, state, x, y }]`, `selected`, `resources`, `visibleEnemies`.
- Steps that drag-select units and right-click a point: they move there and stop near it in formation.

## Visual check
- Selected units are marked; units in a group stand apart in formation, not stacked.
- Unexplored areas are dark and explored ones dimmed; enemies don't show in the fog.
