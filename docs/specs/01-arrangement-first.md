# 01 - Arrangement first

## Problem

Justin arranges in the Arrangement view. The tools default to Session scenes: `loop.ts`,
`section.ts`, `pad-audition.ts` and `able notes --slot` all do. He corrected this 6 times
across both agents. Getting a loop into Arrangement needs either `arrange-build.ts` plus a
hand-written song yaml, or 12 separate `able notes --bar` calls.

There is also a correctness issue. `gen --bars 16` is not "the loop you heard four times",
because `humanise` runs across all 16 bars. 26 scripts write Arrangement clips by hand instead
of through `replaceArrangementClip`, and several of them delete clips without an ownership check
(see 05).

## Behaviour

### `able notes` gains tiling and an automatic position

```
able notes <track> --bar <B|auto> [--bars L] [--repeat K | --to-bar E] [--name s] [--force]
```

- `--bars L` is the loop length in bars. When it is omitted, use the notes' end rounded up to a
  whole bar, minimum 1.
- `--repeat K` writes ONE Arrangement clip of `L*K` bars containing K exact copies of the notes.
  The copies are identical, with no fresh humanise. `--to-bar E` means repeat until bar E
  (exclusive) and is an alternative to `--repeat`. Without either, one copy is written, as today.
- `--bar auto` picks the first whole bar after the last Arrangement clip on ANY track, plus one empty
  bar. It never overwrites anything. The chosen bar is printed in the output.
- All writes go through `replaceArrangementClip`, so they are ownership-safe, refuse foreign clips
  unless `--force`, and carry OWN_MARK.
- Output: `{track, bar, bars, clip}`, with 1-based bars as everywhere in `scripts/`.

### `able arrange` absorbs `arrange-build.ts`

```
able arrange <song.yaml> [--start 1] [--dry-run]
```

- Move the core of `scripts/arrange-build.ts` into `lib/arrange.ts`: validate the whole yaml first,
  tile clips shorter than the section, fail on longer ones, honour OWN_MARK.
- `scripts/arrange-build.ts` becomes a thin wrapper, and its usage header stays valid.
- `--dry-run` prints the plan (section, bars, which clips go where) and writes nothing.

### Show what was made

- Arrangement writers (`notes --bar`, `arrange`, and the round-2 `loop` and `audition`) switch Live to
  the Arranger view and move the playhead to the first written bar.
- Both happen only when the transport is stopped. Neither starts playback.
- If the view API is not reachable, skip it silently. It is a convenience, not a requirement.

### Session becomes opt-in

- New round-2 commands (`loop`, `audition`) write to Arrangement by default. `--scene N` sends them to
  Session.
- Existing scripts keep their flags. CLAUDE.md says Arrangement is the default destination (see 06).

## Tests (fake Live, `test/`)

- `--repeat 4` writes one clip of 4L bars, and the notes in copy k equal copy 1 shifted by k*L*4
  beats.
- `--bar auto` lands one bar after the latest clip end across tracks, including foreign clips.
- A foreign clip in range makes the command refuse without `--force`, and the clip is unchanged.
- `arrange --dry-run` writes nothing. A bad yaml fails before any write.
