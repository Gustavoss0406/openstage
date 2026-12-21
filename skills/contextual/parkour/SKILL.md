---
name: parkour
description: Free running: wall running, wall jumps, climbing and ledge grabs, mantling and vaulting over obstacles, sliding, and chaining moves with momentum across rooftops. For games about running along walls, climbing buildings, jumping between roofs or acrobatic movement.
metadata:
  openstage-category: movement
  openstage-requires: character-controller-3d
  openstage-related: third-person-camera, first-person-camera, character-animation-3d, grapple-and-ropes
  openstage-engines: three
---

# Parkour

## Use when
- Moving through the world is the game: running along walls, climbing facades, jumping between rooftops, vaulting, sliding under things, chaining moves for speed.

## How it fits together
```
grounded ─┬─ slide (sprint + crouch)            ─┐
          ├─ vault / mantle (obstacle ahead)      │  each move: entry test → locked motion (position driven
airborne ─┼─ wall run (wall at side, fast enough) ├─ by code along a path) → exit with a velocity
          ├─ wall jump (wall touched, jump)       │
          └─ ledge grab → climb up / shimmy / drop ┘
```
- Each move is a state with an entry test (raycasts), a duration or condition, and an exit velocity that keeps momentum. Moves chain: the exit of one can enter the next.
- Level geometry must be made for it: wall-runnable walls, ledges at grab height, gaps sized to the jump. Mark them (names or a tag) so tests can find them.

## Build it
- Detection rays from the body: forward at knee (0.4 m), chest (1.2 m) and head (1.8 m) heights, 0.6 to 0.8 m long; sideways at chest height for walls; downward from above a ledge to find its top.
- Vault: knee ray hits, chest ray doesn't, obstacle top ≤ 1.1 m above feet, running: move over it along an arc in 0.35 s, keep speed.
- Mantle: chest hits, head doesn't, a top found ≤ 1.8 m: pull up onto it in 0.5 s.
- Ledge grab: airborne, falling, head ray misses and chest hits a top within reach (hands at 2.0 to 2.2 m): stop, hang with hands on the edge (body 0.2 m from the wall), then climb up (jump), shimmy along the edge (left/right at 1 m/s), or drop (crouch).
- Wall run: airborne, a wall within 0.7 m at the side, horizontal speed ≥ 5 m/s, the wall roughly parallel to the motion: gravity drops to 20% and vertical speed starts slightly up; run along the wall for up to 1.2 s; jump leaves at 45° away from the wall with 7 m/s. Camera tilts 8° away from the wall (first person).
- Wall jump: touching a wall in the air and pressing jump: velocity = wall normal × 6 + up × 7; block another wall jump on the same wall for 0.3 s.
- Slide: sprinting and crouch: lower body to 1 m, keep speed decaying at 4 m/s², faster downhill; ends below 2 m/s or when released and there is room to stand.
- Rooftop gaps: a running jump at 7 m/s with 1.2 m height covers about 4 m; design gaps of 2.5 to 3.5 m so a run is needed but a mistake is clear.
- Momentum: moves keep at least 80% of entry speed; a perfect chain (entering the next move within 0.2 s) adds a little.
- Moves drive the position along a path (bezier or lerp) during their lock time; collision still applies at the end so no move ends inside geometry.

## In this runtime
- Characters: prepared ones have idle, walk, run, jump, and more clips can be taken from other prepared characters (`omg character animate`). There are no climb, vault or wall-run clips built in: search for animated characters that have them, or pose with what exists (jump for vault, a held pose for hanging) and say in GAME_PLAN.md which moves lack their own clip.
- Raycasts: three.js `Raycaster` against the level meshes array.

## Common mistakes
- Moves triggered without checking the space after: the character mantles into a ceiling.
- Wall run that ignores speed and angle: the character sticks to every wall.
- Hanging with the body inside the wall or hands in the air above the ledge.
- Moves that zero the speed: the flow is lost.

## Playtest check
- Report `player: { x, y, z, state: "run" | "wallrun" | "ledge" | "vault" | "mantle" | "slide" | "air", speed }`.
- Place a test wall and ledge near the start; `omg play --step "hold w+Shift 1200" --step "press Space" --step "wait 300" --step shot`: state passes through the expected moves (record the sequence in the state, e.g. `moves: ["vault", "wallrun"]`).
- `Physics:` reports nothing through walls during moves.

## Visual check
- During a wall run the character is beside the wall, feet on it or just off it, not inside it.
- Hanging from a ledge: hands on the edge, body against the wall below it.
- Vaults and mantles go over the obstacle, not through it; the character lands on top or beyond.
