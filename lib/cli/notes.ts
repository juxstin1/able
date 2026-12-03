// Notes in and out. `gen` writes notes JSON to stdout (offline); `notes` puts notes JSON into a clip.
// Pipeable: able gen ukg drums --seed 3 | able notes "UKG Drums" --slot 1
import fs from "node:fs";
import path from "node:path";
import { pitch, pushClip, readMidi, replaceArrangementClip, seed, type Note } from "../midi.js";
import { padsFor } from "../kits.js";
import { STYLES } from "../styles.js";
import * as P from "../patterns.js";
import { ensureScenes } from "../song.js";
import { parseArgs, num, str } from "./args.js";
import { resolveTrack } from "./refs.js";
import type { Command } from "./types.js";

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const round = (ns: Note[]) => ns.map((n) => ({ ...n, time: r4(n.time), duration: r4(n.duration) }));

// ---- gen

const STYLE_PARTS = ["drums", "hats", "bass", "keys", "keysCalm"] as const;
const PATTERNS: Record<string, (o: any) => Note[]> = {
  trapHats: P.trapHats, straightHats: P.straightHats, hatFill: P.hatFill, drumFill: P.drumFill, kickSnare: P.kickSnare, bassline: P.bassline, chords: P.chords, ostinato: P.ostinato,
};

export const gen: Command = {
  summary: "generate notes JSON offline (no Live): a style part, or a lib/patterns.ts function",
  usage: `able gen <style> <${STYLE_PARTS.join("|")}> [--bars 4 --seed 7 --root F1 --kit "X.adg"]\n       able gen <${Object.keys(PATTERNS).join("|")}> '<json opts>'   (opts may carry "kit" and "seed")`,
  async run(args) {
    const p = parseArgs(args);
    const [what, second] = p.pos;
    if (!what) throw new Error(this.usage);
    const style = STYLES[what];
    if (style) {
      if (!(STYLE_PARTS as readonly string[]).includes(second)) throw new Error(`part must be one of ${STYLE_PARTS.join(", ")}`);
      const bars = num(p, "bars", 4)!;
      const sd = num(p, "seed", 7)!; // loop.ts default
      const root = str(p, "root") ?? "F1";
      const kit = str(p, "kit") ?? style.kit;
      seed(sd);
      const part = second as (typeof STYLE_PARTS)[number];
      const notes = part === "drums" || part === "hats" ? style[part](bars, padsFor(kit).pads) : style[part](bars, root);
      const drumLike = part === "drums" || part === "hats";
      return { style: what, part, bpm: style.bpm, bars, beats: bars * 4, seed: sd, ...(drumLike ? { kit } : { root }), notes: round(notes) };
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

/** Accepts [Note...] or {notes: [...], beats?} (what `gen` prints). Pitch may be a name like "F1". */
function normalise(data: unknown): { notes: Note[]; beats?: number } {
  const obj = Array.isArray(data) ? { notes: data } : (data as { notes?: unknown[]; beats?: number });
  if (!obj || !Array.isArray(obj.notes)) throw new Error("notes JSON must be an array of notes or {notes: [...], beats?}");
  const notes = (obj.notes as any[]).map((n, i): Note => {
    const pt = typeof n.pitch === "string" ? pitch(n.pitch) : n.pitch;
    const out: Note = { pitch: pt, time: n.time, duration: n.duration ?? 0.25, velocity: n.velocity ?? 100, ...(n.muted ? { muted: true } : {}) };
    if (![out.pitch, out.time, out.duration, out.velocity].every(Number.isFinite) || out.pitch < 0 || out.pitch > 127 || out.time < 0 || out.duration <= 0 || out.velocity < 1 || out.velocity > 127)
      throw new Error(`note ${i} is out of range: ${JSON.stringify(n)}`);
    return out;
  });
  return { notes, beats: (obj as { beats?: number }).beats };
}

export const notes: Command = {
  summary: "put notes (JSON file, .mid file, or stdin JSON) into a Session slot or an Arrangement bar",
  usage: "able notes <track> (--slot N | --bar B) [--len beats] [--name s] [--force] [file.json|file.mid]\n       slot is 0-based (as in paths); --scene N is 1-based like scripts/; bar is 1-based",
  async run(args, ctx) {
    const p = parseArgs(args, ["force"]);
    const [ref, file] = p.pos;
    const slotArg = num(p, "slot");
    const sceneArg = num(p, "scene");
    const bar = num(p, "bar");
    if (!ref || [slotArg, sceneArg, bar].filter((x) => x !== undefined).length !== 1) throw new Error(this.usage);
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
    const len = num(p, "len") ?? fileBeats ?? Math.max(4, Math.ceil(end / 4) * 4);
    const name = str(p, "name");
    const force = !!p.flags.force;

    const live = await ctx.live();
    const { track, name: tn } = await resolveTrack(live, ref);
    if (bar !== undefined) {
      if (bar < 1) throw new Error("--bar is 1-based");
      await replaceArrangementClip(track, (bar - 1) * 4, len, ns, name, { force });
      return { track: tn, where: `arrangement bar ${bar}`, notes: ns.length, beats: len };
    }
    const slot = slotArg ?? sceneArg! - 1;
    if (slot < 0) throw new Error("--slot is 0-based, --scene is 1-based");
    await ensureScenes(live, slot + 1); // no-op when the scene exists
    await pushClip(live, track, slot, ns, len, name, { force });
    return { track: tn, where: `session slot ${slot} (scene ${slot + 1})`, notes: ns.length, beats: len };
  },
};
