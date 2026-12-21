---
name: enemy-ai
description: Enemies and NPCs that behave: state machines (idle, patrol, alert, chase, attack, flee), perception by sight and sound, attack telegraphs and cooldowns, zombies and hordes, ranged vs melee enemies, companions that follow and help, and difficulty tuning. For any game with enemies, creatures or AI characters.
metadata:
  openstage-category: ai
  openstage-requires: damage-and-health
  openstage-related: pathfinding, stealth, boss-fights, melee-combat, ranged-weapons
---

# Enemy and NPC behaviour

## Use when
- Anything acts on its own against or with the player: enemies, monsters, zombies, guards, animals, companions.

## How it fits together
```
perceive (sight, sound, damage) → memory (last seen position, alert level) → decide (state machine) → act (move via
pathfinding or steering, attack with telegraph) → animate
```
- A finite state machine per enemy type, with states as objects `{ enter, update(dt), exit }`, transitions in `update`. For more complex agents, a small behaviour tree (selector / sequence nodes) evaluated 5 to 10 times a second.
- Think at 5 to 10 Hz, move every frame: decisions on a timer (staggered per enemy), steering and animation each frame.

## Build it
- States: idle (wait 1 to 3 s), patrol (between points), alert (turn to a noise, walk to it), chase (path to the player), attack (in range: telegraph, strike, cooldown), flee (low health, some types), return (lost the player for 5 s: back to patrol), dead.
- Perception: sight = within range (12 to 20 m / 400 to 600 px), within a cone (100° to 120°), and a ray to the player's head not blocked. Hearing = events with a radius (gunshot 30 m, running 6 m, walking 2 m) reaching the enemy. Being hit always alerts.
- Attack telegraph: 0.3 to 0.8 s windup with a visible tell (a pose, a flash, a sound) before the hit; then a cooldown of 1 to 2 s. Never hit with no warning.
- Spacing: melee enemies stop at their reach and circle; at most 2 or 3 attack the player at once (an "attack token" the others wait for). Ranged enemies keep 8 to 15 m away and seek cover or line of sight.
- Zombies: slow (1.5 to 2.5 m/s), sight short, hearing strong, always chase once alerted, grab and bite at close range; hordes: many with simple steering (seek + separation), staggered thinking, a few fast variants; spawn out of sight.
- Companions: follow at 2 to 4 m behind and to the side, teleport if more than 30 m away or stuck for 3 s, attack what attacks the player, never block doorways (step aside when the player is near and moving toward them).
- Difficulty: scale reaction time (0.2 to 0.8 s), aim error, damage and attack tokens, not health alone.

## In this runtime
- Characters and creatures from the libraries (`omg assets search "zombie"`, KayKit skeletons are rigged); prepared humanoids have attack, hurt, die clips.
- Movement around walls: pathfinding (grid A*); steering for crowds.

## Common mistakes
- Enemies that always know where the player is: no stealth, no surprise, no fairness.
- All enemies thinking every frame: slow with many enemies.
- Attacks without telegraph or cooldown: unfair, unreadable damage.
- Enemies walking into walls in a straight line to the player.

## Playtest check
- Report `enemies: [{ id, state, health, x, y(, z) }]` (or counts per state).
- Steps that walk the player into an enemy's view, then away: its state goes patrol → chase (→ attack in range) → return after losing the player.

## Visual check
- Enemies face where they move or attack; an attack shows a windup before it lands.
- Enemies don't stand inside walls or each other; groups spread around the player instead of stacking.
