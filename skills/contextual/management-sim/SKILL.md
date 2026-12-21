---
name: management-sim
description: Management and tycoon simulations: an economy ticking over time, production chains from raw to finished goods, workers and logistics, prices, demand and upkeep, city zones and services, buildings with upgrades, graphs and dashboards, and time speed controls. For tycoon, city builder, factory, farm and restaurant management games.
metadata:
  openstage-category: building
  openstage-related: base-building, isometric-view, idle-incremental
---

# Management simulation

## Use when
- The player runs something: a city, a factory, a park, a restaurant, a farm business.

## How it fits together
```
simulation tick (1 to 4 per in-game hour) → production (inputs → outputs per building), logistics (move goods),
  demand (customers, citizens), money (income − upkeep) → statistics history → UI dashboards
rendering and input never change the simulation directly; they send commands (build, hire, set price)
```
- The simulation is plain data and runs on its own tick, independent of frames: it can run faster (speed 1×, 2×, 4×) and be saved and loaded as JSON.

## Build it
- Production chains: recipes per building `{ inputs: { wheat: 2 }, outputs: { flour: 1 }, seconds: 10, workers: 2 }`; a building with missing inputs or workers shows an icon (no input, no worker, storage full).
- Logistics: goods move from producers to consumers along roads (paths) by carriers or conveyors with capacity; show what is carried.
- Demand and prices: customers arrive at a rate driven by attractiveness (prices, quality, reputation); a higher price earns more per sale but fewer customers; feedback in thoughts or reviews ("Too expensive!").
- City services: buildings cover a radius (water, power, safety); zones grow when served; unhappiness has causes the UI can show.
- Money: income and upkeep per tick, a running balance; bankruptcy below a limit for some days → lose; loans optional.
- Statistics: keep the last N ticks of money, population, production; draw graphs in an HTML panel; tooltips over buildings with their numbers.
- Time controls: pause, 1×, 2×, 4× buttons and Space for pause.
- Goals: objectives (reach 1000 citizens, earn $50k in a year) shown in a panel, giving the game an end.

## Common mistakes
- Simulation inside the render loop: speed controls and saves become impossible, and results depend on frame rate.
- Problems with no visible cause: players can't fix what they can't see.
- Money only going up: no decisions.

## Playtest check
- Report `money`, `day`, `production: {...}`, `population` or customers, `speed`.
- Steps that place a producer and wait: its output count rises; at 2× speed it rises about twice as fast.

## Visual check
- Buildings show their state icons when blocked; the money and date are shown.
- Graph and stats panels are readable and not overlapping the play area.
