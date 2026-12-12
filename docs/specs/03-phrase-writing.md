# 03 - Phrase-based writing

## Problem (measured offline: 8 bars, seeds 1/2/3/7/11, quantised to 16ths)

1. **Seeds don't change the writing.** ukg, house and boombap give 1 distinct result per part
   across 5 seeds. The seed only moves ±5 velocity and ±0.01 beat of jitter.
2. **Whole bars repeat.**
   - House drums, hats and bass are `AAAAAAAA`. The house bass is one pitch for 64 notes.
   - UKG drums are `ABACABAC`, so bar 8 equals bar 4.
   - UKG bass is 8 notes with one rhythm, velocity fixed at 105, every onset on a kick.
3. **No fills.** `hatFill`/`drumFill` exist, but no style calls them.
4. **Bug:** `chords()` stretches the progression over `--bars`. At `--bars 8` the UKG skank is
   silent every other bar (`16 0 16 0 ...`), and boombap has the same bug.
5. **Parallel root-position 7ths.** Every voice moves +5. The kept
   `loop:ukg-chords-first-132-emin` used Em9/Cmaj9/Am11 cluster voicings.
6. **No melody generator.**

Compared with the 12-02 note study (`learn/edm-ukg-2026-12-02/`):
- The references repeat *pitches inside a short cell*: 53% immediate repeats, ≤3 pitch classes,
  mostly on 8ths.
- The generators repeat *whole bars*.
- The rejected 12-02 melody did neither: 8% repeats, 6 pitch classes, a new pitch almost every note.

Treat this as a hypothesis for the ear. The study itself says the reason for the rejection is
unestablished.

## Design

### Shared phrase plan: `lib/phrase.ts`

`plan(seed, bars = 8, section?)` returns one role per bar, from
`est | rep | turn | ans | end`, e.g. `est rep est turn est rep ans end`.

- Every part reads the same plan, so variation lands on the same bars across drums, bass and keys.
- Change budget:
  - `rep`: 0 changes vs its source bar;
  - `turn`: ≤2 events changed;
  - `end`: ≤4 events changed, plus a fill or a gap.
- **The seed picks structure:** cell template, departure, ending, fill. Humanise is a separate final
  pass with its own derived seed.
- **Determinism:** same seed, same output. Different seeds give ≥6 of 10 distinct quantised results
  for ukg drums, bass and hook.
- **Length:** plans for 4 bars use the first half's shape (`est rep turn end`). Longer requests repeat
  the 8-bar plan, and the last bar is always `end`.

### Drums and hats (ukg, house)

- **Kept skeleton stays default.** The kept loops `ukg-7` and `ukg-11` (`graph/loops.yaml`) use kick
  on 1 and the and-of-2 (beat 1.5).
- **Add `kick: "classic"`** (0 and 2.5) as an option. It is the corroborated claim
  `the-2-step-kick-skeleton-is-kick`, offered in auditions, not forced. `kick: "four"` is
  four-on-the-floor.
- **Kick and snare are never swung** (claim C09). Snare and clap sit on 1 and 3 (0-based beats).
- **`turn` bars:** ±1 ghost or rim hit, or a seeded pickup kick (3.75 or 1.75).
- **`end` bars:** `hatFill`/`drumFill` over the last 1-2 beats, or a half-beat gap. Gaps before drops
  were kept (`cascade/drop1`).
- **Hat accent map** [general]: downbeats 100-110, 8th offbeats 85-95, off-16ths 55-70. Swing only
  the off-16ths. The seed places the open hats.

### Bass

- **Inputs:** key, chord timeline (`lib/harmony.ts`), kick onsets from the drum plan, and
  `mode: pocket | rolling | held` (default `pocket` for ukg, `rolling` for house).
- **Cell:** a 2-bar question with 3-6 onsets per bar, drawn from seeded 16th templates.
  - The first onset of each bar is the chord root.
  - Departures: the octave, the 5th, the b7, or a semitone approach to the next root.
  - 2-4 pitch classes per cell.
- **Form over 8 bars:**
  - Q;
  - A, which is Q with an altered ending;
  - Q over the next harmony;
  - A′, which ends with an octave accent or a gap before bar 9.
  - One dimension changes per variant (claim C07).
