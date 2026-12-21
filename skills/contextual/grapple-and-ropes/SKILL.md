---
name: grapple-and-ropes
description: Grappling hooks, swinging on ropes, ziplines, ladders and climbable vines: rope as a distance constraint, pendulum swing, reel in, rope drawn as a line or segments. For games where the player swings, grapples or slides along cables.
metadata:
  openstage-category: movement
  openstage-requires: character-controller-3d
  openstage-related: parkour, physics-objects
---

# Grappling hooks, ropes and ziplines

## Use when
- The player fires a grapple, swings from points, rides ziplines, climbs ladders or vines.

## Build it
- Grapple point: a raycast from the camera (or the aim) up to 25 to 40 m against grapple-able surfaces (a list or a tag); show a marker on valid points before firing.
- Swing (rope as a distance constraint): each step, after integrating gravity, if the distance to the anchor exceeds the rope length L, move the player back onto the sphere of radius L and remove the velocity component along the rope (`v -= dot(v, dir) * dir` when moving outward). Input adds a small tangential force (8 m/s²). Releasing keeps the velocity: that is the launch.
- Reel in: shorten L at 10 m/s while held, down to 2 m. Pull mode (grapple to a point): move toward it at 20 to 30 m/s, end with a small upward hop.
- Rope drawing: a line from the hand to the anchor (three.js `Line` or a thin cylinder stretched each frame; Phaser `Graphics.lineBetween` redrawn per frame). Slight sag only when slack.
- Zipline: a segment A→B; attaching snaps the player under the cable and moves them along it at a speed that grows downhill (gravity × slope), max 15 m/s; jump detaches with the cable's velocity.
- Ladders and vines: entering the climb volume facing it switches to climb state: up/down move along it at 2 m/s, gravity off, jump leaves backward.

## In this runtime
- No physics library: the constraint above is a few lines in the fixed step. 2D Phaser games can use Matter's constraints (`this.matter.add.constraint`) if the scene runs Matter instead of Arcade.

## Common mistakes
- Rope applied as a spring with high stiffness: jitter and explosions at low frame rates.
- Velocity reset on release: swings feel dead.
- Grapple raycast from the character's centre in third person: it hits the character's own head or misses what the crosshair shows.

## Playtest check
- Report `player: { state: "swing" | "zipline" | "climb" | ..., ropeLength, x, y, z }`.
- A step that fires at a test anchor then waits: state becomes swing and the distance to the anchor stays ≤ the rope length.

## Visual check
- The rope or cable is drawn from the hand to the anchor point, and the anchor touches a surface.
- On a zipline the character hangs below the cable, hands on it.
