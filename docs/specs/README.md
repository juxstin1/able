# Able upgrade specs (2026-12-12)

The goal is less fighting the tool and more music. Every spec below starts from something that went
wrong in a real session. The evidence came from three research passes: the prompt history (169
prompts, Sep to Dec), the Codex sessions, memory notes, `graph/verdicts.yaml`, the bug audit, and
offline measurements of what the generators actually output.

## What kept going wrong, in plain words

1. **Parts landed in Session view.** Justin works in Arrangement. He corrected this 6 times:
   "stop with the stuff in session view, i want to see it in an arrangement".
2. **Generated bass, chords and melody got binned.** Drums and audition banks got keeps; pitched
   writing got bins, in at least 7 sessions: "its just a bunch of 1 note midis". Measured:
   - seeds change nothing for ukg/house;
   - whole bars repeat (house bass is one pitch for 64 notes);
   - the UKG keys go silent every other bar at `--bars 8` (a bug).
3. **Parts were written without reading the set's key and chords.** "READ THE CHORDS IN MY TRACK".
   Every generator silently defaults to F.
4. **Too many guessed layers at once.** "stop placing shit everywhere just to say u placed something".
5. **Misread producer shorthand.** "bass drum" was taken to mean bass, and "base" was taken to mean
   bass too.
6. **Long, number-heavy reports, and Live playing when nobody asked.**

What he loved, and what this upgrade keeps:
- **Audition banks with one-word verdicts:** 223 in one day, which became "the bad boy list".
- **Chops cut from his own voice.**
- **His own material arranged into a song.**
- **Research runs.**

## The specs

| # | spec | fixes | built this round |
|---|---|---|---|
| 01 | [Arrangement first](01-arrangement-first.md) | 1, 4 | yes |
| 02 | [Read the set before writing](02-read-before-write.md) | 3 | yes |
| 03 | [Phrase-based writing](03-phrase-writing.md) | 2 | yes |
| 04 | [Audition and verdicts in the CLI](04-audition-and-verdicts.md) | 2, 4 (keeps what he loved) | yes |
| 05 | [Safety and housekeeping](05-safety.md) | 6, plus CLI bugs | yes |
| 06 | [Working with Justin](06-working-with-justin.md) | 4, 5, 6 | yes (docs + CLAUDE.md) |
| 07 | [Later](07-later.md) | recipe builder, audio staging, Splice, Serum | no, spec only |
| 08 | [Melody bank](08-melody-bank.md) | 2: learn from real melodies, per instrument | yes: 50 excerpts, --like, hook writer retuned from them |
| 09 | [Real sounds](09-real-sounds.md) | sound choice: sourced Drift/Meld/Operator/Wavetable recipes | code yes; recipes researched; NOT yet run in Live |

## Build order

- **Round 1, in parallel, on separate files:**
  - phrase engine + harmony library (02 lib, 03);
  - Arrangement CLI + verdicts (01, 04 verdict half);
  - safety (05);
  - docs (06).
- **Round 2, which needs round 1's engine:** `able harmony`, `gen --key/--chords/--from-set/--report`,
  `able loop`, `able audition`.
- **Acceptance:** `pnpm test` and `tsc` stay green, and every spec's offline checks pass. Passing
  checks proves the code does what the spec says. It does not prove the music is good; only
  Justin's audition decides that.
