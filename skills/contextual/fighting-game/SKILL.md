---
name: fighting-game
description: One-on-one fighting games: frame data (startup, active, recovery, advantage), hitboxes and hurtboxes per frame, input buffer and special move motions, blocking high and low, combos, juggles and hitstun, meters, rounds and timer, and a training mode. For 2D and 3D fighters and arena brawlers.
metadata:
  openstage-category: combat
  openstage-requires: melee-combat
  openstage-related: character-animation-3d, sprite-animation-2d, multiplayer-rooms
---

# Fighting games

## Use when
- Two fighters face off in rounds: Street Fighter-likes, platform fighters, 3D duels.

## Build it
- Run the game at a fixed 60 updates a second and count everything in frames: moves are data `{ startup, active, recovery, damage, hitstun, blockstun, hitboxes: per frame, cancels }`.
- Hitboxes and hurtboxes change per frame of a move (rectangles relative to the fighter, mirrored by facing); a hit when an active hitbox overlaps a hurtbox; one hit per move per opponent unless multi-hit.
- Advantage: a move is "plus" if the attacker recovers before the defender leaves blockstun; design light moves slightly plus on block, heavy moves minus.
- Input: an input buffer of the last 20 frames; special moves read motions (down, down-forward, forward + punch = quarter circle) leniently (allow a few frames between parts); a buffer window of 4 to 8 frames for links.
- Blocking: holding back blocks high and mid; holding down-back blocks low and mid; overheads must be blocked standing.
- Combos: hitstun long enough to link or cancel into the next move; damage scaling per hit in a combo (−10% each, floor 30%); juggles allowed with limits.
- Rounds: two of three, 99-second timer, health bars with a delayed red part, a super meter filled by dealing and taking damage.
- Facing: fighters always face each other (switch when they cross), pushboxes keep them from overlapping.
- A training mode: dummy settings, frame data display, inputs shown.
- Versus a friend: local on one keyboard (two key sets) or online with the SDK's rooms (lockstep fits fighting games; see multiplayer-rooms).

## Common mistakes
- Timing in seconds with variable frames: moves behave differently on different machines.
- One hitbox for the whole move: hits from frames where the limb isn't out.
- Strict motion inputs: specials can't be done on a keyboard.

## Playtest check
- Report `p1/p2: { health, state, frame, meter }`, `round`, `timer`.
- Steps that attack the dummy: its health drops, its state shows hitstun; blocking steps show blockstun with less damage.

## Visual check
- Fighters face each other on the same ground line; hits connect where limbs touch.
- Health bars, timer and round markers are readable at the top.
