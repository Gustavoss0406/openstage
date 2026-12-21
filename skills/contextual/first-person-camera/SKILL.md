---
name: first-person-camera
description: A first-person camera and body that walks, looks with the mouse, keys or touch, collides and climbs steps. For FPS, first-person exploration, horror and survival in first person.
metadata:
  openstage-category: camera
  openstage-related: fps-viewmodel, character-controller-3d, camera-effects
  openstage-engines: three
---

# First-person camera and body

## Use when
- The player sees from the character's eyes: shooters, first-person exploration, horror, survival, puzzles in a room.

## Not for
- A camera behind or above the character (third-person-camera, top-down-camera).
- A weapon or hands in view: that is fps-viewmodel, on top of this.

## How it fits together
```
player (Object3D)            position = feet, yaw (rotation.y) only
 └─ head (Object3D)          y = eye height (1.6 m), pitch (rotation.x) only
     └─ camera               the PerspectiveCamera, at (0, 0, 0)
         └─ viewmodel        weapon and hands, if any (fps-viewmodel)
```
- Yaw turns the body, pitch tilts the head. Never rotate the camera on both axes directly: the view rolls.
- The body moves; the camera never moves on its own. Collision is the body's.

## Build it
- Camera: `fov` 70 to 80, `near` 0.05, `far` sized to the level (100 to 500), aspect updated on resize.
- Eye height 1.6 m standing, 1.0 m crouching (lerp over 0.15 s). Body: a capsule-like box 0.6 m wide, 1.8 m tall.
- Look: pitch clamped to ±85°. Mouse: `canvas.requestPointerLock()` on the first click; read `movementX/Y` times a sensitivity (0.002 rad per pixel is a good start, a setting in `params.json`). Release with Escape (the browser does) and show the pause screen then.
- Keys too, always: arrow keys or Q/E turn at about 2.5 rad/s and R/F (or PageUp/PageDown) tilt. `omg play` can't move a locked mouse, so without keys the game can't be playtested; on touch, a drag on the right half of the screen looks.
- Move: WASD and a left-thumb joystick on touch, relative to yaw: `forward = (-sin(yaw), 0, -cos(yaw))`. Walk 4 m/s, run 6.5 m/s (Shift), crouch 2 m/s. Accelerate to target speed in ~0.1 s on the ground, slower in the air.
- Gravity 20 to 25 m/s², jump 6 to 7 m/s upward speed (about 1 m high). A fixed 60 Hz step (see the OpenStage Skill's physics section).
- Collision without a physics library: keep a list of solid boxes (`Box3` of walls, floor pieces, props; static ones computed once). Move along x, push out of any box the body box overlaps along x; then z; then y. Ground: after the y move, if the body's bottom is within 0.05 m above a box's top and falling, snap to it and zero the fall speed.
- Steps: when blocked horizontally by a box whose top is less than 0.35 m above the feet, lift the body onto it instead.
- Head bob while walking: a sine of 0.03 m vertical, 0.015 m sideways at the step rate (about 1.8 Hz walking, 2.4 Hz running), faded out when still. A slight FOV kick (+5°) when running.

## In this runtime
- three.js from `vendor/` with GLTFLoader, OrbitControls, TransformControls, SkeletonUtils and BufferGeometryUtils. There is no PointerLockControls, no Octree, no Capsule and no physics library: the pointer lock is the browser's own API, and the collision is the boxes above (or a Raycaster against level meshes).
- Level pieces and props come from the open libraries (`omg assets search "modular dungeon wall"`); measure them with `omg vision model` and build the solid boxes from their real bounds.
- Report the player with `__TIBUM_PLAYTEST__` and the boxes with `__TIBUM_BODIES__` (3D boxes).

## Common mistakes
- Camera rotated with `rotation.set(pitch, yaw, 0)` on a single object in the default order: the view rolls when looking diagonally. Use the two-object rig above, or `rotation.order = "YXZ"`.
- Moving the camera instead of the body: walls stop nothing.
- Mouse look only: the playtest stands still and the game can't be checked.
- `near` at 0.1 or more: walls and the weapon clip when close.
- No pause on pointer-lock loss: the game runs on while the person reads the menu.

## Playtest check
- Report `player: { x, y, z, yaw, pitch, grounded }`.
- `omg play --step "click text=Start" --step "hold w 1500" --step shot --step "hold ArrowLeft 600" --step shot --step "hold w+Shift 1500"`: x/z change in the facing direction, yaw changes with the turn key, `grounded` stays true on flat floor, and `Physics:` reports nothing through walls.

## Visual check
- The view is at eye height: the floor is below the middle of the screen and walls rise above it, nothing seen from knee or ceiling height.
- The horizon is level (no roll) and the view is not clipped by a nearby wall.
- A crosshair or dot marks the centre of the screen when the player can aim or interact.
