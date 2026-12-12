# Pocket Orbit

Eight bars in G minor at the open set's tempo (approximately 123 BPM).

- Broken Drums: 909 Core Kit, displaced kicks, a main clap on beat 3, sparse hats, and a rim figure repeating every three sixteenths.
- Sub Answers: sine bass entering in the spaces after the kick. Roots G, Bb, F, G over pairs of bars.
- Glass Hook: short FM chord stabs with rootless seventh/ninth colors.

The last bar thins out and ends with a small percussion pickup. Three editable MIDI tracks; no frozen or rendered instrument parts. The original tracks are retained.

`score.json` contains the notes and device choices. Individual MIDI files are saved alongside it. `live-receipt.json`, if present, confirms placement and MIDI readback. Playback and audible balance are left for the user to audition after the earlier Ableton crash; no listening assessment is claimed.

Run from the workspace: `node_modules/.bin/tsx scripts/pocket-orbit.ts`. The script refuses to duplicate existing ORBIT tracks.
