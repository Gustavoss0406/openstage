---
name: gathering-crafting
description: Collecting resources and making things: resource nodes (trees, rocks, plants) with tools and respawn, drops, crafting recipes and stations, cooking, farming plots, durability and repair, and the crafting menu. For survival, sandbox, farming and RPG crafting.
metadata:
  openstage-category: survival
  openstage-requires: inventory
  openstage-related: survival-needs, base-building
---

# Gathering and crafting

## Use when
- The player chops, mines, picks, fishes or farms resources and turns them into items.

## How it fits together
```
node { type, health, tool, drops, respawn } --hit with tool--> drops into inventory
recipes { id, inputs: { wood: 4, stone: 2 }, output, station?, time } --craft--> item into inventory
items { id, stack, durability?, use } (inventory)
```
- Items, nodes and recipes are data tables: adding an axe is adding rows.

## Build it
- Nodes: trees, rocks, bushes from the libraries (`omg assets search "low poly tree"`), each with hits to break (3 to 6), a required tool tier, drops (wood 2 to 4), and a respawn time (2 to 5 minutes) or none. Each hit: a shake, particles, a sound, a small drop; breaking: the node falls or crumbles and leaves a stump.
- Interaction: aim at a node within 2.5 m and press E (or tap), or hold to keep gathering; the prompt shows what it gives.
- Tools: tiers (hand, stone, iron) multiply gather speed; durability decreases per use; broken tools stop working; repair with materials.
- Crafting menu: lists recipes with their inputs (owned/needed counts, red when short), grouped by station; craftable ones first. Crafting takes 0.5 to 3 s with a progress bar and can be queued.
- Stations: a workbench, a furnace, a campfire: recipes needing them are available within 3 m of one.
- Cooking: raw → cooked on a fire after a few seconds; burnt if left too long.
- Farming: a plot accepts a seed; growth stages by time (e.g. 3 stages over 5 minutes), watered plots grow faster; harvest gives produce and seeds.
- Progression: recipes unlock as new materials are found (finding iron reveals iron recipes) so the menu doesn't overwhelm at the start.

## Common mistakes
- Resources that appear in the inventory with no feedback at the node.
- Recipes listed without what is missing.
- Unlimited nodes that never deplete, or depleted forever with no respawn: no pacing either way.

## Playtest check
- Report `inventory` counts, `nodes` remaining, `crafted` list.
- Steps that hit a tree several times and open the menu to craft: wood rises, then the crafted item appears and inputs drop.

## Visual check
- Nodes react to hits (shake, particles) and change when depleted (stump, rubble).
- The crafting menu shows recipes with icons and counts, readable, not cut off.
