// Read the set before writing (docs/specs/02): the notes actually in the Arrangement, named as a key
// and a chord timeline. Read-only, never plays. `gen`, `loop` and `audition --from-set` use the same
// read, and chooseHarmony() is the one place the key/chords flags are resolved, so "no key, no silent
// F" holds in every writer. scripts/harmony-read.ts is the older, rawer view of the same data.
import type { Ableton } from "ableton-js";
import { batch, getOp, results } from "../batch.js";
import { estimateKey, keyVerdict, nameChord, noteName, parseChords, parseKey, parseKeyArg, pcName, type Key } from "../harmony.js";
import { parseArgs, str, type Parsed } from "./args.js";
import { pick } from "./refs.js";
import type { Command, Ctx } from "./types.js";

export interface BarRow {
  bar: number; // 1-based
  chord: string; // "N.C." when nothing sounds in the bar
  fit: number; // 0..1, how much of the bar's notes the chord explains
  lowest: string | null; // lowest sounding note, "E1"
}
export interface SetHarmony {
  key: { best: string; alternatives: { key: string; score: number }[]; confident: boolean; margin: number; ambiguity?: string };
  chords: string; // merged timeline from the first read bar, parseChords-ready ("Em9:2 Cmaj9:2")
  range: string; // "1-16", the bars read
  bars: BarRow[];
  read: string[]; // tracks whose notes were read
  skipped: string[]; // "Audio 1 (audio: not readable)", "Pad (muted)", "Keys (--skip)"
}

/** "9-16" or "9" -> [9, 16]: 1-based and inclusive. */
export function parseBarRange(s: string): [number, number] {
  const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(s);
  if (!m) throw new Error(`--bars must be A-B (1-based, inclusive), got "${s}"`);
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : Number(m[2]);
  if (a < 1 || b < a) throw new Error(`--bars ${s}: want 1 <= A <= B`);
  return [a, b];
}

interface RawTrackRow { id: string; name: string; mute: boolean; is_foldable?: boolean }
interface RawClipRow { id: string; name: string; start_time: number; end_time: number; is_midi_clip: boolean; muted?: boolean }

/**
 * Every unmuted MIDI Arrangement clip (or one --track), per bar: pitch-class weights = sounding beats,
 * so a held chord outweighs a passing 16th. A looped clip stretched past its loop repeats its notes.
 * Throws "nothing to read - pass --key and --chords" when no MIDI note sounds in the range.
 */
