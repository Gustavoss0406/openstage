---
name: idle-incremental
description: Idle and incremental games: resources that grow automatically, generators with exponential costs, big number formatting, upgrades and multipliers, prestige resets, offline progress, and a tick loop independent of frames. For clicker, idle, incremental and tycoon-lite games.
metadata:
  openstage-category: genre
  openstage-related: management-sim, rpg-progression
---

# Idle and incremental games

## Use when
- Numbers grow by themselves and the player decides what to buy: clickers, idle games, incremental games.

## Build it
- State: resources, generators `{ id, owned, baseCost, costGrowth: 1.07 to 1.15, baseRate }`, upgrades, prestige currency. Rates computed from it: `rate = baseRate * owned * multipliers`.
- Tick: add `rate * dt` every frame using real elapsed time (`performance.now()`), not a fixed amount per frame.
- Costs: `cost(n) = baseCost * growth^n`; "buy max" with the geometric series sum.
- Big numbers: beyond 1e15 use a mantissa-exponent pair or a small big-number helper; format 1,234 / 12.3K / 4.56M / 7.89B / then 1.23e15 or letter suffixes, consistently.
- Milestones: owning 25/50/100 of a generator doubles its output; new generators unlock when you can almost afford them (show them greyed before).
- Prestige: reset most progress for a currency giving a permanent multiplier (`prestige = floor(sqrt(totalEarned / 1e9))`), offered when it would at least double progress speed.
- Offline progress: save the time on leaving (SDK storage or localStorage), on return add `rate * min(elapsed, 8 h)` (perhaps at 50%) and show a "While you were away" summary.
- Clicking: early game clicks matter, later they scale with production (1% of rate per click).
- UI: the main number large at the top, rate per second under it, generator rows with owned, cost (red if unaffordable) and a buy button; satisfying feedback on buys (pop, sound).

## Common mistakes
- Fixed per-frame increments: progress depends on frame rate and stops in background tabs.
- Linear costs: no decisions, the game is over in minutes.
- Float precision past 1e308: numbers become Infinity.

## Playtest check
- Report `resources`, `rate`, `generators: [{ id, owned, cost }]`.
- `omg play --step "click text=Buy" --step "wait 3000"`: owned increases, resources grow by about rate × 3.

## Visual check
- Numbers are formatted (no 1.2345678e+21 or long digit strings), readable, and update.
- Buy buttons show cost and are visibly disabled when unaffordable.
