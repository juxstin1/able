// Notes in and out. `gen` writes notes JSON to stdout (offline); `notes` puts notes JSON into a clip.
// Pipeable: able gen ukg drums --seed 3 | able notes "UKG Drums" --slot 1
import fs from "node:fs";
import path from "node:path";
import { pitch, pushClip, readMidi, replaceArrangementClip, seed, tileNotes, type Note } from "../midi.js";
import { padsFor } from "../kits.js";
import { LEGACY_STYLES, STYLES } from "../styles.js";
import * as P from "../patterns.js";
import { PARTS, TONAL_PARTS, checkPart, writePart, type Part } from "../phrase.js";
import { parseChords, parseKeyArg, pcName } from "../harmony.js";
import { assertLikeFits, findMelody, likeShape, loadMelodies } from "../melodies.js";
import { ensureScenes, showArrangement } from "../song.js";
import { nextFreeBar } from "../arrange.js";
import { chooseHarmony } from "./harmony.js";
import { parseArgs, num, str, oneOf, type Parsed } from "./args.js";
import { resolveTrack } from "./refs.js";
import type { Command, Ctx } from "./types.js";

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const round = (ns: Note[]) => ns.map((n) => ({ ...n, time: r4(n.time), duration: r4(n.duration) }));

// ---- gen

const PATTERNS: Record<string, (o: any) => Note[]> = {
  trapHats: P.trapHats, straightHats: P.straightHats, hatFill: P.hatFill, drumFill: P.drumFill, kickSnare: P.kickSnare, bassline: P.bassline, chords: P.chords, ostinato: P.ostinato,
};
export const KICKS = ["and2", "classic", "four"] as const;
export const MODES = ["pocket", "rolling", "held"] as const;
export const INTERPLAYS = ["overlap", "hocket"] as const;
const drumLike = (part: Part) => part === "drums" || part === "hats";

/** Bars as a whole number >= 1 (the phrase engine plans in whole bars). */
export function wholeBars(p: Parsed, d: number): number {
  const bars = num(p, "bars", d)!;
  if (!Number.isInteger(bars) || bars < 1) throw new Error(`--bars must be a whole number >= 1, got ${bars}`);
  return bars;
}

