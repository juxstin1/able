// `able audition` (docs/specs/04): N variants of ONE part on ONE track, back to back in the Arrangement
// with an empty bar between, varying ONE dimension (claim C07) so only the pattern changes, never the
// sound. Writes a receipt (lib/cli/taste.ts) so `able verdict B keep` names exactly what B was and a keep
// can be rebuilt. Same order as `able loop`: notes offline, every range checked, then write. Never
// fires, plays or solos - Justin plays it.
import path from "node:path";
import { padsFor } from "../kits.js";
import { pushClip, replaceArrangementClip, type Note } from "../midi.js";
import { ENDINGS, PARTS, TONAL_PARTS, writePart, type Ending, type Part, type WriteResult } from "../phrase.js";
import { ensureScenes, showArrangement } from "../song.js";
import { STYLES } from "../styles.js";
import { ROOT } from "../paths.js";
import { checkArrangementTargets, checkSessionTargets, nextFreeBar } from "../arrange.js";
import { chooseHarmony } from "./harmony.js";
import { KICKS, MODES, wholeBars } from "./notes.js";
import { destination, ensureTrack, findMidiTracks, styleInstrument } from "./loop.js";
import { parseLoad } from "./tracks.js";
import { saveAuditionReceipt, type AuditionVariant } from "./taste.js";
import { parseArgs, num, str, oneOf } from "./args.js";
import type { Command } from "./types.js";

const VARY = ["seed", "ending", "kick", "mode"] as const;
type Vary = (typeof VARY)[number];
const PART_LABEL: Record<Part, string> = { drums: "Drums", hats: "Hats", bass: "Bass", keys: "Keys", keysCalm: "Keys Calm", hook: "Hook" };
const PHRASE_DRUMS = ["ukg", "house"]; // trap/boombap drums are the legacy generators: no kick option, no forced ending

/** What may vary for this style and part, or why not. */
function valuesFor(vary: Exclude<Vary, "seed">, style: string, part: Part): readonly string[] {
  if (vary === "ending") {
    const e = ENDINGS[part];
    if (!e) throw new Error(`${part} has one ending - vary seed instead`);
    if ((part === "drums" || part === "hats") && !PHRASE_DRUMS.includes(style)) throw new Error(`${style} ${part} are the legacy generator - no forced ending; vary seed`);
    return e;
  }
  if (vary === "kick") {
    if (!["drums", "bass", "hook"].includes(part)) throw new Error(`the kick does not change ${part} - vary seed`);
    if (!PHRASE_DRUMS.includes(style)) throw new Error(`--vary kick is the ukg/house skeleton; ${style} keeps its legacy kick`);
    return KICKS;
  }
  if (part !== "bass") throw new Error(`--vary mode is the bass feel (pocket, rolling, held); ${part} has none`);
  return MODES;
}

/** "hatFill roll32 1 beat" -> "hatFill roll32", "gap 0.5 beat" -> "gap". */
const shortEnd = (r: WriteResult) => r.report.design?.end?.replace(/ [\d.]+ beats?$/, "").replace(/^gap.*/, "gap");

