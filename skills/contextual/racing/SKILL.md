---
name: racing
description: Races: tracks as splines with checkpoints in order, laps and timing, positions, countdown, AI racers following a racing line with rubber-banding, wrong-way detection, respawn on the track, ghost replays and boosts. For racing and kart games on foot or in vehicles.
metadata:
  openstage-category: vehicles
  openstage-requires: vehicles
  openstage-related: multiplayer-rooms
---

# Racing

## Use when
- Players or vehicles race on a course for laps or time.

## Build it
- Track: a closed spline (Catmull-Rom through 20 to 60 points, `THREE.CatmullRomCurve3` in 3D). It gives the road (extrude or place road pieces along it), the racing line, progress, and respawn points.
- Progress: for each racer, the parameter t of the nearest point on the spline (search near last t). Race order = (lap, t) descending.
- Checkpoints: gates every 1/8 to 1/16 of the track, passed in order; a lap counts only after all checkpoints, so cutting across doesn't count. Wrong way: moving with negative dt over the spline for 2 s shows "Wrong way".
- Start: grid positions behind the line, 3-2-1-GO countdown (inputs blocked until GO), a timer per lap, best lap kept (saves through the SDK if wanted).
- AI racers: steer toward a point 10 to 20 m ahead on the racing line (offset per racer so they don't stack), brake before sharp curves (curvature from the spline ahead), avoid the car in front by shifting the offset. Rubber-banding: up to ±10% top speed depending on distance to the player, so races stay close but beatable.
- Respawn: off the track or stuck for 3 s → place back on the spline at the last checkpoint, facing forward, speed 0, a short invulnerability blink.
- Boosts and pickups on the track for kart games: boost pads (+40% top speed for 1.5 s), items in boxes respawning after 5 s.
- HUD: position (2/6), lap (2/3), time, a minimap of the spline with dots.

## Common mistakes
- Laps counted by crossing the finish line alone: cutting the track or reversing over the line counts.
- AI on fixed paths ignoring others: AI cars drive through each other.
- No respawn: falling off the track ends the race.

## Playtest check
- Report `race: { lap, laps, position, checkpoint, time, finished }`.
- Holding throttle for a while: checkpoint increases in order; reversing over the line doesn't add a lap.

## Visual check
- The HUD shows position, lap and time readably; the track's edges and the way forward are clear.
- Racers drive on the road surface, not through barriers or each other.
