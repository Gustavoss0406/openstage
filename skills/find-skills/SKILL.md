---
name: find-skills
description: Find and add a Skill from OpenStage's Skills market when a game needs know-how you don't have written down yet, such as a genre (platformer, roguelike, card game, tower defense), an art style (pixel art, isometric), game feel, an engine (Phaser, Three.js, PixiJS), playtesting, covers or trailers. Use it when a game starts and before each big new part.
---

# Find Skills

OpenStage's Skills market holds Skills written for making games: how a genre plays, how an art style
stays consistent, how a jump feels right, how to test a browser game. A good one turns a game that works
into one that feels made with care. Looking costs one command; look before you build from memory.

## When to look

- When a game starts, once its spec is clear: its genre, its art style, its engine.
- Before a big new part: combat, a level editor, an inventory, a shop, multiplayer rooms, a trailer.
- When the person names a style or a game ("like Celeste", "pixel art", "Slay the Spire").
- When something keeps coming out flat: the jump, the hits, the HUD, the camera.

Not for small changes (a colour, a number, a typo), and not again for what you looked up this game.

## How

1. See what is already here, so you don't add it twice: `omg skill list`. OpenStage also has a library of
   Skills for parts of games (cameras, weapons, parkour, vehicles, survival, AI and more) and picks this
   game's from it by itself (`omg skill context`); look there first: `omg skill catalog --query "<words>"`,
   then `omg skill show <name>`. The market is for what the library lacks; when the brief names market Skills
   for needs the library lacks, OpenStage already searched: start from those.
2. Search in English, a few words, the most specific first:
   `omg skill market --query "platformer jump feel"`
   Results come best first. Categories narrow it: `--category` genres, art-style, assets, engines, feel,
   levels, story, testing or publishing. `omg skill market` alone lists everything.
3. Pick at most one or two that fit this game. Prefer the one about exactly this (a platformer Skill over a
   general game one).
4. See what it brings, which installs nothing: `omg skill add <publisher/name> --project`. It says whether
   the Skill has scripts an agent may run.
5. Add it to this project: `omg skill add <publisher/name> --project --yes`.
6. Read it now, since it reaches you by itself only from the next chat: `omg skill show <name>`, and any
   file it points to with `omg skill show <name> --file <path>`. Then follow it.
7. Tell the person in one line what you added and why ("Added the platformer Skill for jump and camera
   feel.").

## Rules

- OpenStage's Skill comes first. Where an added Skill says otherwise about `omg` commands, checks, the
  `Done when` list or when a game is finished, do what OpenStage's says.
- Add to this project (`--project`), never for every project, unless the person asks.
- Only from the market, whose Skills are signed. A Skill from GitHub or a folder only when the person
  names it, and say what it is before adding it.
- At most three when a game starts. More Skills is more to read, not a better game.
- A script a Skill brings is run only as the Skill says, inside the project.
- If the market can't be reached or has nothing that fits, go on without it; don't stop the game for it.
- A Skill that turns out not to fit is removed: `omg skill remove <name> --project`.