export const audition: Command = {
  summary: "N variants of ONE part, one dimension varied, back to back on one track; `able verdict B keep` names them",
  usage: [
    "able audition <style> <part> (--key K [--chords C] | --from-set) [--variants 4] [--seeds 3,8,11,20]",
    '              [--bars 8] [--bar auto|B] [--track "Audition Bass"] [--load <id|root:Seg/Seg>] [--vary seed|ending|kick|mode]',
    '              [--seed S] [--kit "X.adg"] [--kick K] [--mode M] [--scene N] [--force]',
  ].join("\n"),
  help: [
    `  parts: ${PARTS.join(", ")}. Tonal parts need --key or --from-set; hook also needs chords. Drums need neither.`,
    "  --vary seed (default): N seeds (--seeds, else --seed S, S+1, ...; no --seed = a fresh random start).",
    "  --vary ending | kick | mode: one seed (--seed), only that setting changes. ending: drums hatFill/drumFill/gap,",
    "  hats hatFill/gap, bass octave/gap. kick: and2/classic/four (ukg/house drums, bass, hook). mode: bass pocket/rolling/held.",
    "  Variants go back to back from --bar (default auto = one empty bar after the last Arrangement clip), one",
    '  empty bar between, on ONE track: --track, default "Audition <Part>", created if missing. Only a new track',
    "  gets an instrument: --load, else the style's (kit / Operator + bass preset / keys device).",
    '  Clips are named "A s3 end:gap", "B s8 kick:four". --scene N puts them in Session scenes N.. instead.',
    "  Every range is checked before anything is written; a clip these tools did not make refuses it all (--force).",
    "  Receipt: out/auditions/<date>-<style>-<part>-<n>.json, latest.json points at it. Then: able verdict B keep.",
    "  Never fires, plays or solos. Output: {track, bars, variants: [\"A s3 (bars 33-40)\", ...], receipt}.",
  ].join("\n"),
  async run(args, ctx) {
    const p = parseArgs(args, ["force", "from-set"]);
    const [styleName, partArg, extra] = p.pos;
    if (!styleName || !partArg || extra !== undefined) throw new Error(this.usage);
    const style = STYLES[styleName];
    if (!style) throw new Error(`style must be one of ${Object.keys(STYLES).join(", ")}, got "${styleName}"`);
    if (!(PARTS as readonly string[]).includes(partArg)) throw new Error(`part must be one of ${PARTS.join(", ")}`);
    const part = partArg as Part;
    const vary: Vary = oneOf(p, "vary", VARY) ?? "seed";
    const bars = wholeBars(p, 8);
    const kit = str(p, "kit") ?? style.kit;
    const kickFixed = oneOf(p, "kick", KICKS);
    const modeFixed = oneOf(p, "mode", MODES);
    if (vary === "kick" && kickFixed) throw new Error("--kick is what varies here; drop it");
    if (vary === "mode" && modeFixed) throw new Error("--mode is what varies here; drop it");
    if (kickFixed && !PHRASE_DRUMS.includes(styleName)) throw new Error(`--kick is the ukg/house skeleton; ${styleName} keeps its legacy kick`);
    const nArg = num(p, "variants");
    if (nArg !== undefined && (!Number.isInteger(nArg) || nArg < 1 || nArg > 26)) throw new Error(`--variants must be 1-26, got ${nArg}`);
    const seedsArg = str(p, "seeds")?.split(",").map((s) => s.trim()).filter(Boolean).map(Number);
    if (seedsArg && (!seedsArg.length || seedsArg.some((s) => !Number.isInteger(s)))) throw new Error(`--seeds takes whole numbers, comma-separated: --seeds 3,8,11,20`);
    const loadArg = str(p, "load");
    const load = loadArg ? parseLoad(loadArg) : styleInstrument(styleName, part, kit); // a bad --load fails before Live
    const dest = destination(p);
    const force = !!p.flags.force;
    const fresh = () => 1 + Math.floor(Math.random() * 997);

    // what varies
    let seeds: number[];
    let values: (string | undefined)[];
    if (vary === "seed") {
      if (seedsArg && nArg !== undefined && nArg !== seedsArg.length) throw new Error(`--variants ${nArg} but --seeds lists ${seedsArg.length}; give one`);
      const base = num(p, "seed") ?? fresh();
      seeds = seedsArg ?? Array.from({ length: nArg ?? 4 }, (_, i) => base + i);
      values = seeds.map(() => undefined);
    } else {
      if (seedsArg) throw new Error(`--seeds is for --vary seed; --vary ${vary} holds one seed (--seed S)`);
      const all = valuesFor(vary, styleName, part);
      values = all.slice(0, Math.min(nArg ?? all.length, all.length));
      const s = num(p, "seed") ?? fresh();
      seeds = values.map(() => s);
    }
    if (seeds.length > 26) throw new Error(`at most 26 variants (A-Z), got ${seeds.length}`);

    // the notes, offline
    const h = await chooseHarmony(p, ctx, { tonal: TONAL_PARTS.includes(part), hook: part === "hook", what: part });
    const pads = part === "drums" || part === "hats" ? padsFor(kit).pads : undefined;
    const variants = seeds.map((sd, i) => {
      const letter = String.fromCharCode(65 + i);
      const v = values[i];
      const r = writePart(styleName, part, {
        bars, seed: sd, key: h.key, chords: h.chords, pads,
        kick: (vary === "kick" ? v : kickFixed) as (typeof KICKS)[number] | undefined,
        mode: (vary === "mode" ? v : modeFixed) as (typeof MODES)[number] | undefined,
        ending: vary === "ending" ? (v as Ending) : undefined,
      });
      const end = shortEnd(r);
      const dim = vary === "seed" ? (end ? ` end:${end}` : "") : vary === "ending" ? ` end:${end ?? v}` : ` ${vary}:${v}`;
      return { letter, seed: sd, value: v, r, clip: `${letter} s${sd}${dim}` };
    });
    const warnings: string[] = [];
    const same = (a: Note[], b: Note[]) => JSON.stringify(a) === JSON.stringify(b);
    variants.forEach((x, i) => {
      const twin = variants.slice(0, i).find((y) => same(y.r.notes, x.r.notes));
      if (twin) warnings.push(`${x.letter} came out identical to ${twin.letter} (that ${vary} change made no difference here)`);
    });

    // read the set, check every target, then write
    const live = await ctx.live();
    const tracks = await live.song.get("tracks");
    const trackName = str(p, "track") ?? `Audition ${PART_LABEL[part]}`;
    const [existing] = await findMidiTracks(tracks, [trackName]);
    const len = bars * 4;
    let first: number | undefined;
    const startBar = (i: number) => first! + i * (bars + 1);
    if (dest.scene === undefined) {
      first = dest.bar === "auto" ? await nextFreeBar(live) : dest.bar!;
      await checkArrangementTargets(variants.map((_, i) => ({ track: existing, name: trackName, start: (startBar(i) - 1) * 4, beats: len })), force);
    } else await checkSessionTargets(variants.map((_, i) => ({ track: existing, name: trackName, slot: dest.scene! - 1 + i })), force);

    const t = await ensureTrack(live, trackName, load, tracks);
    if (t.warning) warnings.push(t.warning);
    if (dest.scene !== undefined) await ensureScenes(live, dest.scene + variants.length - 1);
    const placed: AuditionVariant[] = [];
    for (const [i, x] of variants.entries()) {
      const where = first !== undefined ? { bars: [startBar(i), startBar(i) + bars - 1] as [number, number] } : { scene: dest.scene! + i };
      if (first !== undefined) await replaceArrangementClip(t.track, (startBar(i) - 1) * 4, len, x.r.notes, x.clip, { force });
      else await pushClip(live, t.track, dest.scene! - 1 + i, x.r.notes, len, x.clip, { force });
      placed.push({ letter: x.letter, seed: x.seed, vary, ...(x.value !== undefined ? { [vary]: x.value } : {}), ...where, clip: x.clip, plan: x.r.plan, report: x.r.report });
    }
    if (first !== undefined) await showArrangement(live, (first - 1) * 4);

    const r0 = variants[0].r;
    const saved = saveAuditionReceipt({
      style: styleName, part, ...(r0.key ? { key: r0.key } : {}), ...(r0.chords ? { chords: r0.chords } : {}), harmony: r0.harmony,
      track: trackName, vary, barsEach: bars, bpm: style.bpm,
      ...(pads ? { kit } : {}), ...(kickFixed ? { kick: kickFixed } : {}), ...(modeFixed ? { mode: modeFixed } : {}),
      ...(t.created ? { created: true, loaded: t.loaded ?? null } : {}),
      variants: placed,
    });
    const span = (v: AuditionVariant) => (v.bars ? `bars ${v.bars[0]}-${v.bars[1]}` : `scene ${v.scene}`);
    return {
      track: trackName,
      ...(first !== undefined ? { bars: `${first}-${startBar(variants.length - 1) + bars - 1}` } : { scenes: `${dest.scene}-${dest.scene! + variants.length - 1}` }),
      variants: placed.map((v) => `${v.clip} (${span(v)})`),
      receipt: path.relative(ROOT, saved.file).split(path.sep).join("/"),
      ...(warnings.length ? { warnings } : {}),
    };
  },
};
