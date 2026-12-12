// `able audition` (docs/specs/04): N variants of ONE part on ONE track, back to back in the Arrangement
// with an empty bar between, varying ONE dimension (claim C07) so only the pattern changes, never the
// sound. Writes a receipt (lib/cli/taste.ts) so `able verdict B keep` names exactly what B was and a keep
// can be rebuilt. Same order as `able loop`: notes offline, every range checked, then write. Never
// fires, plays or solos - Justin plays it.
// --vary patch (docs/specs/09) is the one inversion: ONE set of notes, and the SOUND varies - each
// recipe (catalog/patches) on its own track "Audition A <id>", staggered back to back like the rest.
import path from "node:path";
import { padsFor } from "../kits.js";
import { pushClip, replaceArrangementClip, type Note } from "../midi.js";
import { ENDINGS, PARTS, TONAL_PARTS, checkPart, writePart, type Ending, type Part, type WriteResult } from "../phrase.js";
import { parseChords, parseKeyArg } from "../harmony.js";
import { assertLikeFits, closestReferences, findMelody, likeShape, loadMelodies, type Melody } from "../melodies.js";
import { ensureScenes, showArrangement } from "../song.js";
import { STYLES } from "../styles.js";
import { ROOT } from "../paths.js";
import { checkArrangementTargets, checkSessionTargets, nextFreeBar } from "../arrange.js";
import { chooseHarmony } from "./harmony.js";
import { KICKS, MODES, wholeBars } from "./notes.js";
import { destination, ensureTrack, findMidiTracks, styleInstrument } from "./loop.js";
import { parseLoad } from "./tracks.js";
import { saveAuditionReceipt, type AuditionVariant } from "./taste.js";
import { findRecipe, type Recipe } from "../patches.js";
import { commitPatch, preflight, preparePatch, type PreparedPatch } from "./patch.js";
import { parseArgs, num, str, oneOf } from "./args.js";
import type { Track } from "ableton-js/ns/track";
import type { Command } from "./types.js";

const VARY = ["seed", "ending", "kick", "mode", "like", "patch"] as const;
type Vary = (typeof VARY)[number];
const PART_LABEL: Record<Part, string> = { drums: "Drums", hats: "Hats", bass: "Bass", keys: "Keys", keysCalm: "Keys Calm", hook: "Hook" };
const PHRASE_DRUMS = ["ukg", "house"]; // trap/boombap drums are the legacy generators: no kick option, no forced ending

