---
name: rpg-progression
description: Characters that grow: attributes and derived stats, experience and level curves, skill trees, classes, abilities with cooldowns and costs, buffs and debuffs, equipment stats, loot tables with rarity, gold and shops, and saving progress. For RPGs, action RPGs, roguelites and looters.
metadata:
  openstage-category: rpg
  openstage-related: inventory, quests-and-dialogue, turn-based-combat, damage-and-health
---

# RPG progression and loot

## Use when
- The player levels up, gains stats, unlocks abilities, finds and buys better gear.

## How it fits together
```
base attributes (STR, DEX, INT, VIT …) + equipment + buffs ──> derived stats (health, damage, crit, speed …)
XP from kills and quests ──> levels ──> attribute points, skill points ──> skill tree unlocks abilities
loot tables ──> items with rarity and affixes ──> inventory / equipment
```
- Stats are computed, not stored: `derive(base, equipment, buffs)` whenever any of them change. Modifiers: flat adds first, then percent multipliers, then caps.

## Build it
- XP to the next level: `round(100 * level ^ 1.5)` (or a table); enemies give XP scaled to their level; quests give a lot. Level-ups: a visible moment (light, sound, "Level 5!"), full heal, points to spend.
- Skill tree: nodes `{ id, requires: [...], cost, effect }`; shown as a graph with locked, available and owned states; a respec option.
- Classes: different base attributes, starting abilities and tree branches.
- Abilities: `{ cost (mana or stamina), cooldown, cast time, range, effect }`; cooldowns shown on the ability bar as a sweeping overlay with seconds.
- Buffs and debuffs: `{ id, stat, value, duration, stacks }`, icons with remaining time; reapplying refreshes or stacks as defined.
- Loot tables: weighted lists per enemy or chest `[{ item, weight }, { "nothing", weight }]`; rarity tiers (common 70%, uncommon 20%, rare 8%, epic 2%) with colours (grey, green, blue, purple); rarer items get more affixes (`+12% fire damage`) rolled from affix tables with ranges.
- Gold and shops: prices from item value and rarity; selling at 25 to 50% of buying.
- Balance: a player at level n with level-appropriate gear kills a same-level normal enemy in 3 to 5 hits and survives 6 to 10 of its hits; write these targets in GAME_PLAN.md and tune `params.json` until playtests show them.

## In this runtime
- Save the character (level, XP, attributes, tree, inventory) with the SDK's storage (`omg sdk setup`).

## Common mistakes
- Stats stored and changed in place: equipment removal leaves bonuses behind.
- Exponential growth with no caps: level 20 one-shots everything.
- Loot always the same: no reason to explore.

## Playtest check
- Report `player: { level, xp, xpNext, stats: {...} }`, `abilities: [{ id, cooldown }]`.
- Steps that defeat an enemy: xp increases; enough XP raises the level and stats.

## Visual check
- Level, XP bar and health are shown; item names use their rarity colour.
- Ability bar shows icons and cooldown overlays.
