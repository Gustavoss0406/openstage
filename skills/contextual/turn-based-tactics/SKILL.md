---
name: turn-based-tactics
description: Grid tactics: units on a square or hex grid with movement ranges, action points, attacks with hit chances, cover and line of sight, overwatch, terrain height, enemy turns, and clear previews of moves and outcomes. For XCOM-like and Fire Emblem-like games.
metadata:
  openstage-category: strategy
  openstage-related: pathfinding, isometric-view, turn-based-combat
---

# Turn-based tactics

## Use when
- Squads move on a grid in turns: XCOM-like, Fire Emblem-like, tactics RPGs.

## Build it
- Grid: square (8 neighbours, diagonal cost 1.5) or hex (axial coordinates); each cell: walkable, cover (none, half, full per side), height, occupant.
- Movement: BFS/Dijkstra from the unit within its move points gives reachable cells, shown highlighted (blue: one move, yellow: dash ending the turn). Hovering a cell previews the path.
- Actions: 2 action points (move, shoot, overwatch, reload, ability); attacking usually ends the turn.
- Hit chance: base aim − target cover (half −20, full −40) + height advantage (+10) + flanking (no cover from that side) − distance falloff; shown before confirming ("72%"), with expected damage. Line of sight: ray from cell centre to cell centre through the grid (Bresenham or ray vs wall boxes).
- Overwatch: the unit shoots at the first enemy that moves in its view during the enemy turn.
- Enemy turn: each enemy scores options (attack the best hit-chance target, move to cover that flanks, retreat when hurt) and plays them one by one with the camera following.
- Feedback: turn banner ("Your turn" / "Enemy turn"), shields icons for cover on hovered cells, damage numbers, misses shown as "Miss".
- Undo the last move (not attacks) to forgive misclicks.

## Common mistakes
- Hit chances hidden or wrong: players feel cheated.
- Enemy turns too long with no camera following: nothing to watch.
- Cover that ignores direction.

## Playtest check
- Report `turn: "player" | "enemy"`, `units: [{ id, team, cell, hp, ap }]`, `selected`, `reachable` count.
- Steps that select a unit and click a reachable cell: the unit's cell changes and its AP drops.

## Visual check
- Units stand at cell centres; reachable cells and the path are highlighted while choosing.
- Hit chance and cover are visible before an attack is confirmed.
