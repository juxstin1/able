// Arrangement placement shared by `able arrange`, `able notes --bar auto` and scripts/arrange-build.ts.
//
// arrangeSong: lay a song.yaml out in the real Arrangement timeline from scenes already built
// (loop.ts / section.ts). Each section's Session clips are copied into the Arrangement at the right
// bar, back to back. A clip shorter than its section is tiled to fill it (it must divide evenly, or
// the last copy would run into the next section); a longer one fails, because an Arrangement clip
// cannot be trimmed over this API. A track with no clip in a section's scene is skipped there - a
// gap, same as Session. Everything is checked before anything is written. Arrangement clips in the
// way are replaced only if these tools made them (OWN_MARK); a foreign one aborts the build unless
// force. Placed copies are tagged ours so a rebuild can replace them.
//
// song.yaml:
//   sections:
//     - name: Intro
//       scene: 1     # 1-based scene index, matches loop.ts/section.ts --scene
//       bars: 8
import fs from "node:fs";
import YAML from "yaml";
import type { Ableton } from "ableton-js";
import type { Track } from "ableton-js/ns/track";
import type { Clip } from "ableton-js/ns/clip";
import { FORCE, OWN_MARK, isOurClip, tagOwned, partitionOverlap } from "./midi.js";
import { showArrangement } from "./song.js";

export interface Section {
  name: string;
  scene: number; // 1-based
  bars: number;
}

/** Parse and validate a song.yaml. Throws `<label>: ...` on bad YAML or a bad section; never touches Live. */
export function parseSong(text: string, label = "song.yaml"): Section[] {
  let doc: unknown;
  try {
    doc = YAML.parse(text);
  } catch (e) {
    throw new Error(`${label}: not valid YAML: ${(e as Error).message}`);
  }
  const sections = (doc as { sections?: unknown } | null)?.sections;
  if (!Array.isArray(sections) || sections.length === 0) throw new Error(`${label}: no sections`);
  return sections.map((s: any, i) => {
    const at = `${label}: section ${i + 1} ("${s?.name}")`;
    if (!Number.isInteger(s?.scene) || s.scene < 1) throw new Error(`${at}: scene must be a whole number >= 1, got ${s?.scene}`);
    if (typeof s?.bars !== "number" || !(s.bars > 0)) throw new Error(`${at}: bars must be a positive number, got ${s?.bars}`);
    return { name: s.name === undefined || s.name === null ? `section ${i + 1}` : String(s.name), scene: s.scene, bars: s.bars };
  });
}

/** Read and validate a song.yaml from disk. `label` is what errors call it (default: the path). */
export function readSong(file: string, label = file): Section[] {
  if (!fs.existsSync(file)) throw new Error(`${label}: no such file`);
  return parseSong(fs.readFileSync(file, "utf8"), label);
}

export interface ArrangeOpts {
  startBar?: number; // 1-based bar the first section lands on (default 1)
  force?: boolean; // replace foreign Arrangement clips in the way (default: --force on the command line)
  dryRun?: boolean; // plan and validate against the set, write nothing
}
export interface Placement {
  section: string;
  track: string;
  clip: string; // the Session clip's name, OWN_MARK stripped
  bar: number; // 1-based first bar
  bars: number; // section length
  copies: number; // how many times the clip is tiled to fill it
}
export interface ArrangeResult {
  dryRun?: true;
  placed: Placement[]; // dry run: what would be placed
  skipped: { section: string; tracks: string[] }[]; // tracks with no clip in that section's scene
  replaced: number; // our clips deleted to make room (dry run: would be)
  endBeat: number;
  endBar: number; // 1-based bar right after the last section
}

interface Job extends Placement {
  target: Track;
  source: Clip;
  at: number; // start beat
  clipLen: number;
}

const clean = (n: string) => n.replace(OWN_MARK, "");