- **Kick relationship:** `pocket` biases onsets to the 16th after a kick and to 8th offbeats,
  targeting 25-50% of onsets on kicks. The study rejects a never-coincide rule. `rolling` and
  `held` may sustain through kicks.
- **Durations:** every bar has at least one long note (≥0.75 beat) and one short (≤0.3).
- **Register:** the lowest note is ≥ MIDI 28 (41.2 Hz). Octave flicks are ≤ +12.
- **Velocity:** anchors 105-115, departures 80-95, the A′ landing +8.
- **The bass sound stays whatever the style loads.** "basses are good" was about the sound; only the
  writing changes.

### Chords and keys

- **Fix:** the progression index is `bar % len` with an explicit `chordsPerBar`. No silent bars.
- **Voicing:** 7ths and 9ths, with the root left to the bass (cluster voicings).
  - Choose each next voicing by least total movement, ≤4 semitones per voice (claim C04).
  - The top voice stays in MIDI 64-76.
- **Rhythm:** a 2-step stab template.
  - On `turn` and `end` bars, shorten or drop the last stab to leave room.
  - Offbeat stabs sit 10-15 velocity lower.
- **Major keys work.** The progression comes from the key's mode, not a hard-coded minor.

### Hook (new part, opt-in, never added automatically)

- **Inputs:** key and chord timeline (required), register (default MIDI 67-79), bass notes, and
  `overlap | hocket`.
- **Motif (1 bar):** 4-6 attacks.
  - Rhythm: ≥90% on 8ths, mostly 0.5 beat long, entering at 0.5, 0.75 or 1.0, never on the
    downbeat.
  - Shape: an anchor chord tone repeated 2-3 times, then a step or minor-3rd departure, then a
    stepwise return (Kammy).
  - Range: ≤3 pitch classes and ≤5 semitones in span.
- **Moving harmony:** keep the anchor while it is a chord tone or a 7th/9th (Winny). Otherwise move
  to the nearest chord tone. Non-chord tones appear only as passing or neighbour tones.
- **Form (2-bar units):**
  - A (cell + space);
  - A′ (≤2 notes changed in its second half, a new landing tone);
  - A;
  - A″, which anticipates bar 9 at beat 3.75 and sustains across it (Delilah).
- **`hocket` never shares an onset with the bass.**
- **Velocity** [general]: anchors ~85, the peak ~100, the landing ~95.

### Backward compatibility

- Old exported functions (`bassline`, `chords`, `kickSnare`, ...) keep their signatures, so the 100
  scripts still compile and run.
- `STYLES[x].bass` / `.keys` / `.drums` / `.hats` switch to the phrase engine, so `loop.ts`,
  `section.ts` and `gen` all improve.
- `able gen ... --legacy` (round 2) reproduces the old output for old loop records.

## Offline checks: `test/phrase.test.ts`, also printed by `gen --report`

Seeds 1-10, 8 bars, quantised to 16ths.

- **Determinism:** same seed gives identical output. ≥6/10 distinct for ukg drums, bass and hook.
- **Form:** bars 1 and 5 share the motif (≥80% onset+interval match). Bar 4 ≠ bar 1, bar 8 ≠ bar 4.
  3-6 distinct bars in 8.
- **Drums:** zero swing offset on kick and snare. Fill notes sit in the last 1-2 beats of bar 8.
  Bar 4 differs from bar 1 by ≤3 hits.
- **Bass:**
  - ≥2 distinct bar rhythms, and 2-4 pitch classes per cell;
  - the first onset of each bar is the chord root;
  - onsets on kicks fall within 25-50% in `pocket`;
  - lowest note ≥28, and velocity range ≥20.
- **Keys:** every bar has an onset (catches bug 4). ≤4 semitones of movement per voice. The top voice
  stays below the hook register.
- **Hook:**
  - pitch repeat ratio ≥0.3;
  - in A, ≤3 pitch classes and ≤5 semitones of span;
  - ≥90% of onsets on 8ths;
  - notes ≥0.5 beat are chord tones or 7ths/9ths, and the bar-8 landing is a chord tone;
  - zero onsets shared with the bass in `hocket`.

These thresholds come from 24 transcribed notes and are starting points. Passing them proves the
generator follows this spec, not that it sounds good.