/** The old generators, exactly (LEGACY_STYLES on lib/midi.ts's global RNG): for rebuilding an old loop record. Minor only, no hook. */
function genLegacy(style: string, part: Part, p: Parsed, bars: number, sd: number, kit: string) {
  if (part === "hook") throw new Error("--legacy has no hook part (the old styles had none)");
  if (p.flags["from-set"]) throw new Error("--legacy takes --root F1 (or a minor --key), not --from-set");
  let root: string | undefined;
  if (!drumLike(part)) {
    const rootArg = str(p, "root");
    const keyArg = str(p, "key");
    if (rootArg !== undefined) {
      if (!/^\s*[A-G][#b]?-?\d\s*$/.test(rootArg)) throw new Error(`--root takes a note with an octave like F1, got "${rootArg}"`);
      root = rootArg.trim();
    } else if (keyArg !== undefined) {
      const { key, octave } = parseKeyArg(keyArg);
      if (key.mode !== "minor") throw new Error(`--legacy styles are minor only; "${key.name}" cannot be written with them`);
      root = `${pcName(key.tonic, key)}${octave ?? 1}`;
    } else throw new Error(`--legacy ${part} needs --root F1 (or a minor --key). There is no default key.`);
  }
  const L = LEGACY_STYLES[style];
  seed(sd);
  const notes = drumLike(part) ? L[part as "drums" | "hats"](bars, padsFor(kit).pads) : L[part as "bass" | "keys" | "keysCalm"](bars, root!);
  return {
    style, part, legacy: true, key: root ? parseKeyArg(root).key.name : null, chords: null, harmony: root ? "assumed" : "none",
    seed: sd, bars, beats: bars * 4, bpm: L.bpm, ...(drumLike(part) ? { kit } : { root }), notes: round(notes),
  };
}

/** gen --like <id>: a hook (or a bass, from a bass reference) in the shape of a melody-bank reference,
 *  through lib/melodies.ts likeShape - its rhythm and contour, new pitches, >= 40% of its steps changed. */
async function genLike(style: string, part: Part, p: Parsed, ctx: Ctx, id: string) {
  if (p.flags.legacy) throw new Error("--like and --legacy are different writers; give one");
  for (const f of ["kick", "mode", "interplay", "kit"]) if (p.flags[f] !== undefined) throw new Error(`--${f} does not apply with --like: the rhythm and shape come from the reference`);
  const ref = findMelody(loadMelodies(), id);
  assertLikeFits(ref, part);
  const bars = wholeBars(p, ref.bars);
  const sd = num(p, "seed", 7)!;
  const h = await chooseHarmony(p, ctx, { tonal: true, hook: part === "hook", what: part });
  if (!h.chords) throw new Error("--like needs --chords or --from-set: the shape is re-fitted to the chords, never to guessed ones");
  const r = likeShape(ref, { key: h.key!, chords: h.chords, seed: sd, bars });
  const report = p.flags.report ? checkPart(part, r.notes, { bars, style, chords: parseChords(r.chords), key: parseKeyArg(h.key!).key }) : undefined;
  return {
    style, part, key: r.key, chords: r.chords, harmony: "given", seed: sd,
    like: { id: ref.id, artist: ref.artist, title: ref.title, section: ref.section, role: ref.role, difference: r.difference, attempts: r.attempts, contour: r.contour },
    bars, beats: bars * 4, bpm: STYLES[style].bpm,
    ...(h.root ? { root: h.root.trim() } : {}), ...(h.set ? { fromSet: { range: h.set.range, read: h.set.read } } : {}),
    notes: round(r.notes), ...(report ? { report } : {}),
  };
}

export const gen: Command = {
  summary: "generate notes JSON offline: a style part from the phrase engine, or a lib/patterns.ts function",
  usage: [
    `able gen <style> <${PARTS.join("|")}> [--bars 4] [--seed 7] [--key "E minor" | --from-set | --root F1] [--chords "Em9:2 Cmaj9:2"]`,
    `         [--kit "X.adg"] [--kick and2|classic|four] [--mode pocket|rolling|held] [--interplay overlap|hocket] [--report] [--legacy]`,
    `       able gen <style> hook --like <id> (--key K --chords C | --from-set) [--seed 7] [--bars N] [--report]   (also bass, from a bass reference)`,
    `       able gen <${Object.keys(PATTERNS).join("|")}> '<json opts>'   (opts may carry "kit" and "seed")`,
  ].join("\n"),
  help: [
    `  styles: ${Object.keys(STYLES).join(", ")}. Offline unless --from-set.`,
    '  Tonal parts (bass, keys, keysCalm, hook) need a key: --key "F minor" (also Fm, F#maj, Bb minor, E dorian, A),',
    "  or --from-set to read the open set (exit 1 listing the alternatives when its key is not clear). No silent F.",
    "  --root F1 is the old form: F minor, octave 1 (a stderr note says so).",
    '  --chords "Em9:2 Cmaj9:2 Am11:2 Bm7:2" (:bars, default 1). Without it the style\'s progression in the key is',
    '  used and the output says harmony: "assumed". hook requires --chords or --from-set.',
    "  One seed = one plan (est rep est turn ... end) that drums, bass and keys share, so they vary on the same bars.",
    "  --kick: ukg/house kick skeleton (the bass reads it). --mode: bass feel. --interplay: hook against the bass.",
    "  --report adds the offline checks (lib/phrase.ts checkPart). --legacy: the pre-phrase generators, for old loop",
    "  records (minor only, no hook).",
    "  --like <id>: the rhythm and contour of a melody-bank reference (able melodies), re-pitched into the key over",
    "  the chords, long notes on chord tones, at least 40% of its steps changed (never a transposed copy). hook takes",
    "  hook/lead/vocal references, bass takes bass ones. Chords required. --bars defaults to the reference's length.",
    "  Output then has like: {id, artist, title, section, role, difference, attempts, contour} instead of plan.",
    "  Output: {style, part, key, chords, harmony, seed, plan, bars, beats, bpm, kit?, root?, notes, report?} - pipe it",
    '  into `able notes`, e.g. able gen ukg bass --key "F minor" | able notes "UKG Bass" --bar auto --repeat 2',
  ].join("\n"),
  async run(args, ctx) {
    const p = parseArgs(args, ["report", "legacy", "from-set"]);
    const [what, second] = p.pos;
    if (!what) throw new Error(this.usage);
    const style = STYLES[what];
    if (style) {
      if (!(PARTS as readonly string[]).includes(second)) throw new Error(`part must be one of ${PARTS.join(", ")}`);
      const part = second as Part;
      const like = str(p, "like");
      if (like !== undefined) return genLike(what, part, p, ctx, like);
      const bars = wholeBars(p, 4);
      const sd = num(p, "seed", 7)!; // loop.ts default
      const kit = str(p, "kit") ?? style.kit;
      const kick = oneOf(p, "kick", KICKS);
      const mode = oneOf(p, "mode", MODES);
      const interplay = oneOf(p, "interplay", INTERPLAYS);
      if (kick && !["ukg", "house"].includes(what)) throw new Error(`--kick is the ukg/house skeleton; ${what} drums are the legacy generator`);
      if (p.flags.legacy) return genLegacy(what, part, p, bars, sd, kit);
      const h = await chooseHarmony(p, ctx, { tonal: TONAL_PARTS.includes(part), hook: part === "hook", what: part });
      const r = writePart(what, part, { bars, seed: sd, key: h.key, chords: h.chords, ...(drumLike(part) ? { pads: padsFor(kit).pads } : {}), kick, mode, interplay });
      return {
        style: what, part, key: r.key, chords: r.chords, harmony: r.harmony, seed: sd, plan: r.plan, bars, beats: bars * 4, bpm: style.bpm,
        ...(drumLike(part) ? { kit } : {}), ...(h.root ? { root: h.root.trim() } : {}), ...(h.set ? { fromSet: { range: h.set.range, read: h.set.read } } : {}),
        notes: round(r.notes), ...(p.flags.report ? { report: r.report } : {}),
      };
    }
    const fn = PATTERNS[what];
    if (!fn) throw new Error(`"${what}" is neither a style (${Object.keys(STYLES).join(", ")}) nor a pattern (${Object.keys(PATTERNS).join(", ")})`);
    const { kit, seed: sd = 7, ...opts } = second ? JSON.parse(second) : ({} as Record<string, any>);
    seed(sd);
    if (kit) opts.pads = padsFor(kit).pads;
    return { fn: what, seed: sd, ...(opts.bars ? { beats: opts.bars * 4 } : {}), notes: round(fn(opts)) };
  },
};

// ---- notes

/** Accepts [Note...] or any object with a `notes` array ({notes, beats?, bars?, key, plan...} - what `gen`
 *  prints; other fields are ignored). `beats`, else `bars` * 4, is the loop length. Pitch may be a name like "F1". */
function normalise(data: unknown): { notes: Note[]; beats?: number } {
  const obj = Array.isArray(data) ? { notes: data } : (data as { notes?: unknown[]; beats?: number; bars?: number } | null);
  if (!obj || typeof obj !== "object" || !Array.isArray(obj.notes)) throw new Error('notes JSON must be an array of notes or an object with a "notes" array ({notes, beats?, bars?, ...} as gen prints)');
  const notes = (obj.notes as any[]).map((n, i): Note => {
    const pt = typeof n.pitch === "string" ? pitch(n.pitch) : n.pitch;
    const out: Note = { pitch: pt, time: n.time, duration: n.duration ?? 0.25, velocity: n.velocity ?? 100, ...(n.muted ? { muted: true } : {}) };
    if (![out.pitch, out.time, out.duration, out.velocity].every(Number.isFinite) || out.pitch < 0 || out.pitch > 127 || out.time < 0 || out.duration <= 0 || out.velocity < 1 || out.velocity > 127)
      throw new Error(`note ${i} is out of range: ${JSON.stringify(n)}`);
    return out;
  });
  const pos = (x: unknown) => (typeof x === "number" && x > 0 && Number.isFinite(x) ? x : undefined);
  const { beats, bars } = obj as { beats?: unknown; bars?: unknown };
  return { notes, beats: pos(beats) ?? (pos(bars) !== undefined ? pos(bars)! * 4 : undefined) };
}

export const notes: Command = {
  summary: "put notes (JSON file, .mid file, or stdin JSON) into an Arrangement bar (tiled) or a Session slot",
  usage:
    "able notes <track> (--slot N | --bar B) [--bars L | --len beats] [--repeat K | --to-bar E] [--name s] [--force] [file.json|file.mid]\n" +
    "       --bar is 1-based (or auto); --slot is 0-based as in paths, --scene N is 1-based like scripts/",
  help: [
    "  --bar B      Arrangement, 1-based bar. --bar auto = the first whole bar after the last Arrangement clip",
    "               on ANY track (foreign ones included), plus one empty bar; never overwrites. Output has the bar.",
    "  --bars L     loop length in bars (--len: in beats). Default: the input's beats (or bars), else the",
    "               notes' end rounded up to a whole bar, min 1.",
    "  --repeat K   ONE clip of L*K bars holding K exact copies - the loop you heard, K times, no re-humanise.",
    "               Each copy is cut at the loop end. --to-bar E = repeat up to bar E (exclusive); E - B must be",
    "               a whole number of loops. Without either, one copy.",
    "  --slot N     Session instead (--scene N: 1-based). Missing scenes are created. Loops by itself: no --repeat.",
    "  Input: a notes array, or an object with a notes field (what gen prints; other fields are ignored).",
    "  Clips carry OWN_MARK. A clip these tools did not make in the range is refused unless --force.",
    "  After an Arrangement write, Live shows the Arranger with the playhead on the clip - only if stopped.",
    "  Output (--bar): {track, bar, bars, clip, copies, notes}. Bars are 1-based.",
    "  e.g. able gen ukg drums --seed 3 | able notes \"UKG Drums\" --bar auto --repeat 4",
  ].join("\n"),
  async run(args, ctx) {
    const p = parseArgs(args, ["force"]);
    const [ref, file] = p.pos;
    const slotArg = num(p, "slot");
    const sceneArg = num(p, "scene");
    const barArg = str(p, "bar");
    if (!ref || [slotArg, sceneArg, barArg].filter((x) => x !== undefined).length !== 1) throw new Error(this.usage);
    const auto = barArg === "auto";
    let bar = barArg === undefined || auto ? undefined : Number(barArg);
    if (bar !== undefined && !Number.isFinite(bar)) throw new Error(`--bar must be a bar number or "auto", got "${barArg}"`);
    if (bar !== undefined && bar < 1) throw new Error("--bar is 1-based");
    const repeat = num(p, "repeat");
    const toBar = num(p, "to-bar");
    if (repeat !== undefined && toBar !== undefined) throw new Error("--repeat and --to-bar are alternatives; give one");
    if ((repeat ?? toBar) !== undefined && barArg === undefined) throw new Error("--repeat / --to-bar need --bar (a Session clip loops by itself)");
    if (repeat !== undefined && (!Number.isInteger(repeat) || repeat < 1)) throw new Error(`--repeat must be a whole number >= 1, got ${repeat}`);
    const barsArg = num(p, "bars");
    const lenArg = num(p, "len");
    if (barsArg !== undefined && lenArg !== undefined) throw new Error("--bars and --len both set the loop length; give one");
    if (barsArg !== undefined && !(barsArg > 0)) throw new Error(`--bars must be > 0, got ${barsArg}`);
    if (lenArg !== undefined && !(lenArg > 0)) throw new Error(`--len must be > 0 beats, got ${lenArg}`);
    let data: unknown;
    let fileBeats: number | undefined;
    if (file) {
      const f = path.resolve(ctx.cwd, file);
      if (/\.midi?$/i.test(f)) {
        const m = readMidi(f);
        data = { notes: m.notes };
      } else data = JSON.parse(fs.readFileSync(f, "utf8"));
    } else if (ctx.stdin?.trim()) data = JSON.parse(ctx.stdin);
    else throw new Error("no notes: pass a .json/.mid file or pipe notes JSON on stdin");
    const { notes: ns, beats } = normalise(data);
    fileBeats = beats;
    if (!ns.length) throw new Error("no notes to write");
    const end = Math.max(...ns.map((n) => n.time + n.duration));
    const len = barsArg !== undefined ? barsArg * 4 : lenArg ?? fileBeats ?? Math.max(4, Math.ceil(end / 4) * 4); // the loop, in beats
    const name = str(p, "name");
    const force = !!p.flags.force;

    const live = await ctx.live();
    const { track, name: tn } = await resolveTrack(live, ref);
    if (barArg !== undefined) {
      if (auto) bar = await nextFreeBar(live);
      let copies = repeat ?? 1;
      if (toBar !== undefined) {
        const span = (toBar - bar!) * 4;
        if (!(span > 0)) throw new Error(`--to-bar ${toBar} must be after the start bar ${bar}`);
        const k = span / len;
        if (Math.abs(k - Math.round(k)) > 1e-6 || Math.round(k) < 1) {
          const fits = [Math.floor(k), Math.ceil(k)].filter((x) => x >= 1).map((x) => bar! + (x * len) / 4);
          throw new Error(`bars ${bar}-${toBar} (exclusive) are ${span / 4} bars, not a whole number of ${len / 4}-bar loops; try --to-bar ${[...new Set(fits)].join(" or ")}`);
        }
        copies = Math.round(k);
      }
      const total = len * copies;
      const tiled = tileNotes(ns, len, copies);
      const start = (bar! - 1) * 4;
      await replaceArrangementClip(track, start, total, tiled, name, { force });
      await showArrangement(live, start);
      return { track: tn, bar, bars: total / 4, clip: name ?? "", copies, notes: tiled.length, where: `arrangement bar ${bar}`, beats: total };
    }
    const slot = slotArg ?? sceneArg! - 1;
    if (slot < 0) throw new Error("--slot is 0-based, --scene is 1-based");
    await ensureScenes(live, slot + 1); // no-op when the scene exists
    await pushClip(live, track, slot, ns, len, name, { force });
    return { track: tn, where: `session slot ${slot} (scene ${slot + 1})`, notes: ns.length, beats: len };
  },
};
