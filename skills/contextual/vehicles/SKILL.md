---
name: vehicles
description: Driving and piloting: arcade car controller with acceleration, braking, steering by speed, grip and drift, raycast suspension with wheels on the ground, boats with buoyancy, simple planes, chase cameras, engine sound by speed, damage and getting in/out. For racing, driving, delivery, chase and vehicle combat games.
metadata:
  openstage-category: vehicles
  openstage-related: racing, third-person-camera, camera-effects
  openstage-engines: three
---

# Vehicles

## Use when
- The player drives or pilots: cars, karts, trucks, motorbikes, boats, planes.

## Car (arcade, the default)
- State `{ position, yaw, speed (forward), lateral (sideways velocity) }`. Throttle accelerates at 8 to 15 m/s² up to max 30 to 60 m/s; brake 25 m/s²; reverse up to 8 m/s; coasting drag 2 m/s².
- Steering: yaw rate = steer × maxTurnRate × f(speed), where f rises from 0 at standstill to 1 at ~8 m/s and falls to 0.5 at top speed (stable at speed). Max turn rate 1.5 to 2.5 rad/s.
- Grip and drift: each step, the sideways velocity decays toward 0 by grip (8 to 12/s on asphalt). Drifting (handbrake or a drift button at speed): grip drops to 1.5 to 3/s, so the car slides; releasing restores grip and gives a small boost if the drift lasted over 1 s (kart style).
- Collisions with walls: push out, reflect the velocity's normal component with 0.3 restitution, lose 30 to 50% speed, small shake; with other cars, exchange momentum by mass.

## Suspension and wheels (looks right)
- Four rays down from the wheel mounts, rest length 0.5 m; each wheel's spring compression gives the body's height and tilt: body y = average of ground hits + rest height; pitch from front vs rear, roll from left vs right, smoothed (springs, stiffness ~30, damping ~6).
- Wheels: each wheel mesh placed at its ray's hit + radius, so wheels touch the ground on bumps; spin = speed / radius; front wheels yaw with steering (max 30°).
- Off the ground (all rays miss): gravity, no steering grip, slight air control of pitch.

## Boats and planes (simple)
- Boat: buoyancy keeps the hull at the water's height (the water's height at its position, waves included), pitch and roll follow the waves at bow and stern; low grip, slow turning; a wake trail.
- Plane: forward speed always (stall below a minimum, nose drops); pitch, roll and yaw by input; turning comes from rolling (yaw rate ∝ roll × speed); lift keeps altitude at cruise speed.

## Camera and sound
- Chase camera: behind and above (6 m back, 2.5 m up), looking slightly ahead, following yaw with lag (`1 - exp(-4 dt)`), FOV 65° rising to 80° at top speed; shake on impacts and rough ground (camera-effects).
- Engine: a looping engine sound with `playbackRate` 0.8 to 2.0 by speed (Web Audio), tyre squeal while drifting (volume by sideways speed), impact sounds. From the libraries: `omg assets search "car engine loop" --kind sound`.

## Getting in and out (if on foot too)
- Near a vehicle, a prompt; entering hides or seats the character and switches controls and camera; leaving places them beside the driver's door on free ground.

## In this runtime
- Vehicle models from the libraries (KayKit city has cars; Poly Pizza many), measured with `omg vision model`: the wheels must be separate meshes to spin and steer; if they aren't, leave them still and say so.

## Common mistakes
- Steering at full rate at a standstill: cars spin in place.
- Car body moved with no wheels touching anything: floating or sinking wheels on slopes.
- Velocity always along the car's facing: no slide, no weight.

## Playtest check
- Report `car: { speed, x, z, yaw, drifting, grounded }`.
- `omg play --step "hold w 2000" --step shot --step "hold w+a 1000" --step shot`: speed rises, yaw changes when steering at speed, the car stays grounded on the track; `Physics:` nothing through the barriers.

## Visual check
- All wheels touch the ground or track surface; the body sits above them at a normal height.
- The car points the way it is going (or slightly off while drifting); the camera is behind it with the road ahead in view.
