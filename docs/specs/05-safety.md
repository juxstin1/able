# 05 - Safety and housekeeping

## Problem

**Live side effects he didn't ask for:**
- "i said stop fucking playing them bro";
- "u made about 200k points on it";
- "check the project dont touch it";
- "it crashed my ableton".

The December bug audit fixed 37 of 39 items in `lib/`. Since then, scripts that bypass `lib/` have
brought the same bugs back. The CLI also has two ownership bugs and a few silent-success paths.

## Fixes

### CLI path and ownership bugs

- **Owned clips can't be addressed by name.** `pick` (lib/cli/refs.ts) compares with `.trim()`,
  which does not strip the zero-width OWN_MARK, so `get track[Bass].arr[ukg-7 drums]` fails on every
  clip the tools made. Compare names with OWN_MARK stripped on both sides.
- **Renaming disowns a clip.** `set ...clip.name foo` (lib/cli/path.ts) writes the bare text and
  drops OWN_MARK, so later writes treat the clip as foreign. When the clip was ours, keep the mark on
  the new name.
- **`tune` silently succeeds on typos.** It clamps and exits 0 with `unknown: [...]`.
  - An unknown param name must exit 1 and apply NOTHING. The error lists the unknown names and the 3
    closest real names for each.
  - A clamped value is still applied, and `clamped: [{name, asked, set}]` appears in the output.
- **`new-track --audio` on an existing MIDI track (or the reverse)** silently returns the wrong
  type. Make it exit 1 with "track X exists and is MIDI".

### Scripts that delete without an ownership check

Route these through `clearArrangementRange` / `replaceArrangementClip` (lib/midi.ts), which check
ownership and measure clip spans correctly:
- `scripts/build-14.ts` (lines ~54, ~64);
- `scripts/place-notes.ts` (~43-49);
- `scripts/four-floor-build.ts` (~55);
- `scripts/offbeat-bass.ts` (~41);
- `scripts/section-bass-in.ts` (~32, ~48).

Each must refuse a foreign clip unless `--force`, and every clip it writes carries OWN_MARK.

### Load race in the core path

`scripts/loop.ts` (~52) and `scripts/section.ts` (~64) call `loadOnTrack` and then
`setParams(t, "Operator")` at once. That throws "no device" if the load lags. Use `loadAndConfirm`
(lib/browser.ts) before `setParams`.

### New housekeeping commands (`lib/cli/house.ts`)

```
able clear <track> (--bar B [--bars N] | --slot N | --all-own) [--force]
able mute <ref> [<ref>...] [--except] [--off]
able log [--last 10]
```

- **`clear`** deletes only our clips (OWN_MARK) in the range or slot, unless `--force`. It returns
  what it removed and what it skipped as foreign. `--all-own` removes every own clip on that track,
  in both Arrangement and Session.
- **`mute`** mutes the named tracks. `--except` mutes every track NOT named. `--off` unmutes. It
  returns the before/after state so the change can be undone by hand.
- **`log`** reads `out/able-journal.jsonl`. The daemon appends one line per command that wrote to
  Live: time, argv, ok/error, and a short result. Read-only commands are not logged. This answers
  "what did you just do to my set".

### `batch` becomes one undo step

Wrap `batch` in `song.begin_undo_step` / `end_undo_step` when the API exposes them, so one Ctrl+Z
undoes the whole batch. If they are not exposed, skip silently. A `finally` always closes the
step.

## Tests

- **Owned clip names:** `get` addresses an owned clip by its visible name. Renaming keeps
  OWN_MARK.
- **`tune`:** a typo exits 1 and changes no param.
- **`clear`:** removes own clips and leaves foreign ones in place unless `--force`. `mute --except`
  mutes the right set.
- **Journal:** gets a line for a write command and none for `status`.
- **Scripts:** keep `tsc` clean. They need Live, so they are not unit-tested; review the diff.
