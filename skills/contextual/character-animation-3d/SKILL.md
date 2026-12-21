---
name: character-animation-3d
description: Animating 3D characters: AnimationMixer clips by name, a state machine with crossfades, speed-synced locomotion, one-shot actions with events, layering upper-body actions, attaching items to sockets, cloning rigged models, and simple look-at and IK. For any 3D game with animated characters or creatures.
metadata:
  openstage-category: animation
  openstage-related: character-controller-3d, melee-combat, fps-viewmodel
  openstage-engines: three
---

# 3D character animation

## Use when
- 3D characters or creatures move, act, get hit or die.

## How it fits together
```
gameplay state (idle, move, jump, attack, hurt, die) ──> animation state machine ──> AnimationMixer
  each state: clip(s), loop or once, fade time, speed rule; transitions on gameplay events, never on input alone
```

## Build it
- Load with GLTFLoader; one `AnimationMixer` per character; `mixer.update(dt)` every frame.
- Clips by name: `THREE.AnimationClip.findByName(gltf.animations, "run")`; actions made once and kept.
- Crossfade: `next.reset().setEffectiveWeight(1).fadeIn(0.2).play(); current.fadeOut(0.2)` (0.1 to 0.25 s; 0.05 for hits).
- Locomotion: blend idle/walk/run by speed; set each action's `timeScale = speed / clipSpeed` (walk and run speeds from `omg character check`), so feet don't slide.
- One-shot actions (attack, hurt, die): `setLoop(THREE.LoopOnce, 1)`, `clampWhenFinished = true`; listen to `mixer.addEventListener("finished", ...)` to return to locomotion. Gameplay events (the hit frame of an attack, the refill moment of a reload) are times into the clip, checked against `action.time`.
- Upper-body layering (shoot while running): make a copy of the clip keeping only tracks of spine and arm bones (filter `clip.tracks` by bone name) and play it on top with weight 1, while legs play locomotion.
- Several copies of one rigged model: `SkeletonUtils.clone(gltf.scene)` (from `vendor/addons/utils/SkeletonUtils.js`); a plain `.clone()` shares the skeleton and breaks.
- Items in hands: prepare them with `omg character attach hero.glb sword.glb --socket rightHand` (sockets: rightHand, leftHand, head, back, leftFoot, rightFoot), or in code add the item as a child of the hand bone found by name.
- Look-at: rotate the head bone toward a target after `mixer.update`, clamped to ±60° yaw, ±30° pitch, blended 0.3.
- Two-bone IK (a hand to a grip, a foot to the ground): there is no IK solver in the runtime's addons; solve it in code (law of cosines on upper and lower bone lengths, after `mixer.update`) only where it matters, or avoid the need with matching poses.

## In this runtime
- Every prepared humanoid shares the skeleton `tibum-humanoid-22`, so clips move between characters (`omg character animate hero.glb --from other.glb`). Built-in clips: idle, walk, run, jump, wave, victory, attack, hurt, die.
- `omg model look <file.glb>` draws each clip at four moments: look before coding against a clip.
- Animals and creatures from the libraries come with their own clips; list them with `omg model check`.

## Common mistakes
- `play()` on a new action without fading the old one: both play at full weight, a mangled pose.
- `gltf.scene.clone()` for enemies: all share one skeleton, animations break.
- Root motion in clips with in-place movement code: the character runs ahead of its body and snaps back. OpenStage's clips play in place.
- Clip speed fixed while the character's speed varies: sliding feet.

## Playtest check
- Report `player: { anim, speed }` and for enemies their anim.
- Steps that walk, run and attack: anim follows (idle → walk/run → attack → back).

## Visual check
- Characters are in a pose that matches their action: walking legs while moving, a swing while attacking, not a T-pose or frozen pose.
- Feet don't slide on the ground while walking or running.
- Held items sit in the hand, aligned with it, not floating beside the character.
