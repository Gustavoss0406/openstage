---
name: side-view-camera
description: A side-on 2D camera with dead zone, look-ahead, vertical framing on landing, room transitions and parallax layers. For platformers, metroidvanias, side-scrolling shooters and brawlers.
metadata:
  openstage-category: camera
  openstage-related: platformer-2d, camera-effects
  openstage-engines: phaser, canvas
---

# Side-view camera

## Use when
- The world is seen from the side and scrolls: platformers, metroidvanias, side-scrolling shooters and beat 'em ups, runners.

## Build it
- Follow with a dead zone: `cam.startFollow(player, true, 0.1, 0.1)`, `cam.setDeadzone(160, 120)`, `cam.setBounds(0, 0, level.width, level.height)`.
- Look-ahead: shift the camera up to 25% of the screen's width toward where the player faces or runs (`cam.setFollowOffset(-dir * ahead, 0)`, eased over 0.4 s), so the player sees what comes.
- Vertical: don't follow every jump. Keep the camera's y until the player lands on a new height (platform snapping), or moves out of the vertical dead zone; then ease to it over 0.3 s. Falling fast: follow at once so the ground below shows.
- Rooms (metroidvania): each room is a camera bounds rectangle; crossing a door eases the bounds to the next room over 0.4 s and pauses enemies meanwhile.
- Parallax: layers behind the play area with `setScrollFactor(0.1, 0)` (sky), `0.3` (far hills), `0.6` (near trees); layers in front of the player (foreground leaves) at 1.2 to 1.5, sparse and dark so they never hide hazards. Layers are sprites from the open libraries (`omg model sprites` of trees, hills, clouds), wider than the level times the factor so they never end.
- Pixel art: `roundPixels: true` and whole-number zoom, or the art shimmers when scrolling.

## Common mistakes
- Camera locked on the player's centre: every jump bobs the screen.
- No bounds: empty colour past the level's ends.
- Parallax layers too short: they end mid-level.

## Playtest check
- Report `player: { x, y }` and `camera: { scrollX, scrollY }`.
- `omg play --step "hold right 2000" --step shot --step "hold right+Space 600" --step shot`: scrollX grows as the player runs; the player stays inside the middle half of the screen horizontally.

## Visual check
- The player is in the left-middle third of the screen when running right (space ahead to see).
- The ground fills the bottom fifth of the screen; the background layers fill the rest without gaps or a visible end.
- Foreground layers don't hide the player, enemies or hazards.
