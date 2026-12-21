---
name: visual-novel
description: Visual novels and story-first games: a script format with speakers, expressions and choices, character sprites and backgrounds, text box with typing, auto and skip, backlog, branching with flags, saves at any line, and multiple endings. For visual novels, dating sims, interactive fiction with pictures and narrative adventures.
metadata:
  openstage-category: story
  openstage-related: quests-and-dialogue
---

# Visual novels

## Use when
- The game is mostly reading and choosing: visual novels, interactive stories, dating sims.

## Build it
- Script as data: a list of commands `{ bg }`, `{ show: "mia", pose: "smile", at: "left" }`, `{ say: "mia", text }`, `{ choice: [{ text, set, goto }] }`, `{ if: flag, goto }`, `{ label }`, `{ end: "good" }`. One interpreter runs it; story writers edit only the script.
- Text box (HTML): name plate, text typed at a settable speed (instant on click), a blinking arrow when done; click/Space/Enter advances; Auto (advance after text + 2 s) and Skip (seen text only) toggles; a Backlog (scroll up or L) with past lines.
- Characters: full-body or half-body sprites with expressions (one per emotion); drawn from 3D models of the characters (`omg model sprites` of a still pose, or `omg model look` for a portrait) or generated pictures (`omg gen image`) in one consistent style; positions left, centre, right; dim the ones not speaking.
- Backgrounds: pictures from the libraries or generated, with a fade between scenes (0.5 s).
- Choices: buttons centred over the scene; choices set flags; later lines check them; each route ends in an ending (good, normal, bad), with an endings gallery.
- Saves: save at any line (script position + flags) in slots with a thumbnail and date, through the SDK's storage; quick save and load.
- Music and sounds per scene from the libraries, with volume settings.

## Common mistakes
- Story hard-coded in functions: impossible to edit or save mid-scene.
- Text too long for the box: overflow off screen; split lines.
- No skip for seen text: replays are tedious.

## Playtest check
- Report `script: { label, line }`, `flags`, `speaking`.
- `omg play --step "click text=Start" --step "press Space" --step "press Space" --step shot`: the line index advances; a choice step sets its flag.

## Visual check
- The text box is readable over the background, with the speaker's name; the speaking character is shown and highlighted.
- Choices are visible as buttons and not cut off.
