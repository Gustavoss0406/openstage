---
name: turn-based-combat
description: Turn-based battles: turn order by initiative or speed, action menus (attack, skill, item, defend, flee), targeting, damage formulas with variance and elements, status effects, enemy AI choices, party management, and battle animations and feedback. For JRPG battles, tactics-lite and card-free turn-based fights.
metadata:
  openstage-category: rpg
  openstage-requires: damage-and-health
  openstage-related: rpg-progression, turn-based-tactics, card-games
---

# Turn-based combat

## Use when
- Battles happen in turns, chosen from menus: JRPG-style battles, monster battlers, turn-based dungeon fights.

## How it fits together
```
battle state: { allies[], enemies[], order[], turn, phase: "choose" | "animate" | "resolve" | "won" | "lost" }
each turn: actor = order[turn] → choose action (player menu or AI) → target → animate → resolve effects → check end
```
- The battle logic runs on data and waits for animations through promises; it never depends on frames.

## Build it
- Turn order: sort by speed each round (ties random), or an ATB-like timeline where each actor's next turn comes after `100 / speed`; show upcoming turns as portraits.
- Actions: Attack, Skills (cost MP), Items, Defend (halve damage until next turn), Flee (chance by speed).
- Damage: `max(1, (attack * power / 100) - defense / 2) * random(0.9, 1.1) * elementMultiplier * (crit ? 1.5 : 1)`; elements with weaknesses (×2) and resistances (×0.5) shown on hit ("Weak!").
- Status effects: poison (5% max HP per turn), sleep (skip turns, broken by damage), stun (skip one), buffs ±25% to a stat for 3 turns.
- Enemy AI: weighted choices by situation (heal under 30% HP, use a strong skill when the player is weak to it, target the lowest-HP ally sometimes).
- Feedback: the actor steps forward or plays its attack clip, the target flashes and shows the number, a sound per hit; a short wait between turns (0.3 s) so the flow reads.
- End: all enemies at 0 → rewards screen (XP, gold, items); all allies at 0 → lose screen with retry.

## Common mistakes
- Logic driven by animation callbacks scattered everywhere: turns skip or repeat.
- Instant resolution with no animation: nothing to watch.
- Menus that need the mouse only: keyboard and touch too.

## Playtest check
- Report `battle: { phase, turn, actor, allies: [{ hp }], enemies: [{ hp }] }`.
- `omg play --step "press Enter" --step "press Enter" --step "wait 1500" --step shot`: an attack is chosen, enemy hp drops, the turn passes.

## Visual check
- Allies and enemies face each other, with HP bars or numbers; the active actor is highlighted.
- The action menu is readable and doesn't cover the combatants.
