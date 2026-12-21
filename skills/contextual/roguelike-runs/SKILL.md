---
name: roguelike-runs
description: Run-based games: a run from start to death or victory, procedurally varied floors, choices of upgrades between rooms or floors, permanent death with meta-progression between runs, item synergies, survivor-style auto-attack hordes, and run summaries. For roguelikes, roguelites, survivors-likes and dungeon runs.
metadata:
  openstage-category: genre
  openstage-requires: procedural-generation
  openstage-related: rpg-progression, enemy-ai, damage-and-health
---

# Roguelike and roguelite runs

## Use when
- The game is played in runs that end in death or victory and start over: roguelikes, roguelites, Vampire Survivors-likes, deckbuilding dungeon runs.

## How it fits together
```
meta (kept between runs: unlocks, currency, records) → run (seed, floor, player build, items) → floors / rooms
death or win → summary (time, kills, floor, build) → meta rewards → new run
```
- Run state and meta state are separate objects, saved separately (meta with the SDK's storage).

## Build it
- Floors: generated per run from the seed (procedural-generation); 3 to 5 floors with a boss at the end of each; each floor a little harder and with a new enemy type.
- Upgrades: after each room or level-up, choose 1 of 3 offered (weighted by rarity, no duplicates of maxed ones, at least one that fits the current build). Show what each changes in numbers.
- Synergies: items with tags (fire, speed, projectile) and some that scale with a tag count; that is what makes builds.
- Survivors-likes: the player moves only, weapons fire on their own on timers; enemies spawn in rings just outside the screen in growing waves; XP gems drop and are pulled in within a radius; level-ups pause and offer choices; a run lasts 10 to 20 minutes; pool enemies and projectiles (hundreds at once), spatial hashing for collisions.
- Permadeath with fairness: deaths must be readable (what hit you), and runs start fast (in under 5 s).
- Meta-progression: currency from runs buys permanent unlocks (new items in the pool, characters, small stat boosts); keep power gains small so skill matters.
- Summary screen: time, floor reached, kills, damage dealt, the build's items, new unlocks.

## Common mistakes
- Upgrades that are only +5% stats: no interesting choices.
- Meta-progression doing all the work: runs feel the same.
- Creating and destroying hundreds of objects per second: stutter; pool them.

## Playtest check
- Report `run: { seed, floor, time, level, kills, items: [...] }`, `meta: { currency }`, `state: "playing" | "choosing" | "dead" | "won"`.
- `omg play --step "wait 8000" --step shot`: time passes, enemies spawn, kills rise (auto-attack games); a level-up shows a choice.

## Visual check
- Upgrade choices show three cards with icons and readable effects.
- Hundreds of enemies on screen keep the frame rate (the report's fps) and stay readable against the ground.
