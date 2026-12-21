---
name: fps-viewmodel
description: The first-person weapon in view, held in hands or arms: the viewmodel rig on the camera, grip and foregrip points, a separate render pass so it never clips walls, sway, bob, recoil, aim-down-sights, reload and switch animations, and the muzzle. For any first-person game where the player holds a weapon or tool.
metadata:
  openstage-category: weapons
  openstage-requires: first-person-camera
  openstage-related: ranged-weapons, melee-combat, character-animation-3d
  openstage-engines: three
---

# First-person viewmodel: a weapon held in hands

## Use when
- A first-person game where the player holds something: a gun, a bow, a sword, a torch, a tool. If the player holds it, hands hold it.

## The rule that fixes most of it
A weapon never floats. Either an arms model holds it, or hand models are placed on the weapon's grip points. The weapon defines where the hands go; the hands follow the weapon, not the other way round.

## How it fits together
```
camera
 └─ viewmodelRoot        offset (0.18, -0.20, -0.35) m: right, down, forward of the eye
     └─ sway             rotated by look input, lagging
         └─ bob          moved by walking
             └─ recoil   kicked by firing, springs back
                 └─ weapon (model)
                     ├─ grip       (Object3D at the handle)      ← right hand here
                     ├─ foregrip   (Object3D under the barrel)   ← left hand here
                     └─ muzzle     (Object3D at the barrel's end) ← flash, tracer start
```
- Offsets are in metres in camera space; a pistol sits closer and lower (0.15, -0.17, -0.30), a rifle further (0.18, -0.21, -0.40).
- The weapon's own forward must be -Z in camera space (it points into the screen). Check with `omg vision model` and turn it with `omg model edit --turn` before code uses it.

## Getting hands
Choose the first that works, in this order:
1. A model that comes as arms with the weapon ("fps arms rifle", "first person hands pistol", `omg assets search`, also Sketchfab when its key is set). Look at it from all sides first: it must have both hands closed on the weapon.
2. Separate hand or glove models (low-poly gloves, "stylized hand") placed at `grip` and `foregrip`, rotated so the palm wraps the handle, with forearms going back and down out of view. Stylized games often show only hands: that reads well when the hands sit on the grips.
3. A prepared humanoid (`omg character rig` or `prepare`): attach the weapon with `omg character attach hero.glb rifle.glb --socket rightHand --turn …`, then use a clone of only its arms in view (hide the other meshes, or place the camera so only forearms and hands show). Its clips are full-body, so pose the arms with an aim pose rather than idle.

Say in GAME_PLAN.md which one was used. Don't ship a floating weapon "for now".

## Placing grip points
- Measure the weapon with `omg vision model` (size, which way is forward). The grip is behind the trigger, the foregrip about a third of the way along the barrel, the muzzle at the far end.
- Add three `Object3D` anchors as children of the weapon at those points. Hands are children of the anchors, so they move with recoil and animation.
- Hands are scaled to the weapon: a hand about 0.18 to 0.2 m long. A handgun is about 0.2 m, a rifle about 0.9 m; scale the weapon to that before placing the hands, never the hands to a wrongly scaled weapon.

## Rendering on top
- Render the viewmodel in its own scene with its own camera, after the world, so walls never cut into it:
```js
renderer.autoClear = false;
renderer.clear();
renderer.render(scene, camera);
renderer.clearDepth();
renderer.render(viewScene, viewCamera);   // viewCamera: fov 55–60, near 0.01, copies camera.aspect
```
- `viewCamera` copies nothing else; the viewmodel lives in camera space. Light the view scene with the same light colours as the world (a hemisphere and a directional light copied each frame) so it matches.
- Shadows from the viewmodel off; it receives no world shadows.

## Motion
- Sway: rotate `sway` by `-lookDelta * 0.02` rad per input unit, clamped to ±4°, and ease back with `1 - Math.exp(-10 * dt)`.
- Bob: while moving on the ground, `bob.position.x = sin(t * stepRate) * 0.012`, `y = -abs(cos(t * stepRate)) * 0.015`; double the amplitude when running; zero in the air.
- Recoil: on each shot, kick `recoil` back 0.04 m and up 3° to 6°, return with a critically damped spring (stiffness ~120, damping ~22). The camera's pitch gets a smaller kick (ranged-weapons).
- Aim down sights: lerp `viewmodelRoot` to put the sight on the screen centre (x = 0, y set so the sight's top meets the centre) over 0.15 s, FOV of the world camera from 75° to 55°, reduce sway and bob to a quarter.
- Reload: move the weapon down and tilt it (0.25 s), wait, back up (0.25 s), with the reload sound; if the arms model has a reload clip, play it and sync the ammo refill to its event time. Switching: the old one drops out of view (0.2 s), the new one rises (0.25 s); firing is blocked meanwhile.
- Muzzle flash: a small additive sprite or plane at `muzzle` for 1 to 2 frames, rotated randomly, plus a point light for one frame.

## Common mistakes
- The weapon as a child of the camera at (0, 0, 0) or centred on screen: it looks glued to the face.
- Weapon and hands added as separate children of the camera with separate offsets: they drift apart with recoil and animation.
- Viewmodel in the world scene: it pokes through every wall it nears.
- Weapon facing sideways or backwards because the model's forward wasn't checked.
- Scaling hands to fit a weapon that was the wrong size.

## Playtest check
- Report `weapon: { name, ammo, reserve, state: "idle" | "firing" | "reloading" | "switching", aiming }`.
- `omg play --step "click text=Start" --step shot --step "click 640 360" --step shot --step "press r" --step "wait 1500" --step shot`: ammo goes down on firing and is refilled after reload; the screenshots show the weapon at the lower right.

## Visual check
- The weapon is in the lower right of the screen (centred only while aiming), pointing into the scene, the right size for a held weapon (it covers about a sixth to a quarter of the screen's width).
- Hands or arms are present and closed on the weapon's grip, the other hand on the foregrip for two-handed weapons; no weapon floating without hands.
- Hands don't pass through the weapon, and neither the weapon nor the hands cut into walls when standing against one.
- Hands and weapon share one style and scale; the muzzle flash appears at the barrel's end.