export async function readSetHarmony(live: Ableton, o: { bars?: [number, number]; skip?: string[]; track?: string } = {}): Promise<SetHarmony> {
  const songOps = [getOp("song", undefined, "tracks")];
  const [all] = results(songOps, await batch(live, songOps)) as [RawTrackRow[]];
  let tracks = all;
  if (o.track) tracks = [pick(all, o.track, (t) => t.name, "track").item];
  const skip = new Set((o.skip ?? []).map((s) => s.trim()).filter(Boolean));
  const per = tracks.flatMap((t) => [getOp("track", t.id, "has_midi_input"), getOp("track", t.id, "arrangement_clips")]);
  const info = results(per, await batch(live, per));

  const skipped: string[] = [];
  const midi: { track: string; clip: RawClipRow }[] = [];
  tracks.forEach((t, i) => {
    const clips = ((info[i * 2 + 1] ?? []) as RawClipRow[]).filter((c) => !c.muted);
    if (t.is_foldable || !clips.length) return; // a group, or nothing on the timeline: nothing to say
    if (skip.has(t.name.trim())) skipped.push(`${t.name} (--skip)`);
    else if (!info[i * 2] || clips.every((c) => !c.is_midi_clip)) skipped.push(`${t.name} (audio: not readable)`);
    else if (t.mute) skipped.push(`${t.name} (muted)`);
    else for (const c of clips) if (c.is_midi_clip) midi.push({ track: t.name, clip: c });
  });
  const nOps = midi.flatMap(({ clip }) => [getOp("clip", clip.id, "notes"), getOp("clip", clip.id, "length")]);
  const nRes = results(nOps, await batch(live, nOps));

  // bar index (0-based) -> weights / lowest pitch; sparse because the extent is not known up front
  const weight = new Map<number, number[]>();
  const lowest = new Map<number, number>();
  const readFrom = new Set<string>();
  const [lo, hi] = o.bars ? [(o.bars[0] - 1) * 4, o.bars[1] * 4] : [-Infinity, Infinity];
  midi.forEach(({ track, clip }, k) => {
    const tuples = (nRes[k * 2] ?? []) as [number, number, number, number, boolean?][];
    const span = clip.end_time - clip.start_time;
    const loop = Number(nRes[k * 2 + 1]) > 0 ? Math.min(Number(nRes[k * 2 + 1]), span) : span;
    for (let rep = 0; rep * loop < span - 1e-9; rep++) {
      const base = clip.start_time + rep * loop;
      const stop = Math.min(base + loop, clip.end_time);
      for (const [pitch, time, dur, , muted] of tuples) {
        if (muted || time >= loop) continue;
        const s = Math.max(base + time, lo);
        const e = Math.min(base + time + dur, stop, hi);
        if (e - s <= 1e-6) continue;
        readFrom.add(track);
        for (let b = Math.floor(s / 4); b * 4 < e - 1e-9; b++) {
          const ov = Math.min(e, (b + 1) * 4) - Math.max(s, b * 4);
          if (ov <= 1e-6) continue;
          const w = weight.get(b) ?? new Array(12).fill(0);
          w[pitch % 12] += ov;
          weight.set(b, w);
          if (ov >= 0.1 && pitch < (lowest.get(b) ?? 128)) lowest.set(b, pitch);
        }
      }
    }
  });
  if (!weight.size) throw new Error("nothing to read - pass --key and --chords");

  const first = o.bars ? o.bars[0] - 1 : Math.min(...weight.keys());
  const last = o.bars ? o.bars[1] - 1 : Math.max(...weight.keys());
  const overall = new Array(12).fill(0);
  for (const w of weight.values()) w.forEach((v, i) => (overall[i] += v));
  const v = keyVerdict(estimateKey(overall));
  const key: Key = parseKey(v.best);

  const bars: BarRow[] = [];
  for (let b = first; b <= last; b++) {
    const w = weight.get(b);
    const low = lowest.get(b);
    if (!w || !w.some((x) => x > 0)) {
      bars.push({ bar: b + 1, chord: "N.C.", fit: 0, lowest: null });
      continue;
    }
    const c = nameChord(w, low === undefined ? undefined : low % 12);
    const slash = c.symbol.includes("/") && low !== undefined ? `/${pcName(low % 12, key)}` : "";
    bars.push({ bar: b + 1, chord: `${pcName(c.root, key)}${c.quality}${slash}`, fit: c.fit, lowest: low === undefined ? null : noteName(low, key) });
  }
  // The timeline: an empty bar holds the chord before it (a leading one takes the first chord), and
  // consecutive bars with the same chord merge into one entry.
  const named = bars.map((r) => r.chord).filter((c) => c !== "N.C.");
  const seq: { sym: string; bars: number }[] = [];
  let prev = named[0];
  for (const r of bars) {
    const sym = r.chord === "N.C." ? prev : r.chord;
    prev = sym;
    const tail = seq[seq.length - 1];
    if (tail && tail.sym === sym) tail.bars++;
    else seq.push({ sym, bars: 1 });
  }
  const chords = seq.map((x) => `${x.sym}:${x.bars}`).join(" ");
  parseChords(chords); // the timeline must be something gen --chords accepts

  return {
    key: { best: v.best, alternatives: v.alternatives, confident: v.confident, margin: v.margin, ...(v.ambiguity ? { ambiguity: v.ambiguity } : {}) },
    chords,
    range: `${first + 1}-${last + 1}`,
    bars,
    read: tracks.map((t) => t.name).filter((n) => readFrom.has(n)),
    skipped,
  };
}

