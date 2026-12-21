---
name: platformer-2d
description: 2D platformers that feel tight: jump arcs from height and time, variable jump, coyote time and buffering, acceleration curves, one-way and moving platforms, wall slides, hazards, checkpoints and level design that the playtest proves beatable. For side-scrolling platformers, precision platformers and metroidvanias.
metadata:
  openstage-category: platform
  openstage-requires: side-view-camera, sprite-animation-2d
  openstage-related: tilemaps-2d, damage-and-health, enemy-ai
  openstage-engines: phaser, canvas
---

# 2D platformer

## Use when
- Running and jumping in a side view: Mario-likes, precision platformers (Celeste-like), metroidvanias, runners.

## Jump from what it should feel like
- Choose the jump's height h (in px) and time to apex t (0.35 to 0.45 s): `gravity = 2h / t²`, `jumpSpeed = 2h / t`. A 3-tile jump with 64 px tiles: h = 200 px (a little over), t = 0.4 s → gravity 2500 px/s², jump 1000 px/s.
- Falling gravity 1.5 to 2× rising gravity (snappier fall); terminal fall speed about 1.5× the jump speed.
- Variable height: releasing jump while rising sets `vy *= 0.5`.
- Coyote time 0.08 to 0.1 s; jump buffer 0.1 to 0.15 s; apex hang: half gravity while |vy| < 80 px/s and jump is held.
- Run: max 300 to 450 px/s, accelerate in 0.1 s, decelerate in 0.06 s on the ground; in the air 65% of that control.

## Build it (Phaser Arcade)
- `this.physics.add.sprite(...)`, `body.setSize(w, h)` and `setOffset` to the visible figure (feet on the tile's top), `setMaxVelocity`, gravity per body or the world's.
- Platforms and ground: a tilemap layer with collision (tilemaps-2d) or a `staticGroup`; `this.physics.add.collider(player, layer)`.
- One-way platforms: collide only when the player is falling and their feet were above the platform last step (a `processCallback` returning `player.body.velocity.y >= 0 && player.body.prev.y + player.body.height <= platform.body.top + 4`), or tiles with `collideDown` only. Down + jump drops through.
- Moving platforms: kinematic bodies (`setImmovable(true)`, `allowGravity = false`) moved by tweens or velocity; Arcade carries a rider on top when `body.friction.x = 1`; otherwise add the platform's delta to the player while standing on it.
- Wall slide and wall jump (if wanted): touching a wall in the air and holding toward it caps fall speed at 120 px/s; jump pushes away (vx = ±350, vy = -jumpSpeed × 0.9) and locks control toward the wall for 0.15 s.
- Hazards: spikes as a separate overlap group (not colliders), killing or hurting (damage-and-health); pits: below the level's bottom.
- Checkpoints every 30 to 60 seconds of play; respawn there with full control after 0.5 s.

## Levels
- Describe the level in `window.__TIBUM_LEVEL__` (the OpenStage Skill's Playtest section) with the game's own numbers, and keep `omg play`'s `Level:` line beatable after every change.
- Teach each mechanic safely before testing it: a jump over a small gap before a jump over a pit.
- Make the level wider than the screen and use the whole height; one new idea per section.

## Common mistakes
- Gravity and jump picked by trial: the jump is floaty or can't clear the level's gaps.
- Body the size of the sprite frame: the player stands on air beside ledges.
- Collisions with `overlap` instead of `collider`: the player falls through platforms.
- Too fast for the tile size: at 60 fps a fall of more than half a tile per step tunnels; cap fall speed or step finer.

## Playtest check
- Report `player: { x, y, vx, vy, onGround, state }`, `checkpoint`, and the level.
- `omg play --step "hold right 1500" --step "hold right+Space 500" --step shot --step "hold left 600"`: x increases then decreases, y goes up and comes back with onGround true; `Level:` says beatable; `Physics:` nothing through.

## Visual check
- The player's feet are on the ground or platform: no gap, no overlap with the tile.
- The player is 90 to 120 px tall on screen, tiles 48 to 64 px, platforms clearly readable against the background.
- Jump and fall poses show in the air, run while moving, idle when still.