/** What may vary for this style and part, or why not. */
function valuesFor(vary: Exclude<Vary, "seed" | "like" | "patch">, style: string, part: Part): readonly string[] {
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
    '              [--bars 8] [--bar auto|B] [--track "Audition Bass"] [--load <id|root:Seg/Seg>] [--vary seed|ending|kick|mode|like]',
    '              [--seed S] [--kit "X.adg"] [--kick K] [--mode M] [--scene N] [--force]',
    "       able audition <style> hook --vary like [--like id1,id2,...] (--key K --chords C | --from-set) [--seed S]",
    "       able audition <style> [<part>] --vary patch --patches a,b,c,d (--key K [--chords C] | --from-set) [--bar auto|B] [--bars 8] [--seed S]",
  ].join("\n"),
  help: [
    `  parts: ${PARTS.join(", ")}. Tonal parts need --key or --from-set; hook also needs chords. Drums need neither.`,
    "  --vary seed (default): N seeds (--seeds, else --seed S, S+1, ...; no --seed = a fresh random start).",
    "  --vary ending | kick | mode: one seed (--seed), only that setting changes. ending: drums hatFill/drumFill/gap,",
    "  hats hatFill/gap, bass octave/gap. kick: and2/classic/four (ukg/house drums, bass, hook). mode: bass pocket/rolling/held.",
    "  --vary like (hook, or bass from bass references; chords required): one seed, each variant shaped on a different",
    "  melody-bank reference (able melodies) - its rhythm and contour, new pitches, >= 40% of its steps changed.",
    "  --like a,b,c names them (and implies --vary like); without it the --variants (4) closest to the part's role and",
    "  the style's genre are picked, ties by seed. Clips are named \"A s5 like:<id>\"; the receipt records each id.",
    "  --vary patch (--patches implies it): ONE set of notes for <part> (omitted = the recipes' play.part, which",
    '  must agree), and each recipe from catalog/patches on its own track "Audition A <id>" (made if missing; the',
    "  synth and fx loaded and every param applied as `able patch` does, all resolved before any is set). Clips",
    '  "A patch:<id>", staggered back to back with one empty bar. `able verdict A keep` logs sound:<id>.',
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
    const likeArg = str(p, "like");
    const patchesArg = str(p, "patches");
    const vary: Vary = oneOf(p, "vary", VARY) ?? (likeArg !== undefined ? "like" : patchesArg !== undefined ? "patch" : "seed");
    if (likeArg !== undefined && vary !== "like") throw new Error(`--like names the references for --vary like; drop it or drop --vary ${vary}`);
    if (patchesArg !== undefined && vary !== "patch") throw new Error(`--patches names the recipes for --vary patch; drop it or drop --vary ${vary}`);
    const [styleName, partArg, extra] = p.pos;
    if (!styleName || (!partArg && vary !== "patch") || extra !== undefined) throw new Error(this.usage);
    const style = STYLES[styleName];
    if (!style) throw new Error(`style must be one of ${Object.keys(STYLES).join(", ")}, got "${styleName}"`);
    if (partArg !== undefined && !(PARTS as readonly string[]).includes(partArg)) throw new Error(`part must be one of ${PARTS.join(", ")}`);
    // --vary patch reads its recipes first: with no <part> given, they say what to play
    let recipes: Recipe[] = [];
    if (vary === "patch") {
      const ids = patchesArg?.split(",").map((x) => x.trim()).filter(Boolean);
      if (!ids?.length) throw new Error("--vary patch needs --patches a,b,c (recipe ids from catalog/patches; able patches lists them)");
      if (new Set(ids).size !== ids.length) throw new Error(`--patches lists a recipe twice: ${ids.join(",")}`);
      if (ids.length > 26) throw new Error(`at most 26 variants (A-Z), got ${ids.length}`);
      recipes = ids.map((id) => findRecipe(id));
    }
    const playParts = [...new Set(recipes.map((r) => r.play.part))];
    if (partArg === undefined && playParts.length > 1)
      throw new Error(`the patches play different parts (${recipes.map((r) => `${r.id}: ${r.play.part}`).join(", ")}); name one: able audition ${styleName} <part> --vary patch ...`);
    const part = (partArg ?? playParts[0]) as Part;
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
    const warnings: string[] = [];
    let seeds: number[];
    let values: (string | undefined)[];
    let refs: Melody[] = [];
    if (vary === "like") {
      if (part !== "hook" && part !== "bass") throw new Error(`--vary like borrows a reference's shape for a hook (or a bass from bass references); ${part} has none`);
      if (seedsArg) throw new Error("--seeds is for --vary seed; --vary like holds one seed (--seed S)");
      if (kickFixed || modeFixed) throw new Error(`--${kickFixed ? "kick" : "mode"} does not apply with --vary like: the rhythm comes from each reference`);
      const bank = loadMelodies();
      const s = num(p, "seed") ?? fresh();
      const ids = likeArg?.split(",").map((x) => x.trim()).filter(Boolean);
      if (ids) {
        if (!ids.length) throw new Error("--like takes reference ids, comma-separated: --like id1,id2 (able melodies lists them)");
        if (new Set(ids).size !== ids.length) throw new Error(`--like lists a reference twice: ${ids.join(",")}`);
        if (nArg !== undefined && nArg !== ids.length) throw new Error(`--variants ${nArg} but --like lists ${ids.length}; give one`);
        refs = ids.map((id) => findMelody(bank, id));
        for (const r of refs) assertLikeFits(r, part);
      } else {
        const want = nArg ?? 4;
        refs = closestReferences(bank, part, styleName, want, s);
        if (!refs.length) throw new Error(`no ${part} references in the melody bank to borrow from (able melodies --role ${part === "hook" ? "hook" : "bass"})`);
        if (refs.length < want) warnings.push(`only ${refs.length} ${part} reference(s) in the bank; ${refs.length} variant(s), not ${want}`);
      }
      values = refs.map((r) => r.id);
      seeds = refs.map(() => s);
    } else if (vary === "seed") {
      if (seedsArg && nArg !== undefined && nArg !== seedsArg.length) throw new Error(`--variants ${nArg} but --seeds lists ${seedsArg.length}; give one`);
      const base = num(p, "seed") ?? fresh();
      seeds = seedsArg ?? Array.from({ length: nArg ?? 4 }, (_, i) => base + i);
      values = seeds.map(() => undefined);
    } else if (vary === "patch") {
      if (seedsArg) throw new Error("--seeds is for --vary seed; --vary patch plays one seed on every patch (--seed S)");
      if (str(p, "track") !== undefined) throw new Error('--vary patch puts each patch on its own track ("Audition A <id>"); drop --track');
      if (loadArg !== undefined) throw new Error("--vary patch loads each recipe's own synth; drop --load");
      if (!TONAL_PARTS.includes(part)) throw new Error(`a patch plays a tonal part (${TONAL_PARTS.join(", ")}); ${part} is drum-kit notes`);
      if (nArg !== undefined && nArg !== recipes.length) throw new Error(`--variants ${nArg} but --patches lists ${recipes.length}; give one`);
      preflight(recipes); // load paths + names against catalog/params, before Live
      for (const r of recipes) if (r.play.part !== part) warnings.push(`${r.id} is written to play ${r.play.part}; it plays ${part} here`);
      const s = num(p, "seed") ?? fresh();
      values = recipes.map((r) => r.id);
      seeds = recipes.map(() => s);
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
    if (vary === "like" && !h.chords) throw new Error("--vary like needs --chords or --from-set: each shape is re-fitted to the chords, never to guessed ones");
    const pads = part === "drums" || part === "hats" ? padsFor(kit).pads : undefined;
    /** One reference's shape, as a WriteResult so the rest of the audition treats it like any variant. */
    const likeVariant = (ref: Melody, sd: number) => {
      const lr = likeShape(ref, { key: h.key!, chords: h.chords!, seed: sd, bars });
      const report = checkPart(part, lr.notes, { bars, style: styleName, chords: parseChords(lr.chords), key: parseKeyArg(h.key!).key });
      const r: WriteResult = { notes: lr.notes, plan: [], key: lr.key, chords: lr.chords, harmony: "given", report };
      return { r, extra: { difference: lr.difference, reference: `${ref.artist} - ${ref.title} (${ref.section} ${ref.role})` } };
    };
    // --vary patch: ONE set of notes for every patch, so only the sound changes
    const shared = vary === "patch" ? writePart(styleName, part, { bars, seed: seeds[0], key: h.key, chords: h.chords, pads, kick: kickFixed, mode: modeFixed }) : undefined;
    const variants = seeds.map((sd, i) => {
      const letter = String.fromCharCode(65 + i);
      const v = values[i];
      const lv = vary === "like" ? likeVariant(refs[i], sd) : undefined;
      const r = lv?.r ?? shared ?? writePart(styleName, part, {
        bars, seed: sd, key: h.key, chords: h.chords, pads,
        kick: (vary === "kick" ? v : kickFixed) as (typeof KICKS)[number] | undefined,
        mode: (vary === "mode" ? v : modeFixed) as (typeof MODES)[number] | undefined,
        ending: vary === "ending" ? (v as Ending) : undefined,
      });
      const end = shortEnd(r);
      const dim = vary === "seed" ? (end ? ` end:${end}` : "") : vary === "ending" ? ` end:${end ?? v}` : ` ${vary}:${v}`;
      return { letter, seed: sd, value: v, r, clip: vary === "patch" ? `${letter} patch:${v}` : `${letter} s${sd}${dim}`, extra: lv?.extra };
    });
    const same = (a: Note[], b: Note[]) => JSON.stringify(a) === JSON.stringify(b);
    if (vary !== "patch")
      variants.forEach((x, i) => {
        const twin = variants.slice(0, i).find((y) => same(y.r.notes, x.r.notes));
        if (twin) warnings.push(`${x.letter} came out identical to ${twin.letter} (that ${vary} change made no difference here)`);
      });

    // read the set, check every target, then write. --vary patch: one track per variant.
    const live = await ctx.live();
    const tracks = await live.song.get("tracks");
    const trackName = str(p, "track") ?? `Audition ${PART_LABEL[part]}`;
    const trackNames = variants.map((x) => (vary === "patch" ? `Audition ${x.letter} ${x.value}` : trackName));
    const existing = await findMidiTracks(tracks, trackNames);
    const len = bars * 4;
    let first: number | undefined;
    const startBar = (i: number) => first! + i * (bars + 1);
    if (dest.scene === undefined) {
      first = dest.bar === "auto" ? await nextFreeBar(live) : dest.bar!;
      await checkArrangementTargets(variants.map((_, i) => ({ track: existing[i], name: trackNames[i], start: (startBar(i) - 1) * 4, beats: len })), force);
    } else await checkSessionTargets(variants.map((_, i) => ({ track: existing[i], name: trackNames[i], slot: dest.scene! - 1 + i })), force);

    const targets: Track[] = [];
    const created: string[] = [];
    const loaded: string[] = [];
    if (vary === "patch") {
      // every patch is loaded and resolved before any value is set or any clip is written
      const prepared: PreparedPatch[] = [];
      for (const [i, name] of trackNames.entries()) {
        const t = await ensureTrack(live, name, undefined, tracks);
        if (t.created) created.push(name);
        targets.push(t.track);
        prepared.push(await preparePatch(live, t.track, name, recipes[i], { force, owned: true, created: t.created }));
      }
      for (const [i, pp] of prepared.entries()) {
        const res = await commitPatch(live, pp);
        loaded.push(...(res.loaded ?? []).map((d) => `${trackNames[i]} <- ${d}`));
        if (res.skipped) warnings.push(...res.skipped.map((s) => `${recipes[i].id}: not applied ${s}`));
      }
    } else {
      const t = await ensureTrack(live, trackName, load, tracks);
      if (t.warning) warnings.push(t.warning);
      if (t.created) created.push(trackName);
      if (t.loaded) loaded.push(t.loaded);
      targets.push(...variants.map(() => t.track));
    }
    if (dest.scene !== undefined) await ensureScenes(live, dest.scene + variants.length - 1);
    const placed: AuditionVariant[] = [];
    for (const [i, x] of variants.entries()) {
      const where = first !== undefined ? { bars: [startBar(i), startBar(i) + bars - 1] as [number, number] } : { scene: dest.scene! + i };
      if (first !== undefined) await replaceArrangementClip(targets[i], (startBar(i) - 1) * 4, len, x.r.notes, x.clip, { force });
      else await pushClip(live, targets[i], dest.scene! - 1 + i, x.r.notes, len, x.clip, { force });
      placed.push({
        letter: x.letter, seed: x.seed, vary, ...(x.value !== undefined ? { [vary]: x.value } : {}), ...(x.extra ?? {}), ...where, clip: x.clip,
        ...(vary === "patch" ? { track: trackNames[i] } : {}),
        ...(x.r.plan.length ? { plan: x.r.plan } : {}), report: x.r.report,
      });
    }
    if (first !== undefined) await showArrangement(live, (first - 1) * 4);

    const r0 = variants[0].r;
    const saved = saveAuditionReceipt({
      style: styleName, part, ...(r0.key ? { key: r0.key } : {}), ...(r0.chords ? { chords: r0.chords } : {}), harmony: r0.harmony,
      track: vary === "patch" ? trackNames.join(", ") : trackName, vary, barsEach: bars, bpm: style.bpm,
      ...(pads ? { kit } : {}), ...(kickFixed ? { kick: kickFixed } : {}), ...(modeFixed ? { mode: modeFixed } : {}),
      ...(vary === "like" ? { like: values } : {}),
      ...(vary === "patch" ? { patches: values } : {}),
      ...(vary === "patch" ? (created.length || loaded.length ? { created, loaded } : {}) : created.length ? { created: true, loaded: loaded[0] ?? null } : {}),
      variants: placed,
    });
    const span = (v: AuditionVariant) => (v.bars ? `bars ${v.bars[0]}-${v.bars[1]}` : `scene ${v.scene}`);
    return {
      ...(vary === "patch" ? { tracks: trackNames } : { track: trackName }),
      ...(first !== undefined ? { bars: `${first}-${startBar(variants.length - 1) + bars - 1}` } : { scenes: `${dest.scene}-${dest.scene! + variants.length - 1}` }),
      variants: placed.map((v) => `${v.clip} (${span(v)})`),
      receipt: path.relative(ROOT, saved.file).split(path.sep).join("/"),
      ...(warnings.length ? { warnings } : {}),
    };
  },
};
