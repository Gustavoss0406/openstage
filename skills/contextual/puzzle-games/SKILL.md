---
name: puzzle-games
description: Puzzle games that are fair and satisfying: grid state and rules separate from drawing, move validation, undo and restart, win checks, a solver that proves each level solvable, hints, level progression that teaches one idea at a time, and match-3, sokoban, sliding and logic puzzles. For puzzle and puzzle-platformer games.
metadata:
  openstage-category: genre
  openstage-related: physics-objects, tilemaps-2d
---

# Puzzle games

## Use when
- Solving is the game: sokoban, match-3, sliding blocks, logic grids, physics puzzles, puzzle rooms in adventures.

## How it fits together
```
level data → state (plain object: grid, positions) → move(state, input) → new state or rejected
history stack (undo) · win(state) · draw(state) with animations between states
```
- Rules are pure functions on state, so undo is popping the history, and a solver can run on the same rules.

## Build it
- Undo (Z / a button) and restart (R) always available, instant; undo is unlimited.
- Validate moves before animating; rejected moves bump with a small shake and sound.
- Win check after every move; a short celebration, then the next level.
- Solvability: run a breadth-first solver on each level in development (state hashing, depth limit) and keep the minimum moves; ship only solvable levels. Show "par" if the game wants it.
- Match-3: an 8×8 grid of 5 to 6 types; swap adjacent tiles; only swaps that make a match of 3+ are allowed; clear, drop, refill from above, cascade; ensure the board always has a possible move (reshuffle if none); special pieces for 4 and 5 matches.
- Sokoban-like: crates pushed, never pulled; detect simple deadlocks (a crate in a non-goal corner) and offer undo.
- Teaching: each new mechanic first in a level where it is the only thing to do, then combined with earlier ones; 15 to 30 levels with difficulty rising in waves (hard, then a breather).
- Hints: after 60 s without progress, offer a hint (the solver's next move from the current state).

## Common mistakes
- Game state stored in sprites: undo and solving become impossible.
- Unsolvable levels from hand edits.
- Animations blocking input for too long: fast players wait.

## Playtest check
- Report `level`, `moves`, `solved`, and the board as plain data.
- The level's solution played as steps (`--step "press ArrowRight" ...`): solved becomes true; a wrong move doesn't solve it.

## Visual check
- The board is fully visible and centred; pieces are distinguishable by shape and colour (not colour alone).
- Moves and undo/restart controls are visible.
