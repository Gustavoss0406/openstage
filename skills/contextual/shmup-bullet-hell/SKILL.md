---
name: shmup-bullet-hell
description: Shoot 'em ups and bullet hells: precise small hitboxes, bullet patterns (rings, spirals, aimed bursts) from emitters, pooling thousands of bullets, focus mode, bombs that clear, scoring with graze and multipliers, scrolling stages and boss patterns. For vertical and horizontal shmups and arena shooters with many bullets.
metadata:
  openstage-category: genre
  openstage-related: ranged-weapons, boss-fights, damage-and-health
---

# Shoot 'em ups and bullet hell

## Use when
- A ship or character dodges dense bullet patterns and shoots back.

## Build it
- Player hitbox tiny (2 to 6 px radius) at the ship's centre, drawn as a visible dot while focusing; the sprite is much bigger than it. Collisions are circle tests against bullets.
- Movement: 8 directions, fast (400 to 500 px/s); focus (Shift or a button) slows to 40% and shows the hitbox.
- Bullets: a pool of 1000 to 3000 objects reused; update position by velocity (and acceleration/angular velocity for curving); remove off screen. Draw them in one batch (a Phaser `Blitter` or particle-like sprites, or instanced meshes in three.js).
- Patterns as emitters with parameters: ring (n bullets evenly spaced), spiral (ring with a rotating start angle each burst), aimed burst (n bullets in a fan toward the player), stream; combined and sequenced in a timeline per enemy or boss phase.
- Readability: bullets bright with a dark outline, a few colours by type, never the same colour as the background or pickups; enemy bullets above everything else.
- Bombs: limited, clear all bullets on screen into points, give 2 s of invulnerability.
- Lives and continues; a hit costs a life and clears bullets near the respawn.
- Scoring: kills, graze (a bullet passing within a radius of the hitbox without hitting adds points), a multiplier from not dying.
- Stages: scrolling background layers, enemy waves on a timeline, a mid-boss and a boss with phases (boss-fights).

## Common mistakes
- Hitbox the size of the sprite: unfair deaths.
- Creating bullets with `new` each shot: garbage collection stutters.
- Bullets the same colour as the background art.

## Playtest check
- Report `player: { lives, bombs, x, y }`, `bullets` (count alive), `score`, `stage`.
- `omg play --step "hold left 600" --step "hold up 600" --step "wait 3000" --step shot`: bullets count is high while fps stays near 60 in the report.

## Visual check
- Bullets stand out clearly from the background; the player's ship and its hitbox (in focus) are visible.
- The HUD (score, lives, bombs) sits at the edge without covering the play area's centre.
