# 02 - Read the set before writing

## Problem

Pitched parts were written without looking at what was already in the track. Justin's reactions:
"READ THE CHORDS IN MY TRACK" and "so out of tune holy whatre these trash ass chords". Ten pads
were auditioned four semitones out. The 12-02 melody took its key from a sample's filename.

`scripts/harmony-read.ts` exists, but nothing calls it by default. Every generator silently
assumes F (`--root F1`), and every style is hard-coded minor, so a major key cannot be expressed.

## Library: `lib/harmony.ts` (pure, offline, tested)

- `parseKey("F minor" | "Fm" | "F#maj" | "Bb minor" | "E dorian")`
  returns `{ tonic: 0..11, mode: "minor"|"major"|"dorian"|..., name }`. It throws on garbage and
  lists the forms it accepts.
- `parseChords("Em9:2 Cmaj9:2 Am11:2 Bm7:2")` returns `Chord[]` of
  `{ symbol, root: 0..11, pcs: number[], bars }`.
  - `bars` defaults to 1 and may be fractional, e.g. `:0.5`.
  - Supports triads, 7, maj7, m7, 9, m9, maj9, 11, m11, sus2, sus4, dim, aug, and slash bass
    (`C/E`).
- `chordAt(chords, beat)` returns the chord sounding at that beat. The timeline loops if shorter than
  the part.
- `nameChord(pcWeights: number[12])` returns the best symbol plus a 0..1 fit score.
- `estimateKey(pcWeights)` returns the top 3 `{ key, score }`.
  - Method [general]: Krumhansl-Kessler profile correlation over MIDI note durations.
  - These come from MIDI notes, not audio chroma. The memory note
    *chroma-clash-does-not-discriminate* is about audio, so this stays usable. Always report the
    alternatives and never auto-apply a key whose margin over the runner-up is under 0.05.

## CLI: `able harmony` (round 2)

```
able harmony [--bars A-B] [--skip "t1,t2"] [--track t]
```

- Read-only and never plays. Reads every unmuted MIDI Arrangement clip, the same way
  `harmony-read.ts` does.
- Output:

```json
{ "key": {"best": "E minor", "alternatives": [...], "confident": true},
  "chords": "Em9:2 Cmaj9:2 Am11:2 Bm7:2",
  "bars": [{"bar": 1, "chord": "Em9", "fit": 0.82, "lowest": "E1"}],
  "read": ["UKG Keys", "Pad"], "skipped": ["Audio 1 (audio: not readable)"] }
```

- Audio tracks cannot be read, so the output says that by name. With no MIDI at all, it exits 1
  with: "nothing to read - pass --key and --chords".
- Consecutive bars with the same chord merge into one timeline entry.

## CLI: tonal `gen` needs an explicit key (round 2)

```
able gen <style> <bass|keys|keysCalm|hook> --key "F minor" [--chords "..."] [--from-set] [--report]
```

- Drums and hats need no key.
- With no `--key`, no `--from-set` and no `--root`, the command exits 1 with "pass --key "E minor" or
  --from-set (reads the open set)". There is no silent F.
- `--from-set` runs the harmony read inside the daemon and uses its key and chords. If the read is
  not `confident`, it exits 1 and prints the alternatives so the key gets chosen by a person.
- `--root F1` still works for old usage. It means "F minor, octave 1" and logs a stderr note. It
  stays because scripts and CLAUDE.md examples use it.
- Without `--chords`, the style's progression is used in the given key. The output JSON then
  carries `"harmony": "assumed"`, so the assumption is visible.
- `hook` requires `--chords` or `--from-set`: a melody over guessed chords is exactly the failure
  described above.
- The output JSON gains a header: `{ key, chords, seed, plan, notes }`. `able notes` must still accept
  both the bare notes array and this object.

## Tests

- `parseKey` / `parseChords` round-trip with every supported quality. Garbage throws.
- `estimateKey` on an E minor progression rated against a constructed G major scale gives E minor
  or G major in the top 2, with the relative-key ambiguity reported, not hidden.
- `nameChord` on the exact pcs of each supported quality returns that quality.
- Tonal `gen` without a key exits 1. `gen ... --key "A major"` produces only scale tones on strong
  beats.
