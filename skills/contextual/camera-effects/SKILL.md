---
name: camera-effects
description: Camera feel and staging: screen shake with trauma, hit stop, zoom punches, smooth transitions between cameras, cinematic cutscene shots, fixed security-camera angles and letterboxing. For any game whose hits, explosions, landings or story moments need weight.
metadata:
  openstage-category: camera
  openstage-related: first-person-camera, third-person-camera, side-view-camera, top-down-camera
---

# Camera effects

## Use when
- Hits, explosions, landings or story moments need weight: action, shooters, platformers, horror.
- The game cuts between fixed angles (survival horror) or plays short cutscenes.

## Not for
- The camera's basic follow (the perspective's own Skill).

## Shake with trauma
- Keep `trauma` from 0 to 1. Events add to it (a hit taken 0.4, an explosion near 0.6, a landing from high 0.2), it decays at 1.5 per second. Offset = `maxOffset * trauma²` times smooth noise (sum of two sines at 17 and 29 Hz with random phases, or Perlin), and a small roll in 3D (max 2°).
- 2D Phaser: `cam.shake(duration, intensity)` is fine for one-offs (0.005 to 0.015 intensity, 100 to 250 ms).
- Apply the shake to a child of the camera rig (or as an offset after follow), never to the followed position, or the follow fights it.
- A setting "Screen shake" (on / reduced / off) in `params.json`: the OpenStage Skill's accessibility rules keep shaking short and gentle.

## Hit stop and punches
- Hit stop: on a strong hit, freeze gameplay updates for 50 to 90 ms (keep rendering and audio).
- Zoom punch: FOV -4° (3D) or zoom +4% (2D) for 80 ms, eased back.

## Transitions and cutscenes
- Between cameras: blend position and look target over 0.5 to 1 s with ease-in-out; never cut the FOV abruptly.
- A cutscene is a list of shots `{ from, to, lookAt, seconds }` played in order; input is ignored except Skip (Escape, a tap on "Skip"), which jumps to the end state. Letterbox bars (HTML, 10% of the height each) during cutscenes only.
- Fixed cameras (survival horror): trigger volumes in the level choose the active camera; keep movement relative to the camera when the player entered until they release the stick, so a cut doesn't reverse their direction.

## Common mistakes
- Shake every frame something small happens: nausea and noise. Reserve it.
- Shake that moves the camera's follow target: the camera drifts.
- Unskippable cutscenes.

## Playtest check
- Report `camera: { trauma }` and `cutscene: name or null`.
- A step that causes a hit, then `shot`: trauma above 0 right after, back to 0 within a second.

## Visual check
- During normal play the frame is steady; shakes are brief and the horizon returns level.
- Cutscene frames are framed on their subject with letterbox bars; the HUD is hidden during them.
