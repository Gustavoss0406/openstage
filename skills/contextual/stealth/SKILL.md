---
name: stealth
description: Sneaking past guards: vision cones with light and distance, noise from movement, suspicion meters, hiding spots, distractions, alarms, and readable feedback of being seen. For stealth games, infiltration levels and horror games where the player hides.
metadata:
  openstage-category: ai
  openstage-requires: enemy-ai
  openstage-related: horror-atmosphere, pathfinding
---

# Stealth

## Use when
- The player avoids being seen or heard: infiltration, guards, hiding from a monster.

## Build it
- Visibility of the player 0 to 1: base by stance (standing 1, crouched 0.5, prone 0.3), times light at their position (lit 1, shadow 0.35; light volumes or distance to lights), times movement (still 0.6, walking 1, running 1.4).
- A guard's detection: within its cone (90° to 110°) and range (10 to 18 m, shorter in the dark), ray not blocked: suspicion rises at `visibility * (1 - distance / range) * rate` (rate so a lit, standing player near is seen in 0.5 s, a crouched one in shadow at range in 3+ s); falls slowly when unseen.
- Suspicion stages: 0 to 0.5 curious (turns to look), 0.5 to 1 searching (walks to the last seen place), 1 alerted (chase, calls others within 20 m). A "?" then "!" over the guard's head shows each stage.
- Noise: footsteps emit noise radius by speed and surface (metal louder); thrown objects make noise where they land (distraction); guards investigate the loudest recent noise.
- Hiding spots (lockers, tall grass, under tables): entering makes visibility 0 unless a guard saw the player enter.
- Alarm: once raised, more guards, searching for 60 s, then return to normal with higher base suspicion.
- Takedowns from behind (if the design wants them): only when the guard's suspicion is below 0.5 and the player is behind them within 1.2 m.

## Feedback
- Draw guard vision cones on the ground in top-down games (a translucent fan, red when alerted); in 3D first or third person, a suspicion indicator at the screen's edge pointing to the guard.
- A visibility meter for the player (eye icon) in the HUD.

## Common mistakes
- Instant detection at any distance: stealth is impossible.
- No feedback: the player can't tell why they were caught.
- Guards forgetting instantly: breaking line of sight is a free reset.

## Playtest check
- Report `player: { visibility, hidden }`, `guards: [{ state, suspicion }]`, `alarm`.
- Steps that cross a guard's view crouched in shadow and standing in light: suspicion rises slower in the first case.

## Visual check
- Guards show their awareness ("?" / "!" or a meter); vision cones, if drawn, match where guards face.
- Shadows and hiding spots look different from lit, open areas.
