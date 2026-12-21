---
name: melee-combat
description: Close combat with swords, fists and clubs: attack timing (startup, active, recovery), hitboxes on weapons, combos with input buffering, blocking, parrying, dodging with invulnerability, stamina, poise and stagger, lock-on, and finishers. For action games, brawlers, soulslikes and melee in any view.
metadata:
  openstage-category: combat
  openstage-requires: damage-and-health
  openstage-related: third-person-camera, enemy-ai, boss-fights, character-animation-3d, fighting-game
---

# Melee combat

## Use when
- Fighting up close: hack-and-slash, soulslike, brawlers, top-down action, melee weapons in a shooter.

## How it fits together
```
input (buffered 0.2 s) → attack state { startup → active → recovery } → hitbox on during active
hitbox vs hurtboxes → hit (once per swing per target) → damage, poise damage → stagger if poise breaks
defender: block (less damage, stamina cost) | parry (exact window, attacker staggered) | dodge (invulnerable frames)
```
- Each attack is data: `{ clip, startup, active, recovery, damage, poise, stamina, reach, arc, cancelInto }` in seconds, in one table.

## Build it
- Light attack: startup 0.1 to 0.15 s, active 0.08 to 0.12 s, recovery 0.2 to 0.3 s. Heavy: startup 0.35 to 0.5 s (telegraphed), recovery 0.5 s.
- Hitbox: a box or sphere attached to the weapon (an `Object3D` on the hand socket in 3D; an offset rectangle in 2D facing direction), enabled only during active time. For fast swings, test a swept arc: sample the blade's position at a few points between frames.
- Combos: an input during the current attack's last 40% (or buffered within 0.2 s) chains into the next attack of the string; three hits, the last one bigger. Releasing breaks the chain after recovery.
- Movement during attacks: small forward lunge (0.5 to 1 m) during startup; no free movement until recovery ends (that is what makes timing matter); turning allowed in startup only.
- Block: hold to raise the guard; frontal hits deal 10 to 30% and cost stamina; a hit with no stamina breaks the guard (stagger 0.8 s).
- Parry: a short window (0.12 to 0.2 s) at the start of the block; a hit landing in it is deflected and staggers the attacker for a counterattack (critical damage).
- Dodge: a roll or step of 3 to 4 m over 0.4 s with invulnerability for the first 0.25 s, costs stamina, can cancel recovery.
- Stamina: max 100, attacks 10 to 25, dodge 20, regenerates 30/s after 0.8 s without spending. Shown as a bar.
- Poise: each enemy has poise that hits reduce; at 0 it staggers (play hurt, open to big damage for 1 s) and poise refills.
- Lock-on: see third-person-camera; attacks auto-turn toward the locked target during startup.
- Hit stop on every connecting hit (40 to 70 ms) and a small shake for heavy hits (camera-effects).

## In this runtime
- Prepared characters have an `attack` clip that swings the right hand: attach the weapon with `omg character attach hero.glb sword.glb --socket rightHand`, and put the hitbox on the same socket bone (`hero.getObjectByName(...)` for the hand bone). Time startup and active to the clip: find the frame where the swing passes the front, and set active around it.
- More attack clips: `omg character animate hero.glb --from other.glb` with another prepared character's clips.
- Sounds: `omg assets search "sword swing" --kind sound`, `"sword hit"`, `"block clang"`.

## Common mistakes
- Damage on button press, not when the blade connects: hits land before the swing is seen.
- Hitbox always on: walking into an enemy with a sword out kills it.
- Attacks that can be spammed with no recovery: no timing, no skill.
- Animations playing while the character slides freely: attacks look like ice skating.

## Playtest check
- Report `player: { state: "idle" | "attack" | "block" | "dodge" | "stagger", stamina, combo }` and the target's health and poise.
- `omg play --step "press j" --step "wait 100" --step "press j" --step "wait 100" --step "press j" --step shot`: combo reaches 3, the enemy's health drops three times, stamina drops and then recovers.

## Visual check
- The weapon is in the character's hand (not beside it) and swings through the target when the hit registers.
- Hit targets flash or stagger; blocks show a guard pose and a spark.
- The character doesn't slide during attacks; feet stay planted except during a lunge or dodge.
