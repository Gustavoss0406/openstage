---
name: boss-fights
description: Boss encounters: phases by health, telegraphed attack patterns with openings, arenas, health bars, adds, enrage timers, and checkpoints before the fight. For action, platformer, shooter and soulslike bosses.
metadata:
  openstage-category: combat
  openstage-requires: enemy-ai, damage-and-health
  openstage-related: melee-combat, ranged-weapons, camera-effects
---

# Boss fights

## Use when
- A big enemy ends a level or the game.

## Build it
- An arena the player can't leave during the fight (doors close), with room to dodge and nothing to get stuck on.
- Phases at health thresholds (100–66%, 66–33%, 33–0%): each adds or changes attacks, speeds up by 10 to 20%; a short invulnerable transition (1 to 2 s) with a roar, a shake and a pose.
- An attack pattern list per phase, chosen in order with some randomness, never the same attack three times in a row. Each attack: telegraph (0.6 to 1.2 s, bigger than normal enemies'), strike, recovery (the opening: 1 to 2 s where the boss takes extra damage).
- Readable tells: a glow, a wind-up pose, a ground marker where the strike will land (red circle or line, filling up).
- A boss health bar at the top centre (HTML): name, a bar with phase ticks.
- Adds (minions) only in later phases, few, and killable quickly.
- Death: a slow-motion moment (time scale 0.3 for 1 s), a big effect, then the reward and the win.
- Checkpoint right before the arena; retry is fast (under 5 s back into the fight).

## In this runtime
- A boss is a big model from the libraries (a larger skeleton, a dragon, a mech) scaled up with `omg model edit --height`; its attacks are the clips it has, plus effects.

## Common mistakes
- A boss that is a normal enemy with more health: long, boring.
- Attacks with no tell or no opening: the fight is luck.
- No checkpoint: a loss sends the player through the level again.

## Playtest check
- Report `boss: { health, maxHealth, phase, attack, state }`.
- Steps that damage the boss past a threshold (a debug or fast setting in the playtest if needed): phase increases.

## Visual check
- The boss health bar is visible during the fight and matches the boss's health.
- Before each big attack a tell is visible (pose, glow or ground marker).
