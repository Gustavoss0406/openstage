---
name: platformer-3d
description: 3D platforming: jumps readable in depth (blob shadow under the player, landing marker), camera that frames jumps, moving and crumbling platforms, collectibles and checkpoints. For 3D platformers and collectathons.
metadata:
  openstage-category: platform
  openstage-requires: character-controller-3d, third-person-camera
  openstage-related: parkour, character-animation-3d
  openstage-engines: three
---

# 3D platformer

## Use when
- Jumping between platforms in 3D: collectathons, obstacle courses, 3D Mario-likes.

## Build it
- Depth is the hard part: always draw a dark round blob shadow straight below the player on whatever is beneath (raycast down each frame, place a transparent circle decal at the hit, scaled by height), even when real shadows are on. Players judge landings by it.
- Jumps: height 1.5 to 2.5 m, time to apex 0.4 s; double jump if the design wants it (second jump 80% height, a spin pose).
- Camera frames jumps: during a jump keep the camera's height steady and look slightly down at the landing area; never let it swing behind walls mid-jump (camera collision).
- Platforms 2 to 4 m across for normal jumps, 1 to 1.5 m for hard ones; gaps 2 to 4 m. Edges clearly coloured or outlined.
- Moving platforms carry the player (character-controller-3d). Crumbling platforms shake for 0.6 s after being stepped on, fall, and respawn after 3 s.
- Collectibles float 0.8 m above ground with a slow spin and bob, a pickup radius of 0.8 m, a sound and a sparkle.
- Falling out of the world: below a kill height, respawn at the last checkpoint after a quick fade.

## Common mistakes
- No shadow under the player: depth is unreadable and every jump is a guess.
- Platforms the same colour as the ground below.
- Camera too close or too low: the next platform isn't visible.

## Playtest check
- Report `player: { x, y, z, grounded }`, `collected`, `checkpoint`.
- Steps that jump onto the first platform: grounded becomes true at a higher y; a collectible near the start increases `collected`.

## Visual check
- A shadow or marker is under the player on the surface below, also mid-jump.
- The next platform or goal is visible from the camera's view; platforms stand out from what is below.
- The player stands on platforms, feet touching, not floating or sunk.