export const harmony: Command = {
  summary: "read the key and chords actually in the Arrangement (every unmuted MIDI clip); read-only, never plays",
  usage: 'able harmony [--bars A-B] [--skip "t1,t2"] [--track t]',
  help: [
    "  --bars A-B  1-based, inclusive. Default: the first to the last bar with a MIDI note.",
    "  --skip      track names to leave out (e.g. an audition track in another key). --track: read one track only.",
    "  key: Krumhansl-Kessler over note durations; confident only with a 0.05 lead. A relative major/minor",
    "       pair is named in `ambiguity` - same notes, only the tonic decides. Never auto-apply an unconfident key.",
    "  chords: one chord per bar, consecutive repeats merged - ready for gen/loop/audition --chords.",
    "  Audio tracks cannot be read and are listed in `skipped` by name. No MIDI at all: exit 1.",
    '  Output: {key: {best, alternatives, confident}, chords, range, bars: [{bar, chord, fit, lowest}], read, skipped}',
  ].join("\n"),
  async run(args, ctx) {
    const p = parseArgs(args);
    if (p.pos.length) throw new Error(this.usage);
    const bars = str(p, "bars") === undefined ? undefined : parseBarRange(str(p, "bars")!);
    const skip = str(p, "skip")?.split(",");
    return readSetHarmony(await ctx.live(), { bars, skip, track: str(p, "track") });
  },
};

// ---- key / chords flags, shared by gen, loop and audition

export interface HarmonyChoice {
  key?: string; // what writePart takes: "E minor", or the old root form "F1"
  chords?: string;
  root?: string; // --root as given (old form)
  set?: SetHarmony; // the read, when --from-set
}

export const NO_KEY = 'pass --key "E minor" or --from-set (reads the open set)';

/**
 * --key K | --root F1 | --from-set, plus --chords. Validates everything offline first; only --from-set
 * touches Live. `tonal` parts with no key throw (no silent F); a `hook` with no chords throws; an
 * unconfident set read throws with the alternatives, so a person picks the key.
 */
export async function chooseHarmony(p: Parsed, ctx: Ctx, need: { tonal: boolean; hook: boolean; what: string }): Promise<HarmonyChoice> {
  const keyArg = str(p, "key");
  const rootArg = str(p, "root");
  const chordsArg = str(p, "chords");
  const fromSet = !!p.flags["from-set"];
  if (keyArg !== undefined && rootArg !== undefined) throw new Error("--key and --root both name the key; give one");
  if (fromSet && (keyArg ?? rootArg) !== undefined) throw new Error("--from-set reads the key from the set; drop --key / --root (or drop --from-set)");
  if (keyArg !== undefined) parseKeyArg(keyArg);
  if (rootArg !== undefined) {
    if (!/^\s*[A-Ga-g][#b]?-?\d\s*$/.test(rootArg)) throw new Error(`--root takes a note with an octave like F1 (the old form); for a key use --key "F minor"`);
    const { key, octave } = parseKeyArg(rootArg);
    ctx.log(`note: --root ${rootArg.trim()} means ${key.name}, octave ${octave} (the old form; every old style was minor). --key "${key.name}" says it outright.`);
  }
  if (chordsArg !== undefined) parseChords(chordsArg);
  const out: HarmonyChoice = { key: keyArg ?? rootArg, chords: chordsArg, root: rootArg };
  if (fromSet) {
    const set = await readSetHarmony(await ctx.live(), { skip: str(p, "skip")?.split(",") });
    if (!set.key.confident) {
      const alts = [`${set.key.best} (best)`, ...set.key.alternatives.map((a) => `${a.key} (${a.score})`)].join(", ");
      throw new Error(`the set's key is not clear (margin ${set.key.margin} < 0.05): ${alts}${set.key.ambiguity ? ` - ${set.key.ambiguity}` : ""}. Pick one and pass --key "<key>" --chords "${set.chords}".`);
    }
    Object.assign(out, { key: set.key.best, chords: chordsArg ?? set.chords, set });
  }
  if (need.tonal && !out.key) throw new Error(`${need.what} needs a key: ${NO_KEY}. There is no default key.`);
  if (need.hook && !out.chords) throw new Error(`hook needs --chords or --from-set: a melody over guessed chords is the failure this guards against`);
  return out;
}
