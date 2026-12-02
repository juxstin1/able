// Lay a song out in the real Arrangement timeline, from scenes you've already built (loop.ts /
// section.ts). Reads the same song.yaml shape as arrange.ts, but instead of firing scenes live
// it takes each track's Session clip for that scene and copies it into the Arrangement at the
// right bar, back to back. This is what actually shows up when you open Arrangement View -
// arrange.ts only performs the scenes in real time and never touches the timeline.
// usage: node_modules/.bin/tsx scripts/arrange-build.ts <song.yaml> [--start 1]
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
// Exits non-zero on any problem, including a build that placed nothing.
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
import fs from "node:fs";
import YAML from "yaml";
import type { Track } from "ableton-js/ns/track";
import type { Clip } from "ableton-js/ns/clip";
import { withLive, print } from "../lib/live.js";
import { FORCE, isOurClip, tagOwned, partitionOverlap } from "../lib/midi.js";

interface Section {
  name: string;
  scene: number;
  bars: number;
}

const file = process.argv[2];
if (!file) throw new Error("usage: arrange-build.ts <song.yaml> [--start 1]");
const args = process.argv.slice(3);
const flag = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const startBar = Number(flag("start", "1"));
if (!Number.isInteger(startBar) || startBar < 1) throw new Error(`--start must be a whole bar number >= 1, got "${flag("start", "1")}"`);

const { sections } = (YAML.parse(fs.readFileSync(file, "utf8")) ?? {}) as { sections?: Section[] };
if (!Array.isArray(sections) || sections.length === 0) throw new Error(`${file}: no sections`);
sections.forEach((s, i) => {
  const at = `${file}: section ${i + 1} ("${s?.name}")`;
  if (!Number.isInteger(s?.scene) || s.scene < 1) throw new Error(`${at}: scene must be a whole number >= 1, got ${s?.scene}`);
  if (typeof s?.bars !== "number" || !(s.bars > 0)) throw new Error(`${at}: bars must be a positive number, got ${s?.bars}`);
});

interface Job { section: string; track: Track; trackName: string; clip: Clip; at: number; copies: number; clipLen: number; bars: number }

print(
  await withLive(async (live) => {
    const [tracks, scenes] = await Promise.all([live.song.get("tracks"), live.song.get("scenes")]);
    for (const s of sections) {
      if (s.scene > scenes.length) throw new Error(`section "${s.name}": scene ${s.scene} does not exist (the set has ${scenes.length})`);
    }

    // One read per track, hoisted out of the section loop: slots (has_clip rides in .raw) and
    // existing arrangement clips (name/start/end ride in .raw).
    const state = await Promise.all(
      tracks.map(async (t) => ({ t, name: t.raw.name, slots: await t.get("clip_slots"), arr: (await t.get("arrangement_clips")).map((c) => c.raw) })),
    );

    // Plan and validate everything before writing anything.
    const jobs: Job[] = [];
    const skipped: { section: string; track: string }[] = [];
    const problems: string[] = [];
    const doomed = new Map<string, { track: Track; ids: Set<string> }>();
    let cursor = (startBar - 1) * 4;
    for (const s of sections) {
      const total = s.bars * 4;
      for (const st of state) {
        const slot = st.slots[s.scene - 1];
        if (!slot || !slot.raw.has_clip) {
          skipped.push({ section: s.name, track: st.name });
          continue;
        }
        const clip = (await slot.get("clip"))!;
        const clipLen = await clip.get("length"); // loop length - what a scene held for `bars` bars repeats
        const copies = total / clipLen;
        if (!(clipLen > 0) || copies < 1 || Math.abs(copies - Math.round(copies)) > 1e-6) {
          problems.push(
            `"${s.name}" / "${st.name}": clip is ${clipLen} beats, section is ${total} beats (${s.bars} bars) - ` +
              (copies < 1 ? "clip is longer than the section and can't be trimmed over the API" : "section is not a whole number of clip lengths") +
              `; change bars or the clip`,
          );
          continue;
        }
        const { ours, foreign } = partitionOverlap(st.arr, cursor, cursor + total);
        if (foreign.length && !FORCE) {
          problems.push(`"${s.name}" / "${st.name}": would overlap ${foreign.map((c) => `"${c.name}" (beats ${c.start_time}-${c.end_time})`).join(", ")}, not made by these tools (--force to replace)`);
          continue;
        }
        const list = FORCE ? [...ours, ...foreign] : ours;
        if (list.length) {
          const d = doomed.get(st.name) ?? { track: st.t, ids: new Set<string>() };
          list.forEach((c) => d.ids.add(c.id));
          doomed.set(st.name, d);
        }
        jobs.push({ section: s.name, track: st.t, trackName: st.name, clip, at: cursor, copies: Math.round(copies), clipLen, bars: s.bars });
      }
      cursor += total;
    }
    if (problems.length) throw new Error(`nothing written. ${problems.length} problem(s):\n  ` + problems.join("\n  "));
    if (jobs.length === 0) throw new Error(`nothing to place: no track has a clip in any of scenes ${[...new Set(sections.map((s) => s.scene))].join(", ")}`);

    for (const d of doomed.values()) for (const id of d.ids) await d.track.deleteClip(id);

    const placed: { section: string; track: string; startBeat: number; bars: number; copies: number }[] = [];
    for (const j of jobs) {
      for (let k = 0; k < j.copies; k++) {
        const dup = await j.track.duplicateClipToArrangement(j.clip, j.at + k * j.clipLen);
        // Mark it ours even if the Session clip was hand-made, so a rebuild can replace it.
        if (!isOurClip(j.clip.raw.name)) await dup.set("name", tagOwned(j.clip.raw.name));
      }
      placed.push({ section: j.section, track: j.trackName, startBeat: j.at, bars: j.bars, copies: j.copies });
    }

    await live.application.view.showView("Arranger");
    await live.song.set("current_song_time", (startBar - 1) * 4);

    return { placed, skipped, replaced: [...doomed.values()].reduce((n, d) => n + d.ids.size, 0), endBeat: cursor, endBar: cursor / 4 + 1 };
  }),
);
