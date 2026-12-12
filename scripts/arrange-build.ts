// Lay a song out in the real Arrangement timeline, from scenes you've already built (loop.ts /
// section.ts). Reads the same song.yaml shape as arrange.ts, but instead of firing scenes live
// it takes each track's Session clip for that scene and copies it into the Arrangement at the
// right bar, back to back. This is what actually shows up when you open Arrangement View -
// arrange.ts only performs the scenes in real time and never touches the timeline.
// usage: node_modules/.bin/tsx scripts/arrange-build.ts <song.yaml> [--start 1] [--dry-run] [--force]
// Same as `able arrange <song.yaml> [--start 1] [--dry-run]`, which is faster; the work is in lib/arrange.ts.
//
// song.yaml:
//   sections:
//     - name: Intro
//       scene: 1     # 1-based scene index, matches loop.ts/section.ts --scene
//       bars: 8
//
// --start is the 1-based bar the first section lands on (default bar 1 / beat 0). Sections are
// placed back to back after that in the order given, each `bars` long. Any track with no clip
// in a section's scene is skipped for that section - it just leaves a gap there, same as Session.
//
// Length: a Session scene held for `bars` bars loops each clip, so a clip shorter than `bars` is
// tiled to fill them (it must divide evenly - otherwise the last copy would run into the next
// section, so that fails). A clip longer than `bars` would be cut off by Session playback, but an
// Arrangement clip can't be trimmed over this API, so that fails too: change `bars` or the clip.
// Everything is checked before anything is written. Existing Arrangement clips in the way are
// replaced only if these tools made them; a foreign one aborts the build (--force overrides).
// --dry-run prints the plan (which clip goes where, how many copies) and writes nothing.
// Exits non-zero on any problem, including a build that placed nothing. When the transport is
// stopped it switches Live to the Arranger and puts the playhead on --start; it never plays.
//
// Automation: Live's Arrangement automation lives on the track, not in a clip, and the API has
// no write path for it (see automate.ts's header - ableton-js's Clip.createAutomationEnvelope is
// an unimplemented stub, and even a working one only applies to Session clips; Arrangement clips
// return null for automation_envelope()). To bake a song.yaml `automation:` move into the
// Arrangement for real: arm the track, turn on arrangement overdub (Song.arrangement_overdub),
// position the transport at the section's start beat, start recording, and run automate.ts's
// runAutomation concurrently - Live's own recording captures the puppeteered moves as genuine
// automation. Not wired up here yet; ask for it if you want a section run that does this end to
// end (it needs the transport actually rolling in record mode, so it plays out in real time).
import { withLive, print } from "../lib/live.js";
import { FORCE } from "../lib/midi.js";
import { arrangeSong, readSong } from "../lib/arrange.js";

const file = process.argv[2];
if (!file || file.startsWith("--")) throw new Error("usage: arrange-build.ts <song.yaml> [--start 1] [--dry-run] [--force]");
const args = process.argv.slice(3);
const flag = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const startBar = Number(flag("start", "1"));
if (!Number.isInteger(startBar) || startBar < 1) throw new Error(`--start must be a whole bar number >= 1, got "${flag("start", "1")}"`);

const sections = readSong(file); // the whole yaml is validated before Live is touched
print(await withLive((live) => arrangeSong(live, sections, { startBar, force: FORCE, dryRun: args.includes("--dry-run") })));
