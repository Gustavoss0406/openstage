---
name: survival-needs
description: Staying alive over time: hunger, thirst, temperature, fatigue, health recovery, status effects (poison, bleeding, sickness), day and night cycles, weather, and the HUD that shows them. For survival games on islands, in the wild, in zombie worlds or in space.
metadata:
  openstage-category: survival
  openstage-related: gathering-crafting, base-building, inventory, damage-and-health
---

# Survival needs, day and night

## Use when
- The player must eat, drink, keep warm, rest, or survive the night: survival, survival-horror, colony and castaway games.

## How it fits together
```
needs { hunger, thirst, temperature, energy } drain over time and by activity
  → thresholds → effects (slower, no sprint, health drain) → actions restore them (eat, drink, fire, sleep)
time of day → light, temperature, danger (more enemies at night) → shelter matters
```
- Needs are numbers 0 to 100 in one object, updated on a fixed tick (every 0.5 to 1 s), not every frame.

## Build it
- Drain rates by game length: with 10-minute days, hunger empties in about 2 in-game days (~20 min), thirst in about 1 day (~10 min), energy in 1.5 days. Activity multiplies drain (sprinting ×2 hunger and thirst).
- Thresholds: under 30 a warning (HUD icon pulses, a sound); under 10 effects (no sprint, slower, blurred edges); at 0 health drains 1 per second. Never kill instantly from a need.
- Temperature: environment temperature by time, weather, biome and shelter; the body drifts toward it; fire within 4 m and clothing raise it. Cold slows and drains energy; heat drains thirst.
- Restore: food items restore hunger (and some thirst), raw meat may cause sickness (a status effect) unless cooked; water from clean sources or boiled; sleeping (only when safe or in shelter) restores energy and passes time.
- Status effects as a list `{ id, remaining, perSecond }`: bleeding (health drain until bandaged), poison, sickness (drains, blocks regeneration). Shown as icons with timers.
- Day and night: a clock (10 to 20 real minutes a day). The sun's direction and colour, the hemisphere light, the fog and the sky follow it (dawn orange, noon white, dusk red, night deep blue with dim moonlight — never pitch black: the player must still see their surroundings at 15 to 25% brightness). Night spawns more or stronger enemies.
- Weather: clear, rain, storm, snow as states lasting minutes; rain lowers temperature and fills water containers; particles and a sound loop for each.

## HUD
- Four small bars or radial icons bottom-left (food, water, temperature, energy), each with its icon; a clock or sun/moon indicator; status effect icons with remaining time.

## In this runtime
- Saves through the SDK (`omg sdk setup`, `game.storage`) keep needs, inventory, time and the world between sessions.
- Tune drain rates in `params.json`; players differ in how hard they want it.

## Common mistakes
- Needs draining every frame by a constant: frame-rate dependent and too fast.
- Night so dark nothing is visible: players quit instead of being scared.
- Needs without ways to restore them early on: death spiral in the first minutes.

## Playtest check
- Report `needs: { hunger, thirst, temperature, energy }`, `time: { day, hour }`, `status: [...]`.
- `omg play --step "wait 5000"`: needs fall by the expected amount; steps that eat or drink raise them.

## Visual check
- The needs HUD is visible and readable, icons recognisable.
- At night the scene is darker and bluer but the ground and nearby things are still visible.
