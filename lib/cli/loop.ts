// `able loop`: a whole style loop - drums, bass and keys written from ONE shared plan - into the
// Arrangement (default) or a Session scene. Absorbs scripts/loop.ts. Order matters and is the point:
//   1. everything offline first: flags, key (no silent F), the notes of every part
//   2. read the set; check every target range for foreign clips BEFORE writing anything
//   3. only then create missing tracks (+ instrument, + bass preset after the load is confirmed), write clips
// so a refusal never leaves the set half-rewritten. Never fires a scene or starts the transport.
import type { Ableton } from "ableton-js";
import type { Track } from "ableton-js/ns/track";
import { loadAndConfirm, type Root } from "../browser.js";
import { padsFor } from "../kits.js";
import { pushClip, replaceArrangementClip, writeMidi } from "../midi.js";
import { plan, writePart, type Part } from "../phrase.js";
import { ensureScenes, setParams, showArrangement } from "../song.js";
import { OP_808, OP_PULSE, STYLES } from "../styles.js";
import { recordLoop } from "../taste.js";
import { checkArrangementTargets, checkSessionTargets, nextFreeBar } from "../arrange.js";
import { chooseHarmony } from "./harmony.js";
import { KICKS, wholeBars } from "./notes.js";
import { parseArgs, num, str, oneOf, type Parsed } from "./args.js";
import type { Command } from "./types.js";

export interface LoadSpec {
  root: Root;
  segs: string[];
  uri?: string;
  preset?: Record<string, number>; // applied to the loaded device once loadAndConfirm has seen it
}

/** What a new track for this part gets: the style's kit, Operator + its bass preset, or the keys device. */
export function styleInstrument(style: string, part: Part, kit: string): LoadSpec {
  const st = STYLES[style];
  if (part === "drums" || part === "hats") return { root: "drums", segs: [kit] };
  if (part === "bass") return { root: "instruments", segs: ["Operator"], preset: st.bassInstrument === "operator-808" ? OP_808 : OP_PULSE };
  return { root: "instruments", segs: st.keysDevice }; // keys, keysCalm, and hook (the style has no lead instrument)
}

/**
 * The named MIDI track, created if missing. A new track (or an existing one with no devices - a load
 * that failed halfway) gets `load`, then its preset. A failed load does not stop the notes: it comes
 * back as a warning, and the next run retries it.
 */
export async function ensureTrack(live: Ableton, name: string, load: LoadSpec | undefined, tracks: Track[]): Promise<{ track: Track; created: boolean; loaded?: string; warning?: string }> {
  let track = tracks.find((t) => t.raw.name === name);
  const created = !track;
  if (!track) {
    // No re-read loop after creating: Live applies this a tick after it answers (lib/song.ts ensureScenes).
    track = await live.song.createMidiTrack(-1);
    await track.set("name", name);
  }
  if (!load || (!created && (await track.get("devices")).length > 0)) return { track, created };
  try {
    const loaded = await loadAndConfirm(live, track, load.root, load.segs, load.uri);
    if (load.preset) await setParams(track, loaded, load.preset);
    return { track, created, loaded };
  } catch (e) {
    return { track, created, warning: `"${name}": loading ${load.root}/${load.segs.join("/")} failed (${(e as Error).message}) - load it by hand` };
  }
}

/** Existing tracks by name, refusing an audio track before anything is written. */
export async function findMidiTracks(tracks: Track[], names: string[]): Promise<(Track | undefined)[]> {
  return Promise.all(
    names.map(async (n) => {
      const t = tracks.find((x) => x.raw.name === n);
      if (t && !(await t.get("has_midi_input"))) throw new Error(`track "${n}" is an audio track; notes need a MIDI track - rename it or pick another name`);
      return t;
    }),
  );
}

/** --bar B|auto vs --scene N: validated offline. Default: --bar auto (Arrangement first). */
export function destination(p: Parsed): { bar?: number | "auto"; scene?: number } {
  const barArg = str(p, "bar");
  const scene = num(p, "scene");
  if (barArg !== undefined && scene !== undefined) throw new Error("--bar and --scene are alternatives; give one (default: --bar auto)");
  if (scene !== undefined) {
    if (!Number.isInteger(scene) || scene < 1) throw new Error(`--scene is 1-based, got ${scene}`);
    return { scene };
  }
  if (barArg === undefined || barArg === "auto") return { bar: "auto" };
  const bar = Number(barArg);
  if (!Number.isInteger(bar) || bar < 1) throw new Error(`--bar must be a whole 1-based bar or "auto", got "${barArg}"`);
  return { bar };
}

