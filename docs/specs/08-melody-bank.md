# 08 - Melody bank: learn from famous melodies (proposed 2026-12-12, Justin's idea)

## Idea

Learn to write the way real tracks do by studying their actual notes. That means hooks, basslines,
chord parts and vocal lines from famous tracks, kept per instrument role. The writing engine
(spec 03) then borrows their *shapes* instead of following rules built on 24 transcribed notes.

## Why it fits

- Pitched writing is what gets binned (spec README, problem 2).
- The 12-02 note study already showed that real hooks repeat a pitch inside a short cell, and the
  rejected melodies didn't. That came from only 6 songs. A bank of 30-50 gives the engine real
  numbers instead of a hunch.

## Sources, in order of trust

1. **Hooktheory public song pages.** Community transcriptions of melody + chords, with key and
   section. Already used and cached in the 12-02 study (`out/learn/theory-sites/`). They are not
   verified against the recording, so they carry that caveat.
2. **MIDI he owns or licenses.** For example Splice MIDI packs: the Splice MCP is connected.
3. **Piano-roll tutorial frames** (`learn-fetch.py`). Visual estimates only.
4. **Later: his own voice.** Hum a melody, then transcribe it.

## Store: `learn/melodies/<artist>-<title>-<section>-<role>.yaml`

Each file holds:
- artist, title, section;
- role: `hook | bass | chords | vocal | lead`;
- key, bpm;
- source URL + revision/hash;
- confidence;
- notes as scale degree + octave + start beat + length, so every melody is key-independent.

### Exact file format (the collector and the code both follow this)

```yaml
id: fred-again-delilah-chorus-hook        # = file name without .yaml; lowercase, dashes
artist: "Fred again.."
title: "Delilah (pull me out of this)"
section: chorus                           # intro | verse | pre | chorus | drop | breakdown | outro | loop
role: hook                                # hook | bass | chords | vocal | lead
genre: [uk-garage, house]                 # free tags
key: "Bb major"                           # parseKey() format (lib/harmony.ts)
bpm: 135
bars: 4                                   # length of this excerpt
source:
  kind: hooktheory                        # hooktheory | midi | piano-roll | ear
  url: "https://..."
  revision: "..."                         # tab revision id or page date, when there is one
  retrieved: 2026-12-12
  sha256: "..."                           # of the cached raw response under out/learn/melodies/
confidence: community-transcription       # community-transcription | licensed-midi | visual-estimate | ear
notes:                                    # key-independent: st = semitones above the key's tonic (negative ok)
  - { st: 0, start: 0.5, len: 0.5 }       # start/len in beats from the excerpt start
chords:                                   # optional, same convention
  - { root_st: 0, quality: "m7", start: 0, len: 4 }
remarks: "free text: what is notable, known transcription doubts"
```

## Analysis (offline)

Per melody:
- pitch-class count, repeat ratio, span, onset grid, entry beat;
- contour and cell length;
- how many long notes land on chord tones.

Aggregate these per role and genre. The aggregates replace spec 03's 24-note thresholds.

## Use

- **`able melodies [--role hook] [--artist "Fred again.."]`:** lists the bank.
- **`able gen <style> hook --like <id>`:** takes a reference cell's rhythm and contour shape, and
  re-pitches it into his key and chords.
- **`able audition <style> hook --vary like`:** four variants, each shaped on a different reference.

## The line not to cross

Study the originals freely, but never put a famous melody in his track as-is. `--like` must change
the interval content: at least 40% of the interval steps differ from the reference. A test enforces
this, so the result is "in the shape of", not a transposed copy. That keeps his releases clean.

## Build order

1. Research agent: pull 30-50 hook/bass/chord sections from his reference artists (Fred again..,
   Sammy Virji, FISHER, Bicep, John Summit) and UKG/house classics, into the store, with sources.
2. Analysis, then threshold update in `lib/phrase.ts`.
3. `--like`, `melodies`, `--vary like`.
