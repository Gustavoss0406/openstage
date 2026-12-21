---
name: sports-ball-games
description: Ball sports: ball physics with spin, bounce and friction, kicking, passing and shooting with aim assist, team AI positioning by roles, goalkeepers, fouls and rules, match flow (kickoff, half time, score), and arcade vs simulation feel. For football (soccer), basketball, hockey, golf, tennis and other ball games.
metadata:
  openstage-category: genre
  openstage-related: physics-objects, enemy-ai, camera-effects
---

# Ball sports

## Use when
- A ball and teams or players: football (soccer), basketball, hockey, tennis, golf, volleyball, arcade sports.

## Build it
- Ball: its own simple physics (physics-objects): gravity, bounce (restitution 0.5 to 0.8 by surface), rolling friction, air drag, optional spin (Magnus: a sideways acceleration ∝ cross(spin, velocity)). Ball as the most important object: a shadow under it always, a trail when fast.
- Control: the player controls one athlete at a time (the one nearest the ball when defending, switchable); possession when within 0.5 m and moving toward the ball (dribbling keeps it in front at the athlete's speed).
- Passing: to the teammate closest to the aim direction within a cone, with speed by distance; aim assist leads moving receivers. Shooting: power by hold time (meter), direction by aim, accuracy reduced by speed and pressure.
- Team AI by roles and formation: each player has a home position relative to the ball's x (the formation shifts with play); attackers make runs into space, defenders mark the nearest attacker between them and the goal; the nearest one presses the ball carrier.
- Goalkeeper: positions on the line between ball and goal centre, dives toward shots within reach with a reaction delay by difficulty.
- Rules: scoring, out of bounds and restarts (throw-ins, corners), fouls on hard contact from behind; keep only rules the game needs.
- Match flow: kickoff with players in place, a clock (2 to 5 minute halves for arcade), score HUD, replays of goals (record positions for the last 5 s).
- Basketball: shots as arcs to the rim with success by distance and timing; rebounds from the rim and backboard bounce.
- Golf: aim, power and a swing meter; the ball's flight and roll; wind.

## Common mistakes
- Ball attached to the player with no physics: passes and shots look fake.
- AI that all chase the ball: a swarm.
- Camera too close: the player can't see teammates to pass to.

## Playtest check
- Report `score`, `time`, `ball: { x, y, z, owner }`, `controlled`.
- Steps that move toward the ball and shoot: owner changes, the ball moves toward the goal.

## Visual check
- The ball is visible with a shadow on the ground; players are spread across the field in formation, not clumped.
- Score and time are readable.
