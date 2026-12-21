---
name: ranged-weapons
description: Guns, bows and thrown weapons: hitscan and projectiles, fire rate, magazines and reloading, spread and recoil patterns, shotguns, snipers, bows with draw, grenades and explosions with falloff, weapon switching, ammo pickups, tracers and impacts. For shooters in any view.
metadata:
  openstage-category: weapons
  openstage-requires: damage-and-health
  openstage-related: fps-viewmodel, enemy-ai, camera-effects
---

# Ranged weapons

## Use when
- The player or enemies shoot, throw or fire anything: FPS, TPS, twin-stick, top-down and side-scrolling shooters, tower defense projectiles.

## How it fits together
```
Weapon data { name, kind: "hitscan" | "projectile" | "spread" | "bow" | "thrown", damage, rpm, magazine, reserve,
              reload, spread, recoil, range, falloff, projectileSpeed, gravity }
state machine: idle → firing (cooldown 60/rpm s) → idle; idle → reloading (reload s) → idle; any → switching → idle
fire() → shots (rays or projectiles) → hits → damage-and-health
```
- Weapons are data in one table, not one class each: a new gun is a new row.

## Hitscan (bullets)
- Ray from the camera (first person) or from the camera through the crosshair, then confirm line of sight from the muzzle to that point; damage at the first hurtbox hit within range, multiplied by falloff past the effective range (down to 50% at max range).
- Tracers: a stretched additive line from the muzzle to the hit, alive 0.05 s. Impacts: a decal or particles at the hit point, oriented to the surface normal.

## Projectiles
- Fixed-step movement with the segment test from the OpenStage Skill: test the segment from last to current position (`Raycaster` with `far` = step length, or a swept circle in 2D), never the end point alone: fast projectiles tunnel otherwise.
- Pool them (create 50, reuse) instead of creating and removing every shot.
- Arrows and grenades get gravity (9.8 m/s² or the game's), rockets none. Orient the model along its velocity.

## Spread, recoil and patterns
- Spread: a random angle inside a cone; base cone small (0.5° rifles), grows per shot (+0.6°) and while moving or airborne, recovers at 5°/s. Crosshair lines open with the cone so the player sees it.
- Recoil: camera pitch kick per shot (rifle 0.6° to 1.2°, pistol 1.5°), a small random yaw; recovers over 0.15 s. A fixed pattern (a list of kicks) makes it learnable.
- Shotgun: 8 to 12 pellets per shot inside a 6° to 10° cone, each a hitscan ray with its share of damage.
- Sniper: zoom to 20° to 30° FOV on aim with a scope overlay (HTML), little spread when still and aimed, high spread when not aimed.
- Bow: hold to draw (0 to 1 over 0.8 s); speed and damage scale with draw; release fires; a full draw slowly shakes after 3 s.

## Explosives
- Grenade: thrown at 15 m/s along the aim plus the player's velocity, bounces (restitution 0.3), fuse 2.5 s. Explosion: damage to everything within the radius, scaled by `1 - distance / radius`, only where a ray from the centre isn't blocked by a wall; knockback outward; a big shake if close (camera-effects).

## Ammo and switching
- Magazine and reserve; reload refills the magazine from reserve; empty magazine → automatic reload on the next trigger pull (with a dry-fire click first).
- Number keys and the wheel switch weapons; a touch screen gets a weapon button. Switching cancels a reload.
- Ammo pickups refill reserve; show the amount on pickup.

## HUD
- Ammo as `magazine / reserve` near the bottom right, a crosshair at the centre, hit markers (a brief X) when a shot hits, a different one on a kill.

## Common mistakes
- One update per frame moving a fast bullet: it passes through enemies and walls.
- Shooting from the screen centre in third person with nothing else: shots go through cover the character can't see past.
- No fire-rate limit: holding fire spawns a shot every frame.
- Hitscan with no visible tracer or impact: the player can't tell where shots went.

## Playtest check
- Report `weapon: { name, ammo, reserve, state }`, `shotsFired`, `hits`.
- Steps that fire at an enemy placed ahead and reload: shotsFired grows by the fire rate, hits grow when aimed at the enemy, its health drops, ammo refills after reload.

## Visual check
- Firing shows a muzzle flash at the barrel and a tracer or projectile leaving from it, toward the crosshair.
- Impacts appear where shots land, on the surface they hit; hit markers appear on hits.
- The ammo count on screen is readable and changes with firing and reloading.
