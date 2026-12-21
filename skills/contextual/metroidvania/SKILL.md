---
name: metroidvania
description: Metroidvania structure: an interconnected map gated by abilities (double jump, dash, wall climb), backtracking with shortcuts, a room-based map that fills in, save rooms, ability pickups that change movement, and secrets. For exploration platformers in 2D or 2.5D.
metadata:
  openstage-category: levels
  openstage-requires: platformer-2d
  openstage-related: side-view-camera, boss-fights, tilemaps-2d
---

# Metroidvania structure

## Use when
- One big connected world explored over time, opened by new abilities.

## Build it
- The world as rooms (screens or a few screens each) on a grid, each with exits to neighbours; the camera's bounds are the current room (side-view-camera's rooms).
- Gates: plan the ability order first (e.g. dash → double jump → wall climb → swim), then place obstacles that need each one (a gap only a dash crosses, a ledge only a double jump reaches). Write the gate list in GAME_PLAN.md: each gate, the ability, and the room it is in.
- Prove reachability: for each stage of abilities, the reachable rooms from the start (a graph search where edges need abilities). Every ability's pickup must be reachable with the abilities before it; check this in code when the world changes.
- Ability pickups: a special room, a short sequence showing the new move, and a nearby obstacle that uses it at once.
- Backtracking eased by shortcuts (doors opened from one side), and fast travel late.
- Map screen: rooms appear when visited (and their outline when seen on a map item); icons for saves, bosses, items; the current room highlighted.
- Save rooms restore health and save (SDK storage); death returns to the last one.
- Secrets: breakable walls with a subtle hint, health and energy upgrades in hard-to-reach spots.

## Common mistakes
- Gates placed before the ability order is planned: softlocks or sequence breaks that skip the game.
- No map: players get lost and quit.
- Long walks with nothing new on backtracking.

## Playtest check
- Report `room`, `abilities: [...]`, `visitedRooms` count, and the current room's `__TIBUM_LEVEL__` if it is tile-based.
- A playthrough of the first gate: the ability pickup is reached and the gate behind it opens.

## Visual check
- The map shows visited rooms and the player's position; gates look different from normal walls (a hint of what opens them).
