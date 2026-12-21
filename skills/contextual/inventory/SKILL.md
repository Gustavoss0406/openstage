---
name: inventory
description: Items held by the player: slots and stacks, weight limits, equipment slots, a hotbar, picking up and dropping, drag and drop UI, splitting stacks, item tooltips, chests and trading between containers, and saving. For survival, RPG, adventure and looter games.
metadata:
  openstage-category: rpg
  openstage-related: gathering-crafting, rpg-progression, survival-needs
---

# Inventory

## Use when
- The player carries items: survival, RPG, adventure, looters, crafting games.

## How it fits together
```
item definitions (table): { id, name, icon, stack: 1..99, weight, type, equipSlot?, use? }
inventory: slots[n] of { id, count, durability? } | null       hotbar = first 6 to 10 slots
equipment: { head, body, hands, weapon, offhand, … } of item ids
containers (chests) are inventories too; moving is the same operation between two inventories
```

## Build it
- One `add(id, count)` that fills existing stacks first, then empty slots, returning what didn't fit (left on the ground). `remove(id, count)`, `has(id, count)`, `move(from, to)` (swap, merge or split).
- Weight (if used): total weight over the limit slows the player (−30%) and blocks sprinting; shown as `12.4 / 30 kg`.
- Equipment slots accept only their type; equipping changes stats and the character's look (attach the item to its socket: `omg character attach … --socket rightHand / back / head`).
- Hotbar: number keys or a tap select; the selected item is held and used with the use key/click.
- Pickups: items on the ground glow and bob; walking over (or E near) picks up, with a toast "+3 Wood" and a sound. Dropping places the item in front.
- UI (HTML over the canvas): a grid of square slots (56 to 72 px) with the item's icon and count, a tooltip with name, description and stats, drag and drop with the mouse, tap to select and tap to move on touch. Open with I or Tab, close with Escape; the game pauses or not, decided once.
- Icons: pictures from the libraries (`omg assets search "sword icon" --kind icon` or `--kind picture`), or drawn from the item's 3D model (a still sprite with `omg model sprites`).

## In this runtime
- Saves: `omg sdk setup` then `game.storage` keeps the inventory and equipment.

## Common mistakes
- Items as UI elements only, with no data model: saving, trading and crafting can't work.
- Stacks that overflow silently: items lost.
- Inventory UI drawn into the canvas: unreadable text and no drag and drop.

## Playtest check
- Report `inventory: [{ id, count }]` (non-empty slots), `equipped`, `selected`.
- Steps that walk over a pickup and press a number key: the item appears, then is selected.

## Visual check
- Slots show icons with counts, readable; tooltips don't go off screen.
- The held or equipped item is visible on the character or in the first-person view.
