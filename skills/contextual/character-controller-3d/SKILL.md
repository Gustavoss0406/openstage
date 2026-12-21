---
name: character-controller-3d
description: A 3D character that moves well: kinematic body against level boxes, ground detection, slopes and steps, acceleration and inertia, jump with coyote time and buffering, crouch, sprint, swimming, moving platforms, and feet that match the walk speed. For any 3D game with a walking character.
metadata:
  openstage-category: movement
  openstage-related: third-person-camera, first-person-camera, parkour, character-animation-3d
  openstage-engines: three
---

# 3D character controller

## Use when
- A character walks, runs and jumps in a 3D world: adventure, platformer, shooter, survival, parkour.

## How it fits together
```
input (camera-relative) → wish direction → velocity (accelerate, friction, gravity)
fixed step: move x → resolve; move z → resolve; move y → resolve → grounded? ground normal? platform?
state: grounded | airborne | swimming | (crouched, sprinting as flags) → animation (character-animation-3d)
```
- The body is a box or capsule approximated by a box (0.5 to 0.6 m wide, 1.8 m tall). No physics library is in the runtime: the controller is kinematic code against the level's solid boxes (and a `Raycaster` for the ground).

## Build it
- Speeds: walk 3 to 4 m/s, run 6 to 7 m/s, crouch 1.5 to 2 m/s. Ground acceleration 30 to 50 m/s², friction (deceleration with no input) 25 to 40 m/s²; air control 30% of that.
- Gravity 20 to 30 m/s² (more than real 9.8 for snappy games); jump speed `sqrt(2 * g * height)` for a jump height of 1 to 1.4 m. Fall speed capped at 40 m/s. Jump cut: releasing jump while rising multiplies vertical speed by 0.5.
- Coyote time 0.1 s (jump allowed just after leaving a ledge), jump buffer 0.12 s (a press just before landing jumps on landing).
- Ground: a short ray (or several, at the box's corners) downward from 0.1 m above the feet, length 0.2 m plus the fall step. Grounded when it hits a walkable surface (normal's y ≥ 0.7, i.e. slopes up to ~45°). On slopes, project the velocity onto the ground plane; on steeper surfaces, slide down.
- Steps up to 0.3 m: when blocked horizontally, test whether the body fits 0.3 m higher; if so, lift it and continue.
- Moving platforms: when grounded on one, add the platform's movement this step to the character before its own move.
- Crouch: body height 1.1 m; standing up only if there is room above (test the full-height box).
- Swimming: inside a water volume, gravity 2 m/s², drag 3/s, jump swims up at 3 m/s; head under water shows a blue overlay and a breath bar (drowning damage after 10 s).
- Turn the model to face movement: slerp its yaw toward `atan2(vx, vz)` at about 12 rad/s; don't rotate the body box.
- Feet: walk and run speeds come from `omg character check` for prepared characters; scale the clip's `timeScale` by `speed / clipSpeed` between clips so feet never slide.

## In this runtime
- three.js core: `Box3`, `Raycaster`, `Vector3`. Level pieces from the libraries are measured (`omg vision model`) before their boxes are made; a mesh's `Box3.setFromObject` after it is placed and scaled.
- Prepared characters face +Z and are 1.7 m tall by default (`omg character rig --height`); `omg character check` gives the collision capsule to copy.
- List the player and solids in `__TIBUM_BODIES__` and run `omg play` holding movement into walls: `Physics:` must say nothing went in or through.

## Common mistakes
- Moving with `position += input * speed` and no collision: the character walks through everything.
- Ground check by `y <= 0`: only works on a flat world; ledges and platforms break.
- Velocity reset to zero every frame: no inertia, no jump arc, robotic feel.
- Model's facing used as the move direction while the camera decides input: the character turns in circles.

## Playtest check
- Report `player: { x, y, z, vx, vy, vz, grounded, state }` and the bodies.
- `omg play --step "hold w 1000" --step "press Space" --step "wait 200" --step shot --step "wait 800" --step "hold w 2000"`: y rises then falls back with grounded true again; walking into a wall stops x/z without `Physics:` problems.

## Visual check
- The character's feet touch the ground: not floating above it, not sunk into it, on slopes too.
- The character faces the way it moves; walk and run poses match the speed (no sliding, no moonwalking).
- The character never stands inside a wall or prop.
