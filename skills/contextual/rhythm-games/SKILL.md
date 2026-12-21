---
name: rhythm-games
description: Rhythm games: timing from the audio clock not frames, beatmaps with BPM and offsets, judgement windows (perfect, good, miss), latency calibration, note highways or targets, combo and score, and visual pulses on the beat. For rhythm, music and dance games or beat-synced mechanics.
metadata:
  openstage-category: genre
  openstage-related: camera-effects
---

# Rhythm games

## Use when
- Inputs are judged against music: note highways, tap-on-beat games, beat-synced action.

## Build it
- Time comes from the audio, never from frames: play the song through Web Audio (`AudioContext`, a decoded buffer on an `AudioBufferSourceNode`); the song time is `ctx.currentTime - startedAt - offset`. Render everything from that time each frame.
- Beatmap: data `{ bpm, offset, notes: [{ time (s) or beat, lane, length? }] }`. Beats to seconds: `beat * 60 / bpm + offset`. Make the first maps by hand or by detecting onsets offline; check them by playing.
- Judgement on input: the nearest unjudged note in that lane; difference `d = inputTime - noteTime - calibration`: |d| ≤ 0.045 s perfect, ≤ 0.09 good, ≤ 0.135 ok, beyond → not this note. Notes passing 0.135 s late are misses.
- Calibration: a screen where the player taps to a click track; the average offset becomes `calibration` (saved). Without it, Bluetooth and some screens make the game unplayable.
- Highway: notes move toward the hit line at a scroll speed (settable), positioned by `(noteTime - songTime) * speed`, so they hit the line exactly on time whatever the frame rate.
- Score and combo: points by judgement, multiplier by combo (×2 at 10, ×4 at 30), combo resets on miss; accuracy % and a grade at the end.
- Beat pulses: the background, the hit line and UI elements scale slightly on each beat (from the song time, not a timer).
- Music: the person's or the libraries' (`omg assets search "upbeat electronic loop" --kind sound`) with its licence; generated music (`omg gen audio`) only when needed.

## Common mistakes
- Timing by frame counts or `setTimeout`: drifts out of sync within seconds.
- No calibration: notes feel late on many devices.
- Judging against the visual position instead of the time.

## Playtest check
- Report `song: { time, playing }`, `combo`, `score`, `judgements: { perfect, good, miss }`.
- `omg play --step "click text=Play" --step "wait 3000" --step shot`: song time advances about 3 s; with no input, misses count up as notes pass.

## Visual check
- Notes line up with the hit line and lanes; judgement text appears on hits.
- Score and combo are readable; the background pulses on beats without hiding notes.