export async function arrangeSong(live: Ableton, sections: Section[], opts: ArrangeOpts = {}): Promise<ArrangeResult> {
  const startBar = opts.startBar ?? 1;
  if (!Number.isInteger(startBar) || startBar < 1) throw new Error(`--start must be a whole bar number >= 1, got "${startBar}"`);
  const force = opts.force ?? FORCE;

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
  const skipped: ArrangeResult["skipped"] = [];
  const problems: string[] = [];
  const doomed = new Map<string, { track: Track; ids: Set<string> }>();
  let cursor = (startBar - 1) * 4;
  for (const s of sections) {
    const total = s.bars * 4;
    const gaps: string[] = [];
    for (const st of state) {
      const slot = st.slots[s.scene - 1];
      if (!slot || !slot.raw.has_clip) {
        gaps.push(st.name);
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
      if (foreign.length && !force) {
        problems.push(`"${s.name}" / "${st.name}": would overlap ${foreign.map((c) => `"${clean(c.name)}" (beats ${c.start_time}-${c.end_time})`).join(", ")}, not made by these tools (--force to replace)`);
        continue;
      }
      const list = force ? [...ours, ...foreign] : ours;
      if (list.length) {
        const d = doomed.get(st.t.raw.id) ?? { track: st.t, ids: new Set<string>() };
        list.forEach((c) => d.ids.add(c.id));
        doomed.set(st.t.raw.id, d); // keyed by id: two tracks may share a name
      }
      jobs.push({ section: s.name, track: st.name, clip: clean(clip.raw.name), bar: cursor / 4 + 1, bars: s.bars, copies: Math.round(copies), target: st.t, source: clip, at: cursor, clipLen });
    }
    if (gaps.length) skipped.push({ section: s.name, tracks: gaps });
    cursor += total;
  }
  if (problems.length) throw new Error(`nothing written. ${problems.length} problem(s):\n  ` + problems.join("\n  "));
  if (jobs.length === 0) throw new Error(`nothing to place: no track has a clip in any of scenes ${[...new Set(sections.map((s) => s.scene))].join(", ")}`);

  const placed = jobs.map(({ section, track, clip, bar, bars, copies }) => ({ section, track, clip, bar, bars, copies }));
  const replaced = [...doomed.values()].reduce((n, d) => n + d.ids.size, 0);
  const tail = { endBeat: cursor, endBar: cursor / 4 + 1 };
  if (opts.dryRun) return { dryRun: true, placed, skipped, replaced, ...tail };

  for (const d of doomed.values()) for (const id of d.ids) await d.track.deleteClip(id);
  for (const j of jobs) {
    for (let k = 0; k < j.copies; k++) {
      const dup = await j.target.duplicateClipToArrangement(j.source, j.at + k * j.clipLen);
      // Mark it ours even if the Session clip was hand-made, so a rebuild can replace it.
      if (!isOurClip(j.source.raw.name)) await dup.set("name", tagOwned(j.source.raw.name));
    }
  }
  await showArrangement(live, (startBar - 1) * 4);
  return { placed, skipped, replaced, ...tail };
}

/**
 * The 1-based bar `--bar auto` writes at: the first whole bar after the latest Arrangement clip end
 * on ANY track (foreign clips included), plus `gapBars` empty bars. Bar 1 when the Arrangement is
 * empty. Reads only, so it can never overwrite anything.
 */
export async function nextFreeBar(live: Ableton, gapBars = 1): Promise<number> {
  const tracks = await live.song.get("tracks");
  // A track that cannot list Arrangement clips (none can on some track kinds) holds none.
  const lists = await Promise.all(tracks.map((t) => t.get("arrangement_clips").catch(() => [] as Clip[])));
  let end = 0;
  for (const l of lists) for (const c of l) end = Math.max(end, c.raw.end_time);
  if (end <= 0) return 1;
  return Math.ceil(end / 4 - 1e-6) + 1 + gapBars; // tolerance: an end of 32.0000001 is still bar 9
}

// ---- Pre-checks for multi-clip writers (loop, audition): look at EVERY target before writing ANY,
// so a foreign clip in one part's range refuses the whole command and the set is never half-rewritten.

export interface ArrTarget { track?: Track; name: string; start: number; beats: number } // track undefined = not created yet (empty)
export interface SlotTarget { track?: Track; name: string; slot: number }

/** Throws "nothing written: ..." naming every foreign clip in any target range, unless force. */
export async function checkArrangementTargets(targets: ArrTarget[], force = FORCE): Promise<void> {
  if (force) return;
  const hits: string[] = [];
  const cache = new Map<Track, Clip[]>(); // one read per track, however many targets it holds
  for (const t of targets) {
    if (!t.track) continue;
    if (!cache.has(t.track)) cache.set(t.track, await t.track.get("arrangement_clips"));
    const clips = cache.get(t.track)!.map((c) => c.raw);
    for (const c of partitionOverlap(clips, t.start, t.start + t.beats).foreign)
      hits.push(`"${clean(c.name)}" on "${t.name}" (bars ${c.start_time / 4 + 1}-${+(c.end_time / 4).toFixed(2)})`);
  }
  if (hits.length) throw new Error(`nothing written: ${[...new Set(hits)].join(", ")} - not made by these tools. Pick another --bar (or --bar auto), or --force to replace.`);
}

/** The Session version: a foreign clip in any target slot refuses everything, unless force. */
export async function checkSessionTargets(targets: SlotTarget[], force = FORCE): Promise<void> {
  if (force) return;
  const hits: string[] = [];
  for (const t of targets) {
    if (!t.track) continue;
    const slot = (await t.track.get("clip_slots"))[t.slot];
    if (!slot?.raw.has_clip) continue;
    const clip = await slot.get("clip");
    if (clip && !isOurClip(clip.raw.name)) hits.push(`"${clean(clip.raw.name)}" on "${t.name}" (scene ${t.slot + 1})`);
  }
  if (hits.length) throw new Error(`nothing written: ${hits.join(", ")} - not made by these tools. Pick another --scene, or --force to replace.`);
}
