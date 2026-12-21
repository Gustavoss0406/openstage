---
name: damage-and-health
description: Health, damage and dying for any game with fights or hazards: hitboxes and hurtboxes, hit detection, damage types and armour, invulnerability frames, knockback, hit reactions, feedback (flash, numbers, sound, shake) and death/respawn. Needed by ranged and melee combat, enemies and bosses.
metadata:
  openstage-category: combat
  openstage-related: ranged-weapons, melee-combat, enemy-ai, camera-effects
---

# Damage and health

## Use when
- Anything can be hurt: the player, enemies, destructible props; hazards (spikes, lava, poison) included.

## How it fits together
```
attack ──(hitbox overlaps hurtbox, or ray hits)──> hit { attacker, target, amount, type, point, direction }
hit ──> target.health.apply(hit) ──> reaction (flash, knockback, stagger) ──> events (sound, numbers, shake)
health ≤ 0 ──> dying state ──> death (drop loot, score, remove or ragdoll pose) ──> respawn or game over
```
- One `Health` component used by everything: `{ max, current, armour, invulnerableUntil, team }` with `apply(hit)` returning what happened. Enemies, the player and barrels don't each reinvent it.
- Hitboxes (what hurts, on the attack) and hurtboxes (what can be hurt, on the body) are separate shapes; a body's collision box is a third, unrelated one.

## Build it
- A hit applies once per attack per target: keep a `hitTargets` set per swing or per projectile.
- Teams: attacks ignore their own team (no friendly fire unless the design wants it).
- Invulnerability after the player is hit: 0.6 to 1.0 s, shown by blinking at 10 Hz. Enemies usually get none, but a stagger window.
- Knockback: velocity `direction * 4 to 8 m/s` (or 200 to 400 px/s) for 0.15 s, overriding movement; less for heavy enemies (a `mass` or `poise` value).
- Damage numbers: small, short (0.6 s float up and fade), bigger or coloured for criticals. Health bars over enemies only after they are first hit.
- Feedback on every hit, in this order of importance: a sound, a white flash of the target (0.08 s, `setTintFill(0xffffff)` in Phaser, emissive in three.js), a few particles at the hit point, a tiny camera shake for hits on the player (camera-effects), hit stop for heavy hits.
- Player hurt: a red vignette (HTML over the canvas) at the screen's edges, stronger as health falls; a heartbeat sound under 25%.
- Death: stop input and AI, play the die clip (prepared characters have one), wait for it, then respawn at the last checkpoint or show the lose screen. Never remove a body in the same frame it dies.
- Regeneration, if any: only after 4 to 6 s without damage.

## In this runtime
- Prepared characters (`omg character rig/prepare`) have `hurt` and `die` clips; play them by name through `AnimationMixer`.
- Sounds: `omg assets search "hit impact" --kind sound`, `"player hurt"`, `"enemy death"`.
- Hit detection: three.js `Box3.intersectsBox`, `Sphere`, `Raycaster`; Phaser Arcade `physics.add.overlap(hitboxes, hurtboxes, onHit)`.
- Tunable numbers (health, damage, invulnerability time) go in `params.json` (`omg params setup`).

## Common mistakes
- Damage applied every frame while boxes overlap: a touch kills at once.
- No feedback: the player can't tell they hit or were hit.
- The collision body used as the hurtbox: hits register on empty space around sprites.
- Enemies removed instantly at 0 health: no death, no reward.

## Playtest check
- Report `player: { health, maxHealth, invulnerable }`, `enemies: [{ id, health }]` or a count, and `lastHit: { target, amount, at }`.
- A step that makes the player attack an enemy and one that lets an enemy hit the player: enemy health goes down once per attack; player health goes down and is protected for the invulnerability time.

## Visual check
- A hit target flashes or reacts; the attacker's hit lands where the target is drawn, not beside it.
- Health is shown (bar, hearts or number) and matches the reported value.
- A defeated enemy plays a death (falls, fades) instead of vanishing between frames.
