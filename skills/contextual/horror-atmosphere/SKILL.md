---
name: horror-atmosphere
description: Fear and tension: darkness and limited light with a flashlight and battery, sound design (silence, distant noises, 3D audio), pacing between calm and threat, scripted scares that trigger once, chase sequences, sanity effects, and environmental storytelling. For horror, survival horror and thriller games.
metadata:
  openstage-category: genre
  openstage-related: stealth, enemy-ai, first-person-camera, camera-effects, survival-needs
---

# Horror atmosphere

## Use when
- The game should frighten or unsettle: horror, survival horror, psychological thrillers.

## Build it
- Light: a dark scene with small pools of light; ambient (hemisphere) at 5 to 15% brightness so silhouettes still read; `scene.fog` close (10 to 25 m) and dark. A flashlight (`SpotLight` attached to the camera or hand: angle 25° to 35°, penumbra 0.5, distance 20 m, a slight sway) with a battery that drains in 3 to 5 minutes and batteries to find; it flickers below 15%.
- Sound carries the fear: a low ambient drone, silence between events, distant sounds (a door, steps) positioned in 3D (Web Audio `PannerNode` via three's `PositionalAudio`); the monster's sound before it is seen; the player's breathing faster near danger. Sounds from the libraries (`omg assets search "creepy ambience" --kind sound`, `"door creak"`, `"distant scream"`).
- Pacing: alternate safe stretches (exploration, notes, puzzles) and threat (a chase, an encounter). A tension value rises near threats and with time since the last scare; scares trigger only when tension is low enough to land.
- Scripted scares: trigger volumes firing once (a door slams, a figure crosses a corridor's end, lights go out); never more than one per minute; never damage on a scare alone.
- Chases: the monster faster than walking, slower than running; stamina limits running; doors and hiding spots break line of sight (stealth). The camera may shake slightly and the music rises.
- Sanity (if used): staying in darkness or seeing the monster lowers it; effects grow with it (vignette, desaturation, whispers, a wobbling view, false sounds), restored in light or safe rooms.
- Environmental storytelling: notes, blood trails, rearranged rooms tell what happened without cutscenes.

## In this runtime
- Accessibility: keep the OpenStage Skill's comfort rules: a brightness setting in `params.json`, no long flashing.

## Common mistakes
- Pitch black: players see nothing and turn the brightness up, killing the mood; dark but readable.
- Constant scares and noise: fear needs quiet.
- A monster visible all the time: the unseen is scarier.

## Playtest check
- Report `player: { battery, sanity, hiding }`, `monster: { state, distance }`, `scaresTriggered`.
- Steps that walk into a scare trigger: scaresTriggered goes up once, not again on re-entry.

## Visual check
- The scene is dark but the floor, walls and nearby objects are still readable; the flashlight lights a cone ahead.
- Light sources (lamps, candles, the flashlight) visibly light what is around them.
