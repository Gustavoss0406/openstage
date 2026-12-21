---
name: quests-and-dialogue
description: Quests and talking: NPC interaction, dialogue trees with choices and conditions, a quest log with objectives and states, quest givers and markers, flags that remember choices, reputation and factions, branching outcomes, and localization of all text. For RPGs, adventures, open worlds and story games.
metadata:
  openstage-category: story
  openstage-related: rpg-progression, visual-novel, open-world
---

# Quests and dialogue

## Use when
- NPCs talk, give tasks, and choices are remembered: RPGs, adventures, story-driven games.

## How it fits together
```
flags: { "met_blacksmith": true, "wolves_killed": 3, "reputation.village": 20 }   ← the world's memory
dialogue nodes: { id, speaker, text, choices: [{ text, if?, set?, next }], if?, set? }
quests: { id, title, state: "locked" | "available" | "active" | "done" | "failed",
          objectives: [{ text, flag, target }], rewards }
events (kill, pickup, enter area, talk) → update flags → objectives re-checked → quest state changes
```
- All of it is data (JSON in the project), all text in the player's language, keys for every line so translations can be added.

## Build it
- Interaction: within 2 m of an NPC facing them, a prompt ("E Talk"); talking turns the NPC to the player and frames both (a camera move in 3D).
- Dialogue box (HTML): speaker name, portrait (a still from their model), text revealed at 40 to 60 characters per second (click to finish, click again to advance), choices as buttons (keys 1–4); unavailable choices hidden or greyed with why.
- Conditions and effects on nodes and choices read and set flags; nothing in dialogue code knows about specific quests.
- Quest log (J or a button): active quests with their objectives and progress ("Wolves 3/5"), done quests below.
- Markers: "!" over quest givers with available quests, "?" over those to turn in to; objective markers on the HUD compass or minimap.
- Branches: a choice sets a flag; later content checks it (who helps you, which ending). Keep branches few and meaningful.
- Reputation and factions: numbers per faction changed by actions; thresholds change greetings, prices and hostility.

## In this runtime
- Saves: flags and quest states in the SDK's storage.
- Portraits: `omg model look` or a sprite of the NPC's model, cropped (`omg image crop`).

## Common mistakes
- Quest logic hard-coded in NPC scripts: no log, no save, no way to check progress.
- Walls of text: keep lines under 2 sentences; split the rest.
- English text in a game in another language.

## Playtest check
- Report `quests: [{ id, state, progress }]`, `dialogue: { open, node }`, the flags that matter.
- Steps that talk to the quest giver and accept: the quest becomes active; doing the objective advances progress.

## Visual check
- The dialogue box shows the speaker's name and readable text, with choices as buttons, not overlapping the HUD.
- Quest markers are visible over the right NPCs.
