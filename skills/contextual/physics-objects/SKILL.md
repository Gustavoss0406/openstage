---
name: physics-objects
description: Objects that react physically: pushable crates, picking up and throwing, stacking, rolling balls, breakables that shatter, doors and levers, buoyancy, simple ragdoll-like falls, and physics puzzles. Uses Phaser's Matter or Arcade in 2D and simple rigid bodies written for three.js in 3D.
metadata:
  openstage-category: physics
  openstage-related: character-controller-3d, puzzle-games, grapple-and-ropes
---

# Physics objects

## Use when
- The world reacts: crates to push, things to pick up and throw, balls that roll, walls and barrels that break, physics puzzles.

## In this runtime
- 2D: Phaser ships Arcade Physics (boxes and circles, no rotation, fast) and Matter.js (rotating bodies, stacking, constraints). A scene uses one: `physics: { default: "matter", matter: { gravity: { y: 1 } } }` for real stacking and tumbling, Arcade for platformers.
- 3D: no physics library is in the runtime. Write a small rigid-body step for what the game needs (spheres and boxes that don't rotate, or rotate visually), or keep objects kinematic and animate reactions. Don't add a physics engine from a CDN: assets live in the project, and the OpenStage Skill's checks flag remote code.

## Build it (3D, simple rigid bodies)
- Each body `{ position, velocity, radius or halfSize, mass, restitution (0.2 to 0.5), friction }`; fixed 60 Hz step: velocity += gravity·dt; position += velocity·dt; resolve against static boxes (push out along the least-penetration axis, reflect the normal component times restitution, damp the tangential by friction); body-body: spheres by distance, push apart by mass ratio.
- Sleep: a body slower than 0.05 m/s for 0.5 s stops updating until something touches it.
- Visual rotation for rolling balls: rotate around `cross(up, velocity)` by `distance / radius`.
- Push: the player's controller moving into a crate gives it the player's speed × 0.5 along the push direction if the crate is free to move (test its next position against solids).
- Pick up and throw: within 2 m and in front, the object attaches to a hold point in front of the camera or the hands (kinematic while held, collisions off with the player); throwing restores it as a body with velocity = aim × 10 m/s + player velocity.
- Breakables: health; at 0 replace the model by 4 to 8 chunks (pre-split pieces or small library rocks/planks) given outward velocities, which fade after 3 s; drop loot.
- Ragdoll-like deaths without a physics engine: play the die clip; for a tumble, give the whole model a velocity and angular velocity until it rests on the ground.
- Doors and levers: a hinge as a rotation animated toward open/closed, its collision box updated (or two boxes swapped) when it moves.

## Common mistakes
- Large time steps for physics: objects tunnel and stacks explode. Fixed small steps, capped substeps.
- Everything simulated always: dozens of resting crates cost time; sleep them.
- Held objects colliding with the player holding them: jitter and launches.

## Playtest check
- Report pushed or thrown objects' positions (`objects: [{ id, x, y, z, sleeping }]`) and list them in `__TIBUM_BODIES__` as moving.
- Steps that push a crate and throw an object: positions change, objects come to rest on the ground, `Physics:` says nothing went into the ground or through walls.

## Visual check
- Objects rest on surfaces: none floating, none half-sunk in the floor.
- Pushed crates move with the player; thrown objects fly along an arc and land.
