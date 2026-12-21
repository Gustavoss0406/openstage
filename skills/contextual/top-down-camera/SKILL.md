---
name: top-down-camera
description: A camera looking down on the play area (straight down or tilted), following the player inside the level's bounds, with movement in 4 or 8 directions or twin-stick aiming. For top-down action, twin-stick shooters, Zelda-like adventures, RTS-like views and couch split screen.
metadata:
  openstage-category: camera
  openstage-related: isometric-view, tilemaps-2d, camera-effects
---

# Top-down camera

## Use when
- The play area is seen from above: top-down adventure (Zelda-like), twin-stick shooters, survival seen from above, management and party games, local multiplayer on one screen.

## Not for
- An exact 2:1 isometric grid (isometric-view), a side view (side-view-camera).

## Build it (2D, Phaser)
- `this.cameras.main.startFollow(player, true, 0.12, 0.12)`, a dead zone of about a fifth of the screen (`setDeadzone(w * 0.2, h * 0.2)`), `setBounds(0, 0, levelWidth, levelHeight)` so the edge of the world never shows.
- Look-ahead: offset the follow toward the aim or move direction by up to 120 px (`setFollowOffset`, eased), so the player sees where they go.
- Depth: sort sprites by their feet's y (`sprite.setDepth(sprite.y)`) every frame, so a character walks behind a tree's top and in front of its trunk.

## Build it (3D, three.js)
- A camera above and behind: pitch 50° to 65° down, distance 12 to 20 m, `fov` 40 to 50 (a narrower lens flattens the view). Straight down (90°) only for board-like games.
- Follow the player's position smoothly (`1 - Math.exp(-8 * dt)`), never rotate with it.
- Movement in world directions (up = -z on screen), not relative to the character.

## Twin-stick aiming
- Mouse: aim at the cursor's point on the ground plane (2D: `pointer.worldX/Y`; 3D: `Raycaster` from the camera through the pointer against `new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)`).
- Keys too, for the playtest and keyboards: arrow keys aim, or the character aims where it moves; on touch, a right-thumb stick aims and fires.

## Split screen (two players, one keyboard or two pads)
- 2D: two cameras, `this.cameras.add(0, 0, w / 2, h)` each following its player; 3D: `renderer.setScissorTest(true)` and render each camera into its half with `setViewport` and `setScissor`.
- Merge into one shared camera while both players are within one screen (zoom to fit both, min zoom set so neither is tiny).

## Common mistakes
- Camera without bounds: black or empty beyond the map's edge.
- Sprites drawn in creation order: the player is always on top of trees or always under them.
- 3D camera straight down with a wide lens: characters are their heads only.

## Playtest check
- Report `player: { x, y }` (or x, z in 3D) and `camera: { x, y }`.
- `omg play --step "hold right 1000" --step "hold down 1000" --step shot`: the player moves both ways and stays on screen; at the map's edge the camera stops.

## Visual check
- The player is near the centre (or ahead of it, toward their movement), fully visible, at a readable size (an eighth to a twelfth of the screen's height).
- Nothing outside the map shows: no black band or empty colour at the edges.
- Things in front overlap things behind them correctly (feet order).
