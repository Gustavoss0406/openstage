---
name: card-games
description: Card games and deckbuilders: deck, hand, draw and discard piles, card data with costs and effects as data, energy per turn, targeting, an effect stack, enemy intents, building the deck between fights, card layout and animation, and solitaire-like rules. For deckbuilders (Slay the Spire-like), TCG-style duels and classic card games.
metadata:
  openstage-category: genre
  openstage-related: turn-based-combat, roguelike-runs
---

# Card games and deckbuilders

## Use when
- Cards are played from a hand: deckbuilders, duels, solitaire, poker-like games.

## How it fits together
```
card defs: { id, name, cost, type, target, effects: [{ do: "damage", amount: 6 }, { do: "draw", amount: 1 }], art }
piles: draw, hand, discard, exhaust; turn: draw N → play cards (spend energy) → end turn → enemy acts → discard hand
effects resolved in order through one resolver (damage, block, draw, status, …)
```
- Effects are data interpreted by one resolver: a new card is a new row, not new code.

## Build it
- Turn: draw 5, energy 3 refills; drawing from an empty draw pile shuffles the discard into it (seeded shuffle, Fisher–Yates).
- Playing: drag a card up onto a target (or out of the hand for untargeted), or click then click a target; invalid targets dim; not enough energy → the card shakes.
- Enemy intents: each enemy shows what it will do next turn (an icon and a number: attack 12, block, buff), so turns are decisions.
- Block absorbs damage and clears at the start of your turn; statuses (vulnerable ×1.5 damage taken, weak ×0.75 dealt) count down per turn.
- Between fights: choose 1 of 3 cards to add, or skip; remove and upgrade cards at events; the deck stays 10 to 30 cards.
- Layout: the hand fanned at the bottom (cards 140 to 180 px wide on desktop, overlapping with a rotation of a few degrees each), the hovered card rises and enlarges; piles with counts in the corners; card text short with keywords highlighted and explained on hover.
- Card art: pictures from the libraries or drawn from 3D models; one frame style for all cards; cost in a gem at the top left.
- Classic games (solitaire, poker): rules as pure functions on the piles' state; legal-move highlighting; undo where the game allows.

## Common mistakes
- Effects coded per card: dozens of special cases and bugs.
- Unreadable card text at small size: keep it short and large.
- Hidden enemy intentions: turns become guessing.

## Playtest check
- Report `piles: { draw, hand, discard }` (counts and hand ids), `energy`, `player: { hp, block }`, `enemies: [{ hp, intent }]`.
- Steps that play a card on the enemy and end the turn: energy drops, enemy hp drops, the hand is discarded and redrawn.

## Visual check
- The hand is readable: card names, costs and text visible, cards not cut off at the screen's edge.
- Enemy intents show above enemies; piles show their counts.
