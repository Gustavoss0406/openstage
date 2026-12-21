---
name: third-person-camera
description: A camera behind or over the shoulder of a character that follows it smoothly, orbits with the mouse or keys, avoids walls and can lock on to a target. For action-adventure, third-person shooters, platformers in 3D and parkour.
metadata:
  openstage-category: camera
  openstage-related: character-controller-3d, camera-effects, melee-combat
  openstage-engines: three
---

# Third-person camera

## Use when
- The character is seen from behind, over the shoulder, or from an orbit around it: action-adventure, TPS, 3D platformers, parkour, soulslikes.

## Not for
- Eyes-of-the-player views (first-person-camera), a view from above (top-down-camera), a side view (side-view-camera).

## How it fits together
```
target  = character position + (0, 1.5, 0)     what the camera looks at (shoulder height)
orbit   = yaw, pitch, distance                  set by mouse, keys or touch, smoothed
desired = target + offset(yaw, pitch, distance) + shoulder (0.5 m right, over-the-shoulder only)
camera  = lerp toward desired, then pulled in front of any wall between target and desired
```
- Movement input is relative to the camera's yaw, not the character's: forward is "away from the camera".
- The character turns to face its movement over ~0.1 s (slerp of its yaw); in aim mode it faces the camera's yaw instead.

## Build it
- Distance 4 to 6 m (2.5 m over the shoulder), pitch from -30° to +60°, default about 15° down.
- Smoothing: position `lerp` factor `1 - Math.exp(-10 * dt)` (frame-rate independent); look target smoothed a little less (`-14 * dt`), so the camera doesn't lag the character so far it leaves the frame.
- Orbit input: mouse with pointer lock (0.003 rad/px), and always keys too (arrow keys or Q/E), and a drag on touch: `omg play` can't move the mouse.
- Camera collision: a `Raycaster` from the target toward the desired position against the level meshes (not the character); if it hits at distance d, put the camera at `d - 0.3` m. Move in fast (no smoothing), back out slowly (0.3 s), or it pops.
- Lock-on (combat): a key (Tab or middle click) picks the nearest enemy in front within 15 m; the camera's yaw then aims at the midpoint of player and target, and the character strafes around the target. Drop it when the target dies or goes past 20 m.
- Aiming (TPS): hold right mouse, or a key, to move in to 2.5 m with the shoulder offset and FOV from 70° to 55° over 0.15 s; the crosshair is the screen centre, and shots raycast from the camera, then from the muzzle to that hit point.

## In this runtime
- three.js core only: `Raycaster` against the level's meshes (keep them in one array; exclude the character and effects). OrbitControls is for editors and turntables, not for a game's follow camera.
- The OpenStage Skill's 3D numbers (camera about 4 m up and 7 m back) are the default when nothing here is needed.

## Common mistakes
- Camera parented to the character: every turn of the character whips the camera round.
- Smoothing with a fixed factor per frame: the camera lags more at low frame rates.
- No collision: the view shows the inside of walls in every corridor.
- Movement relative to the character's facing: pressing left makes the character spin forever.

## Playtest check
- Report `player: { x, y, z }` and `camera: { x, y, z }`.
- `omg play --step "hold w 1200" --step shot --step "hold ArrowLeft 500" --step "hold w 1200" --step shot`: the player moves, the camera stays 2.5 to 7 m away and above the player.

## Visual check
- The character is in view, about a fifth to a third of the screen's height, not cut off, not hidden behind a wall.
- The camera is behind or beside the character, a little above, not inside a wall or below the floor.
- Over the shoulder: the character sits left of centre and the crosshair is unobstructed.