const LOOP_PARTS = ["drums", "bass", "keys"] as const;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export const loop: Command = {
  summary: "a whole style loop - drums, bass, keys from one shared plan - into the Arrangement (or --scene N)",
  usage: 'able loop <style> [--bar B|auto | --scene N] [--bars 8] [--key K | --from-set] [--chords C] [--seed S] [--kit "X.adg"] [--only drums,bass,keys] [--kick and2|classic|four] [--force]',
  help: [
    `  styles: ${Object.keys(STYLES).join(", ")}. Tracks are "<prefix>Drums/Bass/Keys" (UKG Drums...), created if missing;`,
    "  only a new track gets the style's kit / instrument, and the bass preset is set once the load is confirmed.",
    "  --bar auto (default) = one empty bar after the last Arrangement clip on any track. --scene N = Session",
    "  slots instead; it never fires the scene or starts the transport.",
    '  bass and keys need a key: --key "F minor" or --from-set. Drums-only (--only drums) needs none.',
    "  Every part reads the same seeded plan, so fills and turns land on the same bars. --kick: ukg/house only.",
    "  Every target range is checked first: a clip these tools did not make anywhere in it refuses the whole",
    "  command and nothing is written (--force replaces). Our own clips there are replaced.",
    "  Also writes out/<style>-<seed>-<part>.mid and records loop:<style>-<seed> in graph/loops.yaml.",
    "  Output: {tracks, bars, key, seed, plan} (+ created, warnings, a tempo note when the set's tempo differs).",
  ].join("\n"),
  async run(args, ctx) {
    const p = parseArgs(args, ["force", "from-set"]);
    const [styleName, extra] = p.pos;
    const style = STYLES[styleName];
    if (!styleName || extra !== undefined) throw new Error(this.usage);
    if (!style) throw new Error(`style must be one of ${Object.keys(STYLES).join(", ")}, got "${styleName}"`);
    const bars = wholeBars(p, 8);
    const sd = num(p, "seed", 7)!;
    const kit = str(p, "kit") ?? style.kit;
    const kick = oneOf(p, "kick", KICKS);
    if (kick && !["ukg", "house"].includes(styleName)) throw new Error(`--kick is the ukg/house skeleton; ${styleName} drums are the legacy generator`);
    const only = (str(p, "only") ?? LOOP_PARTS.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
    const bad = only.filter((x) => !(LOOP_PARTS as readonly string[]).includes(x));
    if (bad.length || !only.length) throw new Error(`--only takes ${LOOP_PARTS.join(",")} (comma-separated), got "${str(p, "only")}"`);
    const parts = LOOP_PARTS.filter((x) => only.includes(x)) as Part[];
    const dest = destination(p);
    const force = !!p.flags.force;
    const tonal = parts.filter((x) => x !== "drums");
    const h = await chooseHarmony(p, ctx, { tonal: tonal.length > 0, hook: false, what: `${styleName} ${tonal.join(" and ")}` });

    // 1. every part, offline, from one plan
    const roles = plan(sd, bars);
    const pads = parts.includes("drums") ? padsFor(kit).pads : undefined; // the bass reads kick times, not pads
    const written = parts.map((part) => ({ part, ...writePart(styleName, part, { bars, seed: sd, key: h.key, chords: h.chords, pads, kick, plan: roles }) }));
    const tag = `${styleName}-${sd}`;
    for (const w of written) writeMidi(`${tag}-${w.part}.mid`, w.notes, style.bpm);
    const keyName = written.find((w) => w.key)?.key ?? null;
    const chords = written.find((w) => w.chords)?.chords ?? null;

    // 2. read the set and check every target before writing anything
    const live = await ctx.live();
    const tracks = await live.song.get("tracks");
    const names = parts.map((part) => `${style.prefix}${cap(part)}`);
    const existing = await findMidiTracks(tracks, names);
    const len = bars * 4;
    let bar: number | undefined;
    if (dest.scene === undefined) {
      bar = dest.bar === "auto" ? await nextFreeBar(live) : dest.bar!;
      await checkArrangementTargets(names.map((name, i) => ({ track: existing[i], name, start: (bar! - 1) * 4, beats: len })), force);
    } else await checkSessionTargets(names.map((name, i) => ({ track: existing[i], name, slot: dest.scene! - 1 })), force);

    // 3. tracks, then clips
    const created: string[] = [];
    const warnings: string[] = [];
    const targets: Track[] = [];
    for (const [i, part] of parts.entries()) {
      const r = await ensureTrack(live, names[i], styleInstrument(styleName, part, kit), tracks);
      if (r.created) created.push(names[i]);
      if (r.warning) warnings.push(r.warning);
      targets.push(r.track);
    }
    if (dest.scene !== undefined) await ensureScenes(live, dest.scene);
    for (const [i, w] of written.entries()) {
      const name = `${tag} ${w.part}`;
      if (bar !== undefined) await replaceArrangementClip(targets[i], (bar - 1) * 4, len, w.notes, name, { force });
      else await pushClip(live, targets[i], dest.scene! - 1, w.notes, len, name, { force });
    }
    if (bar !== undefined) await showArrangement(live, (bar - 1) * 4);

    recordLoop({
      id: tag, style: styleName, bpm: style.bpm, root: keyName ?? "", kit, scene: dest.scene ?? 0,
      parts: { engine: "phrase", seed: sd, bars, plan: roles, key: keyName, chords, kick: kick ?? null, only: parts, ...(bar !== undefined ? { bar } : {}) },
      sounds: { drums: `drum-rack:${kit}`, bass: style.bassInstrument, keys: `${style.keysDevice.join("/")} (default)` },
    });
    const liveBpm = await live.song.get("tempo");
    return {
      tracks: names,
      ...(bar !== undefined ? { bars: `${bar}-${bar + bars - 1}` } : { scene: dest.scene }),
      key: keyName,
      seed: sd,
      plan: roles.join(" "),
      ...(created.length ? { created } : {}),
      ...(warnings.length ? { warnings } : {}),
      ...(Math.abs(liveBpm - style.bpm) > 0.01 ? { tempo: `the set is at ${liveBpm}; ${styleName} is ${style.bpm} (able tempo ${style.bpm})` } : {}),
    };
  },
};
