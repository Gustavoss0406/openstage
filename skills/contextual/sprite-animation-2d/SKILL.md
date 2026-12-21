---
name: sprite-animation-2d
description: Animated 2D characters from sprite sheets: drawing sheets from 3D models with omg model sprites, Phaser animations per state, facing by flip, frame rates, animation states tied to movement, and effects frames. For any 2D game with characters or animated things.
metadata:
  openstage-category: animation
  openstage-related: platformer-2d, top-down-camera
  openstage-engines: phaser, canvas
---

# 2D sprite animation

## Use when
- Characters, enemies or animated props in a 2D game.

## Getting sheets
- From a 3D model, as the OpenStage Skill says: find a model (`omg assets search`), prepare it if humanoid (`omg character rig` / `prepare`), then `omg model sprites <file.glb> --clips idle --clips walk --clips run --clips jump --clips attack --clips hurt --clips die` (side view; `--tilt` for top-down; `--pixel 64` for pixel art). Each clip's frames come in a .json for Phaser's spritesheet loader.
- Same `--pixel` size for every sprite in the game; look at the sheet before code uses it.

## Build it (Phaser)
- Load the sheet and its frame size from the .json; create one animation per state: `this.anims.create({ key: "hero-run", frames: this.anims.generateFrameNumbers("hero", { start, end }), frameRate: 12, repeat: -1 })`.
- Frame rates: idle 6 to 8, walk 10 to 12, run 12 to 16, attack 14 to 20 (no repeat), hurt 12 (no repeat), die 10 (no repeat, hold last frame).
- State to animation, decided once per frame from the movement state (not from input): onGround and |vx| > 10 → run; onGround → idle; vy < 0 → jump; vy > 0 → fall. Play only when the key changes (`play(key, true)` ignores repeats).
- One-shot animations (attack, hurt) lock the state until `animationcomplete`.
- Facing: `setFlipX(vx < 0)` (only when |vx| is above a small threshold, so it doesn't flicker at rest). Sheets drawn facing right.
- Run animation speed follows speed: `anims.timeScale = Math.max(0.6, Math.abs(vx) / runSpeed)`.
- Body vs frame: the physics body is set once to the figure's size (`body.setSize`, `setOffset`) and doesn't change with frames.

## Common mistakes
- Animation chosen from the key pressed: running animation against a wall, idle while sliding.
- Restarting the animation every frame: stuck on frame 0.
- Sheets drawn at different pixel sizes: characters look like they come from different games.

## Playtest check
- Report `player: { anim }` (the current animation key) with its state.
- `omg play --step "hold right 800" --step shot --step "press Space" --step shot`: anim is the run one while moving and the jump one in the air.

## Visual check
- The character shows a pose matching what it does (running while moving, in the air when jumping) and faces its movement.
- All sprites share one pixel size and style; no blurry scaling on pixel art.
