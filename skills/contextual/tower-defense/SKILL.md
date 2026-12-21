---
name: tower-defense
description: Tower defense: paths or mazing, waves with mixed enemy types and a preview, tower placement on valid spots, upgrades and selling, targeting priorities, economy between waves, and difficulty ramps. For lane and maze tower defense in 2D or 3D.
metadata:
  openstage-category: strategy
  openstage-requires: pathfinding
  openstage-related: base-building, enemy-ai, ranged-weapons
---

# Tower defense

## Use when
- Enemies walk to a goal and the player places towers to stop them.

## Build it
- The map: a path (fixed lane, waypoints) or an open grid where towers form the maze. In maze mode, placing a tower must never close every path: test with a flow-field or BFS from spawn to goal before allowing it, and show the ghost red when it would block.
- Waves: data `[{ enemies: [{ type, count, interval }], delay }]`, announced with a preview of the next wave's types; a "Next wave" button for early calls with a bonus.
- Enemy types: normal, fast (low health), armoured (resists low damage), flying (ignores the maze), swarm (many small), boss every 5 to 10 waves. They follow the path or the flow field; reaching the goal costs lives.
- Towers: data `{ range, damage, fireRate, projectile, splash, slow, cost, upgrades: [...] }`; placement on valid cells only; clicking a tower shows its range circle, upgrade (cost, next stats) and sell (70% refund).
- Targeting: first (furthest along the path), last, strongest, closest; selectable per tower. Rotate the tower's top to the target; fire with lead for slow projectiles.
- Economy: money from kills and wave ends, a small interest or bonus for calling waves early; costs such that the player must choose between new towers and upgrades.
- Difficulty ramp: health × 1.12 to 1.18 per wave; new enemy types introduced one at a time.
- Speed controls: 1× and 2×; pause.

## Common mistakes
- Allowing a placement that blocks the path: enemies stop or walk through towers.
- Waves only with more health: no decisions; mix types.
- No range preview: placing towers is guesswork.

## Playtest check
- Report `wave`, `lives`, `money`, `towers: [{ type, level }]`, `enemiesAlive`.
- Steps that place a tower and start a wave: money drops, enemies spawn and walk, kills raise money.

## Visual check
- Enemies walk along the path or maze, never through towers or walls.
- Towers face and fire at enemies in range; the range circle shows when selected.
