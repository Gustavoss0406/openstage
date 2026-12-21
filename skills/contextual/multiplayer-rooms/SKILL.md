---
name: multiplayer-rooms
description: Online and local-network play with OpenStage's game SDK: choosing room rules (turn-based, realtime host, owner-run, drop-in), joining by invite or quick play, sending inputs and actions, drawing other players smoothly with interpolation, reconnecting, and testing with omg play --players. For any game where players play together or against each other.
metadata:
  openstage-category: online
  openstage-related: racing, enemy-ai
---

# Multiplayer with OpenStage's game SDK

## Use when
- Two or more people play together online or on one network: co-op, versus, races, party games, board games.

## Not for
- Couch play on one screen (top-down-camera's split screen) or bots alone.

## The rule
Never write a server, WebSocket or WebRTC code of the game's own. OpenStage's SDK does rooms on this computer while previewing and online once the game is shared, with the same code. `omg check` flags anything else.

## Choose the rules
- `omg multiplayer setup <rules>` sets it up (it includes `omg sdk setup`) and prints how to use it; the SDK's guide is `tibum/AGENT_GUIDE.md` in the project: read its Multiplayer section before writing code.
- Built in: `gomoku` and `stones` (board games), `arena` (realtime action with a host), `roam` (players moving around a shared world).
- `custom`: the game's own rules in `server/rules.js`, authoritative (turn-based `host` or realtime `host`/`lockstep`); test them with `omg multiplayer test`.
- `owner`: each page runs its own player and shares its state (casual, co-op, physics-heavy games where trusting clients is fine).

## Build it
- Lobby: create a room or join one with an invite code; quick play for drop-in rooms (as the guide names the calls: `createRoom`, `joinRoom`, `quickPlay`, and `reconnect` first on load). Show the code, the players and a Start button for the owner.
- Realtime input: `sendInput` with what the player holds now (safe every frame), `sendAction` for one-off events (fire, jump). The host or rules decide the outcome; the page draws the snapshot.
- Drawing others: the SDK's interpolation draws remote players one update behind along their path (`mode: "interpolate"`), with `snapDistance` for respawns; call `others.retain(ids)` with the players still in the room. Never move remote players by their raw last position each frame.
- Owner rooms: `updateShared` for shared state with conditions; resolve conflicts as the guide says.
- Show connection state: connecting, in room, reconnecting, left; a player leaving or returning is announced.
- Gameplay for latency: forgive small differences (hit detection a little generous for the shooter), avoid instant-death mechanics that depend on exact timing between players.

## Common mistakes
- A WebSocket or fetch-based sync of the game's own: it won't work once shared and `omg check` flags it.
- Moving remote players straight to each new position: they jitter and teleport.
- Starting the game logic before the room is joined.

## Playtest check
- `omg play --players 2 --step "1: click text=Create" --step "2: click text=Join" --step "2: type {{1:#code}}" --step "2: press Enter" --step "hold right 800" --step shot`: the report says both pages saw the same room, each sees the other move.
- Report each page's `room`, `players`, and positions in `__TIBUM_PLAYTEST__` (the SDK's snapshot works too).

## Visual check
- Each player's screen shows the other players' characters, moving smoothly, in the same places on both screens.
- The lobby shows the room code and who is in it.
