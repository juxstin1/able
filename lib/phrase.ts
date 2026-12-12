// Phrase-based writing engine (docs/specs/03-phrase-writing.md). Offline and pure - no Live.
//
// One seeded plan gives every bar a role, and every part reads the same plan, so variation lands on
// the same bars in drums, bass and keys:
//   est  - the established bar          rep - a repeat of its source bar (0 changes)
//   turn - <= 2 events changed           ans - the answer / altered ending
//   end  - <= 4 events changed plus a fill or a gap (always the last bar of 4+ bars)
// e.g. 8 bars: "est rep est turn est rep ans end". Bars 1 and 5 are always `est`, bar 4 is turn/ans.
// The seed picks STRUCTURE (plan template, cell, departures, ending, fill). Humanise is a separate
// final pass keyed off its own derived seed. The engine never touches lib/midi.ts's global RNG,
// except trap/boombap drums and hats, which are still the legacy generators (see writePart).
//
// ---- API (round 2's `able gen` calls these)
//
// writePart(style, part, opts) => { notes, plan, key, chords, harmony, report }
//   style:  "ukg" | "house" (phrase drums) | "trap" | "boombap" (legacy drums, phrase tonal parts)
//   part:   "drums" | "hats" | "bass" | "keys" | "keysCalm" | "hook"
//   opts: {
//     bars, seed                       required. Same seed + opts = identical notes.
//     key?: "E minor" | "Fm" | "F#maj" | "E dorian" | "F1"   ("F1" = the old --root: F minor, octave 1)
//                                      REQUIRED for bass/keys/keysCalm/hook - they throw without it.
//     chords?: "Em9:2 Cmaj9:2 Am11:2 Bm7:2"   REQUIRED for hook. Without it the tonal parts use the
//                                      style's progression in `key` and report harmony: "assumed".
//     pads?: Pads                      drum pad map (lib/kits.ts padsFor(kit).pads). Default GM DRUM.
//     kick?: "and2" | "classic" | "four"   ukg skeleton. Default and2 (kick 0 + 1.5, the kept loops).
//     mode?: "pocket" | "rolling" | "held" bass. Default pocket (ukg, boombap), rolling (house), held (trap).
//     register?: [lo, hi]              bass: roots sit in lo..lo+11 (default: tonic at the key's octave,
//                                      1 if none, roots within -8..+3 of it); keys: top-voice range
//                                      (default 64-76); hook: note range (default 67-79).
//     interplay?: "overlap" | "hocket" hook vs bass. hocket = never an onset shared with the bass.
//     bassNotes?: Note[]               hook: the bass to play against. Default: this engine's bass for
//                                      the same style/seed/key/chords/plan.
//     section?: "intro" | "build" | "drop" | "breakdown" | "outro"   calmer plan / forced ending.
//     plan?: Role[]                    override the seeded plan (an 8-bar template, or one role per bar).
//     planSeed?: number                seed for the plan only (default: seed).
//     ending?: Ending                  force the end bar, everything else as the seed made it (for
//                                      `able audition --vary ending`): drums hatFill | drumFill | gap,
//                                      hats hatFill | gap, bass octave | gap. Other parts have one ending.
//   }
//   returns { notes: Note[], plan: Role[], key: "E minor" | null, chords: "Em9:2 ..." | null,
//             harmony: "given" | "assumed" | "none" (drums/hats), report: PartReport }
//
// checkPart(part, notes, ctx) => PartReport
//   The spec's offline checks as data, for any notes (not only this engine's). ctx: { bars, plan?,
//   chords?, key?, kicks?, bassNotes?, interplay?, mode?, pads?, hookRegister?, keysTop? }.
//   PartReport: { part, bars, plan, form ("AABA..."), distinctBars, pitchClasses (per 2-bar cell),
//   onKick (bass, 0..1), lowest {midi, name, hz}, velocity {min, max, range}, checks: [{name, pass,
//   value, want}], pass }. Checks that need missing ctx (no chords, no kicks) are left out, not passed.
//
// plan(seed, bars = 8, section?) => Role[]   phraseStyle(style) => the old STYLES call shapes.
//
// Thresholds come from 24 transcribed notes (learn/edm-ukg-2026-12-02/NOTE-EXCERPTS.csv) and are
// starting points. Passing them proves the generator follows the spec, not that it sounds good.
import { DRUM, hit, rand, seed as seedGlobal, type Note } from "./midi.js";
import { UKG_KICKS, hatFillNotes, drumFillNotes, kickSnare, trapHats, straightHats, type Pads, type UkgKick } from "./patterns.js";
import {
  QUALITIES, chordAt, chordTimeline, formatChords, hz, noteName, parseChords, parseKeyArg, pcName, progressionChords, scalePcs,
  type Chord, type Key,
} from "./harmony.js";

export type Part = "drums" | "hats" | "bass" | "keys" | "keysCalm" | "hook";
export type Role = "est" | "rep" | "turn" | "ans" | "end";
export type Section = "intro" | "build" | "drop" | "breakdown" | "outro";
export type BassMode = "pocket" | "rolling" | "held";
export type Interplay = "overlap" | "hocket";
export const PARTS: readonly Part[] = ["drums", "hats", "bass", "keys", "keysCalm", "hook"];
export const TONAL_PARTS: readonly Part[] = ["bass", "keys", "keysCalm", "hook"];
export type Ending = "hatFill" | "drumFill" | "gap" | "octave";
/** The endings `ending` can force, per part. A part missing here has one ending. */
export const ENDINGS: Partial<Record<Part, readonly Ending[]>> = { drums: ["hatFill", "drumFill", "gap"], hats: ["hatFill", "gap"], bass: ["octave", "gap"] };

const mod12 = (n: number) => ((n % 12) + 12) % 12;
const q16 = (t: number) => Math.round(t * 4);
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const EPS = 1e-9;

// ---- RNG: our own stream per decision, so one part's choices never shift another's

export interface Rng {
  next(): number;
  int(n: number): number;
  pick<T>(a: readonly T[]): T;
  chance(p: number): boolean;
  weighted<T>(items: readonly (readonly [T, number])[]): T;
}
export function makeRng(seed: number): Rng {
  let a = seed | 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  function pick<T>(arr: readonly T[]): T {
    if (!arr.length) throw new Error("pick from an empty list");
    return arr[int(arr.length)];
  }
  function weighted<T>(items: readonly (readonly [T, number])[]): T {
    const tot = items.reduce((s, [, w]) => s + w, 0);
    let x = next() * tot;
    for (const [v, w] of items) if ((x -= w) < 0) return v;
    return items[items.length - 1][0];
  }
  return { next, int, pick, weighted, chance: (p) => next() < p };
}
/** A 32-bit seed derived from (seed, salt) - one independent stream per decision. */
export function mix(seed: number, salt: string): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < salt.length; i++) h = Math.imul(h ^ salt.charCodeAt(i), 0x01000193) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
const jitter = (seed: number, salt: string) => (mix(seed, salt) / 4294967296) * 2 - 1;

/** The final humanise pass. Jitter is a hash of (seed, lane, pitch, time), not a stream, so the same
 *  hit gets the same nudge whichever part it is written in (the hats part = the drums' hat lane). */
function humaniseBy(notes: Note[], seed: number, lane: string, vel: number, time: number): Note[] {
  return notes.map((n) => {
    const k = `${lane}:${n.pitch}:${Math.round(n.time * 960)}`;
    const v = Math.max(1, Math.min(127, Math.round(n.velocity + jitter(seed, "v" + k) * vel)));
    const t = time && n.time > 0 ? Math.max(0, n.time + jitter(seed, "t" + k) * time) : n.time;
    return { ...n, velocity: v, time: t };
  });
}
const byTime = (a: Note, b: Note) => a.time - b.time || a.pitch - b.pitch;

// ---- Plan

/** 8-bar plan shapes. All keep bar 1 and 5 `est`, bar 4 `turn`/`ans`, bar 8 `end`. [0] is the spec's example. */
export const PLAN_TEMPLATES: readonly (readonly Role[])[] = [
  ["est", "rep", "est", "turn", "est", "rep", "ans", "end"],
  ["est", "rep", "turn", "ans", "est", "rep", "turn", "end"],
  ["est", "turn", "est", "ans", "est", "turn", "est", "end"],
  ["est", "rep", "est", "ans", "est", "rep", "turn", "end"],
];

/** Fit an 8-bar template to `bars`. 4 bars use the first half's shape plus an end (est rep turn end).
 *  Longer requests repeat the 8, and the last bar is always `end`. Under 4 bars there is no end bar -
 *  a 1-2 bar loop with a fill in it would repeat the fill on every pass. Calm sections (intro,
 *  breakdown, outro) keep turn/ans only on bar 4 of each 8. */
export function planFrom(template: readonly Role[], bars: number, section?: Section): Role[] {
  if (template.length !== 8) throw new Error(`a plan template has 8 roles, got ${template.length}`);
  if (!Number.isInteger(bars) || bars < 1) throw new Error(`bars must be a whole number >= 1, got ${bars}`);
  let roles: Role[];
  if (bars === 1) roles = ["est"];
  else if (bars === 2) roles = [template[0], template[3]];
  else if (bars === 3) roles = [template[0], template[1], "end"];
  else if (bars === 4) roles = [template[0], template[1], template[3], "end"];
  else {
    roles = range(bars).map((i) => template[i % 8]);
    roles[bars - 1] = "end";
  }
  if (section === "intro" || section === "breakdown" || section === "outro")
    roles = roles.map((r, i) => ((r === "turn" || r === "ans") && i % 8 !== 3 && !(bars === 4 && i === 2) ? "rep" : r));
  return roles;
}

/** One role per bar from the seed. Same seed, same plan. */
export function plan(seed: number, bars = 8, section?: Section): Role[] {
  return planFrom(PLAN_TEMPLATES[makeRng(mix(seed, "plan")).int(PLAN_TEMPLATES.length)], bars, section);
}

// ---- Style profiles (the phrase-engine side of lib/styles.ts)

type Stab = readonly [number, number]; // [beat in bar, duration]
const UKG_STABS: readonly (readonly Stab[])[] = [
  [[0.5, 0.3], [1.5, 0.3], [2.5, 0.3], [3.5, 0.3]], // the skank the kept loops used
  [[0, 0.5], [0.75, 0.25], [1.5, 0.4], [2.5, 0.5], [3.25, 0.25]], // 2-step push
  [[0, 0.75], [1.5, 0.3], [2.75, 0.25], [3.5, 0.3]],
  [[0.5, 0.3], [1.25, 0.25], [2.5, 0.3], [3.5, 0.4]],
];
const HOUSE_STABS: readonly (readonly Stab[])[] = [
  [[0.5, 0.25], [1.5, 0.25], [2.5, 0.25], [3.5, 0.25]],
  [[0, 0.5], [1.5, 0.5], [3, 0.75]],
  [[0.5, 0.4], [1.75, 0.25], [2.5, 0.4], [3.75, 0.25]],
];

interface Profile {
  drums: "phrase" | "legacy";
  kick: UkgKick;
  swing: number;
  houseHats: boolean; // open hat on every 8th offbeat
  bassMode: BassMode;
  progression: number[]; // scale degrees of the key's own mode
  chordsPerBar: number;
  size: 3 | 4 | 5; // triad / 7th / 9th
  stabs: readonly (readonly Stab[])[];
  estKicks: number[]; // legacy styles: where the kick sits, for the bass's pocket
}
const PROFILES: Record<string, Profile> = {
  ukg: { drums: "phrase", kick: "and2", swing: 0.62, houseHats: false, bassMode: "pocket", progression: [0, 0, 3, 4], chordsPerBar: 1, size: 5, stabs: UKG_STABS, estKicks: [] },
  house: { drums: "phrase", kick: "four", swing: 0.54, houseHats: true, bassMode: "rolling", progression: [0, 0, 5, 3, 0, 0, 5, 4], chordsPerBar: 2, size: 4, stabs: HOUSE_STABS, estKicks: [] },
  trap: { drums: "legacy", kick: "and2", swing: 0.5, houseHats: false, bassMode: "held", progression: [0, 5, 3, 4], chordsPerBar: 1, size: 4, stabs: [[[0, 4]]], estKicks: [0, 1.5, 3.5] },
  boombap: { drums: "legacy", kick: "and2", swing: 0.6, houseHats: false, bassMode: "pocket", progression: [0, 3, 4, 3], chordsPerBar: 1, size: 4, stabs: [[[0, 0.5], [1.5, 0.5], [3, 0.75]]], estKicks: [0, 1.75, 2.5] },
};
export const PHRASE_STYLES = Object.keys(PROFILES);

// ---- Drums and hats

interface DHit { p: number; t: number; v: number; d: number; lane: "skel" | "hat" | "fill"; step?: number }
interface HatChange { kind: "drop" | "open"; step: number }
interface DrumDesign {
  skel: DHit[];
  hats: DHit[];
  turn: { skel: DHit[]; hat: HatChange; label: string };
  ans: { skel: DHit[]; hat: HatChange; label: string };
  end: { kind: "hatFill" | "drumFill" | "gap"; style: string; beats: number; label: string };
}
const HAT_TEMPLATES: readonly (readonly number[])[] = [
  range(16),
  range(15), // all but the last 16th - a breath before the downbeat
  [0, 2, 3, 4, 6, 7, 8, 10, 11, 12, 14, 15], // 8ths + the "a" 16ths
  [0, 2, 4, 5, 6, 8, 10, 12, 13, 14, 15],
];
const OPEN_SETS: readonly (readonly number[])[] = [[6, 14], [14], [6], [2, 10], [10, 14]];
const HAT_FILLS = ["roll32", "triplet", "accelerando"] as const; // the kept ones (graph/verdicts.yaml); stutter-gate was binned
const DRUM_FILLS = ["snare-buildup"] as const; // kick-snare-stutter and snare-roll-sim were binned; perc-cascade is ear candy, not a last-beat fill

function designDrums(pr: Profile, kick: UkgKick, D: Pads, r: Rng, section?: Section, ending?: Ending): DrumDesign {
  const kicks = UKG_KICKS[kick];
  const skel: DHit[] = kicks.map((k, i) => ({ p: D.kick, t: k, v: i === 0 ? 120 : kick === "four" ? 116 : 112, d: 0.25, lane: "skel" }));
  if (pr.houseHats) skel.push({ p: D.clap, t: 1, v: 105, d: 0.25, lane: "skel" }, { p: D.clap, t: 3, v: 105, d: 0.25, lane: "skel" });
  else
    skel.push(
      { p: D.snare, t: 1, v: 108, d: 0.25, lane: "skel" }, { p: D.clap, t: 1, v: 100, d: 0.25, lane: "skel" },
      { p: D.snare, t: 3, v: 112, d: 0.25, lane: "skel" }, { p: D.clap, t: 3, v: 104, d: 0.25, lane: "skel" },
    );
  // Hat accent map [general]: downbeats 100-110, 8th offbeats 85-95, off-16ths 55-70. The seed picks
  // which 16ths sound, their exact ghost levels and where the open hats go.
  const tpl = r.pick(HAT_TEMPLATES);
  const opensWanted = pr.houseHats ? [2, 6, 10, 14] : r.pick(OPEN_SETS);
  const hasOpen = D.ohat !== D.chat;
  const ghostVel = range(16).map(() => 55 + r.int(16));
  const downVel = 100 + r.int(11);
  const offVel = 85 + r.int(11);
  const hats: DHit[] = tpl.map((step) => {
    const open = hasOpen && opensWanted.includes(step);
    const v = step % 4 === 0 ? downVel : step % 2 === 0 ? offVel : ghostVel[step];
    return { p: open ? D.ohat : D.chat, t: step / 4, v, d: open ? 0.5 : 0.25, lane: "hat", step };
  });
  const isOpen = (s: number) => hats.some((h) => h.step === s && h.p === D.ohat && hasOpen);
  const hatChange = (avoid?: HatChange): HatChange => {
    const opts: HatChange[] = [];
    for (const s of [15, 11, 13, 7]) if (tpl.includes(s)) opts.push({ kind: "drop", step: s });
    if (hasOpen) for (const s of [14, 10, 6]) if (!isOpen(s)) opts.push({ kind: "open", step: s });
    const ok = opts.filter((o) => !avoid || o.kind !== avoid.kind || o.step !== avoid.step);
    return r.pick(ok.length ? ok : opts);
  };
  // turn: +1 ghost or rim, or a pickup kick (3.75 / 1.75). ans: a pair (the old bar-4 rims) or the other pickup.
  const turnKind = r.pick(["ghost", "rim", "pickup"] as const);
  const pickupAt = r.pick([3.75, 1.75]);
  const turnSkel: DHit[] =
    turnKind === "ghost" ? [{ p: D.snare, t: r.pick([0.75, 2.75, 3.25]), v: 62, d: 0.15, lane: "skel" }]
    : turnKind === "rim" ? [{ p: D.rim, t: r.pick([2.75, 3.5]), v: 84, d: 0.2, lane: "skel" }]
    : [{ p: D.kick, t: pickupAt, v: 96, d: 0.25, lane: "skel" }];
  const ansKind = r.pick((["rims", "ghosts", "pickup"] as const).filter((k) => !(k === "rims" && turnKind === "rim") && !(k === "ghosts" && turnKind === "ghost")));
  const ansSkel: DHit[] =
    ansKind === "rims" ? [{ p: D.rim, t: 2.75, v: 84, d: 0.2, lane: "skel" }, { p: D.rim, t: 3.5, v: 80, d: 0.2, lane: "skel" }]
    : ansKind === "ghosts" ? [{ p: D.snare, t: 2.75, v: 60, d: 0.15, lane: "skel" }, { p: D.snare, t: 3.25, v: 64, d: 0.15, lane: "skel" }]
    : [{ p: D.kick, t: turnKind === "pickup" ? (pickupAt === 3.75 ? 1.75 : 3.75) : pickupAt, v: 96, d: 0.25, lane: "skel" }];
  const turnHat = hatChange();
  const ansHat = hatChange(turnHat);
  const picked: DrumDesign["end"]["kind"] =
    section === "build" ? "drumFill" : section === "breakdown" ? "gap"
    : r.weighted([["hatFill", 4], ["drumFill", 2], ["gap", 3]] as const);
  // a forced ending still draws the pick, so nothing after it in the stream moves
  const endKind = ending && ending !== "octave" ? ending : picked;
  const beats = endKind === "gap" ? 0.5 : r.pick([1, 2]);
  const style = endKind === "hatFill" ? r.pick(HAT_FILLS) : endKind === "drumFill" ? r.pick(DRUM_FILLS) : "gap";
  const lbl = (h: HatChange) => `${h.kind} hat ${h.step / 4}`;
  return {
    skel, hats,
    turn: { skel: turnSkel, hat: turnHat, label: `${turnKind} ${turnSkel[0].t} + ${lbl(turnHat)}` },
    ans: { skel: ansSkel, hat: ansHat, label: `${ansKind} ${ansSkel.map((h) => h.t).join("/")} + ${lbl(ansHat)}` },
    end: { kind: endKind, style, beats, label: endKind === "gap" ? "gap 0.5 beat" : `${endKind} ${style} ${beats} beat${beats > 1 ? "s" : ""}` },
  };
}

function applyHat(hats: DHit[], c: HatChange, D: Pads): DHit[] {
  if (c.kind === "drop") return hats.filter((h) => h.step !== c.step);
  return hats.map((h) => (h.step === c.step ? { ...h, p: D.ohat, d: 0.5 } : h));
}

function drumBar(des: DrumDesign, role: Role, D: Pads, lanes: "drums" | "hats"): DHit[] {
  let skel = des.skel;
  let hats = des.hats;
  let fill: DHit[] = [];
  if (role === "turn" || role === "ans") {
    skel = [...skel, ...des[role].skel];
    hats = applyHat(hats, des[role].hat, D);
  } else if (role === "end") {
    const e = des.end;
    const from = 4 - e.beats - 0.001;
    hats = hats.filter((h) => h.t < from);
    if (e.kind !== "hatFill") skel = skel.filter((h) => h.t < from);
    if (e.kind === "hatFill") fill = hatFillNotes(e.style as (typeof HAT_FILLS)[number], 4 - e.beats, e.beats, D).map((n) => ({ p: n.pitch, t: n.time, v: n.velocity, d: n.duration, lane: "fill" }));
    else if (e.kind === "drumFill" && lanes === "drums") fill = drumFillNotes(e.style as (typeof DRUM_FILLS)[number], 4 - e.beats, e.beats, D).map((n) => ({ p: n.pitch, t: n.time, v: n.velocity, d: n.duration, lane: "fill" }));
  }
  return lanes === "hats" ? [...hats, ...fill] : [...skel, ...hats, ...fill];
}

function writeDrums(pr: Profile, o: { bars: number; seed: number; pads: Pads; kick: UkgKick; section?: Section; ending?: Ending }, roles: Role[], lanes: "drums" | "hats") {
  const des = designDrums(pr, o.kick, o.pads, makeRng(mix(o.seed, "drums")), o.section, o.ending);
  const shift = (pr.swing - 0.5) * 0.5; // swing the hats' off-16ths only - kick and snare stay straight (C09)
  const raw: Record<DHit["lane"], Note[]> = { skel: [], hat: [], fill: [] };
  roles.forEach((role, i) =>
    drumBar(des, role, o.pads, lanes).forEach((h) => {
      const sw = h.lane === "hat" && h.step !== undefined && h.step % 2 === 1 ? shift : 0;
      raw[h.lane].push(hit(h.p, i * 4 + h.t + sw, h.v, h.d));
    }),
  );
  const hs = mix(o.seed, "humanise");
  const notes = [
    ...humaniseBy(raw.skel, hs, "skel", 3, 0), // velocity only: the anchor stays on the grid
    ...humaniseBy(raw.hat, hs, "hat", 4, 0.006),
    ...humaniseBy(raw.fill, hs, "fill", 2, 0.002),
  ].sort(byTime);
  const kicks = raw.skel.filter((n) => n.pitch === o.pads.kick).map((n) => n.time);
  return { notes, kicks, design: des };
}

// Kick positions of the legacy trap/boombap skeletons (lib/patterns.ts kickSnare), without running them.
function legacyKicks(style: string, bars: number): number[] {
  const out: number[] = [];
  const trap = [[1.5, 3.5], [1.75, 3.25], [1.5, 2.75, 3.5], [0.75, 1.5, 3.75]];
  for (let b = 0; b < bars; b++) {
    const ks = style === "trap" ? [0, ...trap[b % 4]] : [0, 1.75, 2.5, ...(b % 2 === 1 ? [3.75] : [])];
    out.push(...ks.map((k) => b * 4 + k));
  }
  return out;
}

// ---- Harmony context shared by the tonal writers

interface Harm {
  key: Key;
  chords: Chord[];
  scale: number[];
  rootLo: number; // bass roots sit in rootLo..rootLo+11
}
const bassRootPitch = (h: Harm, pc: number) => h.rootLo + mod12(pc - h.rootLo);
const fifthOf = (c: Chord) => (c.pcs.includes(mod12(c.root + 7)) ? 7 : c.pcs.includes(mod12(c.root + 6)) ? 6 : c.pcs.includes(mod12(c.root + 8)) ? 8 : 7);
/** The 7th a bass or hook may use over this chord: b7 when it is in the chord or the key, else maj7 when
 *  in the chord, else none. */
function seventhOf(c: Chord, scale: number[]): number | undefined {
  if (c.pcs.includes(mod12(c.root + 10)) || (scale.includes(mod12(c.root + 10)) && !c.pcs.includes(mod12(c.root + 11)))) return 10;
  if (c.pcs.includes(mod12(c.root + 11))) return 11;
  return undefined;
}
/** Chord tones plus the 7th and 9th the key allows - what a held melody note may be. */
export function allowedPcs(c: Chord, scale: number[]): Set<number> {
  const s = new Set(c.pcs);
  const sev = seventhOf(c, scale);
  if (sev !== undefined) s.add(mod12(c.root + sev));
  const ninth = mod12(c.root + 2);
  if (scale.includes(ninth) || c.pcs.includes(ninth)) s.add(ninth);
  return s;
}
/** The key's scale, with any chord tone outside it replacing the scale notes a semitone away (a borrowed
 *  major V in minor brings its leading tone with it). */
export function localScale(scale: number[], c: Chord): number[] {
  let s = [...scale];
  for (const pc of c.pcs)
    if (!s.includes(pc)) {
      s = s.filter((x) => mod12(x - pc) !== 1 && mod12(pc - x) !== 1);
      s.push(pc);
    }
  return s.sort((a, b) => a - b);
}
export function stepFrom(p: number, steps: number, scale: number[]): number {
  let q = p;
  for (let k = 0; k < Math.abs(steps); k++) {
    do q += Math.sign(steps);
    while (!scale.includes(mod12(q)));
  }
  return q;
}

// ---- Bass

type Iv = "root" | "oct" | "fifth" | "b7" | "appr";
interface BEv { t: number; dur: number; iv: Iv; accent?: boolean }
interface BassDesign { cell: BEv[][]; deps: Iv[]; apprUp: boolean; endKind: "octave" | "gap"; turnTo: Iv; turnAlt: Iv }

function sampleWeighted(r: Rng, items: [number, number][], n: number): number[] {
  const pool = items.filter(([, w]) => w > 0);
  const out: number[] = [];
  while (out.length < n && pool.length) {
    const tot = pool.reduce((s, [, w]) => s + w, 0);
    let x = r.next() * tot;
    let i = 0;
    for (; i < pool.length - 1; i++) if ((x -= pool[i][1]) < 0) break;
    out.push(pool[i][0]);
    pool.splice(i, 1);
  }
  return out;
}

function pocketSteps(r: Rng, kicks16: number[], second: boolean): number[] {
  const n = r.weighted([[3, 2], [4, 4], [5, 3], [6, 1]] as const);
  // 25-50% of the onsets on a kick: the study rejects a never-coincide rule.
  const lo = Math.ceil(0.25 * n);
  const hi = Math.floor(0.5 * n);
  const kOn = Math.min(kicks16.length, lo + r.int(hi - lo + 1));
  const down = kicks16.includes(0) && kOn > 0 && r.chance(second ? 0.5 : 0.8);
  const ks = down ? [0] : [];
  const rest = kicks16.filter((k) => !ks.includes(k));
  while (ks.length < kOn && rest.length) ks.push(rest.splice(r.int(rest.length), 1)[0]);
  // the 16th after a kick and the 8th offbeats are the pocket
  const cands = range(16)
    .filter((s) => !kicks16.includes(s))
    .map((s): [number, number] => [s, 1 + (kicks16.includes(s - 1) ? 4 : 0) + (s % 4 === 2 ? 3 : 0) + (!down && s <= 2 ? 3 : 0)]);
  return [...ks, ...sampleWeighted(r, cands, n - ks.length)].sort((a, b) => a - b);
}
function rollingSteps(r: Rng): number[] {
  const n = r.weighted([[3, 3], [4, 4], [5, 2]] as const);
  const first = r.pick([0, 0, 2]);
  const cands = range(16).filter((s) => s > first).map((s): [number, number] => [s, s % 2 === 0 ? 3 : 1]);
  return [first, ...sampleWeighted(r, cands, n - 1)].sort((a, b) => a - b);
}
const heldSteps = (r: Rng) => [r.pick([0, 0, 2]), r.pick([6, 8, 10]), r.pick([12, 14])];
function stepsOk(steps: number[]) {
  if (steps.length < 3 || steps.length > 6 || steps[0] > 2) return false;
  const gaps = steps.map((s, i) => (i + 1 < steps.length ? steps[i + 1] : 16) - s);
  return gaps.some((g) => g >= 3); // room for one long note (>= 0.75 beat)
}

const gapAfter = (evs: BEv[], i: number) => (i + 1 < evs.length ? evs[i + 1].t : 4) - evs[i].t;
/** Every bar: at least one long note (>= 0.75 beat) and one short (<= 0.3). */
function ensureLongShort(evs: BEv[], legato: boolean) {
  let L = evs.findIndex((e) => e.dur >= 0.75);
  if (L < 0) {
    L = range(evs.length).reduce((b, i) => (gapAfter(evs, i) > gapAfter(evs, b) ? i : b), 0);
    evs[L].dur = Math.max(evs[L].dur, Math.min(gapAfter(evs, L) + (legato ? 0.06 : 0), 1));
  }
  if (!evs.some((e) => e.dur <= 0.3)) {
    const i = [...range(evs.length)].reverse().find((k) => k !== L && k !== 0) ?? evs.length - 1;
    evs[i].dur = 0.25;
  }
}

function designBass(mode: BassMode, kicks16: number[], r: Rng, section?: Section, ending?: Ending): BassDesign {
  const deps = r.pick([["fifth", "oct"], ["oct", "b7"], ["fifth"], ["b7", "fifth"], ["oct", "fifth"], ["b7"]] as Iv[][]);
  const appr = r.chance(0.5);
  const apprUp = r.chance(0.3);
  const cell: BEv[][] = [];
  for (let b = 0; b < 2; b++) {
    let steps: number[] = [];
    // pocket: the 2-bar cell aims at the middle of the 25-50% on-kick band, so a pickup kick or an
    // end-bar gap elsewhere cannot push the part out of it
    const onK = (st: number[]) => st.filter((x) => kicks16.includes(x)).length;
    const cellOk = (st: number[]) => {
      if (mode !== "pocket" || b === 0) return true;
      const prev = cell[0].map((e) => q16(e.t));
      const share = (onK(prev) + onK(st)) / (prev.length + st.length);
      return share >= 0.28 && share <= 0.45;
    };
    for (let tries = 0; tries < 300; tries++) {
      steps = mode === "held" ? heldSteps(r) : mode === "rolling" ? rollingSteps(r) : pocketSteps(r, kicks16, b === 1);
      if (stepsOk(steps) && cellOk(steps) && (b === 0 || steps.join() !== cell[0].map((e) => q16(e.t)).join())) break;
    }
    const w: [Iv, number][] = [["root", 3], [deps[0], 3], ...(deps[1] ? [[deps[1], 2] as [Iv, number]] : [])];
    const evs: BEv[] = steps.map((s, i) => ({ t: s / 4, dur: 0, iv: i === 0 ? "root" : r.weighted(w) }));
    // a semitone into the next bar's root - chromatic, so never on a beat
    if (b === 1 && appr && steps[steps.length - 1] % 4 !== 0) evs[evs.length - 1].iv = "appr";
    cell.push(evs);
  }
  // 2-4 pitch classes per cell: at least one departure that is not just the octave
  if (!cell.flat().some((e) => e.iv === "fifth" || e.iv === "b7" || e.iv === "appr")) cell[0][cell[0].length - 1].iv = deps.find((d) => d !== "oct") ?? "fifth";
  for (const evs of cell) {
    if (mode === "pocket") {
      evs.forEach((e, i) => {
        const nat = i === 0 ? r.pick([0.75, 1, 1.5]) : e.iv === "oct" || e.iv === "appr" ? 0.25 : e.iv === "root" ? 0.5 : r.pick([0.25, 0.5]);
        e.dur = Math.min(nat, gapAfter(evs, i));
      });
    } else {
      // legato with a slight overlap so a glide patch slides (OP_808 Glide On); one short flick per bar
      evs.forEach((e, i) => (e.dur = gapAfter(evs, i) + 0.06));
      let f = evs.findIndex((e, i) => i > 0 && (e.iv === "oct" || e.iv === "appr"));
      if (f < 0) f = mode === "held" ? 1 : range(evs.length).slice(1).reduce((b, i) => (gapAfter(evs, i) < gapAfter(evs, b) ? i : b), 1);
      evs[f].dur = 0.25;
    }
    ensureLongShort(evs, mode !== "pocket");
  }
  const picked = section === "build" ? "octave" : section === "breakdown" ? "gap" : r.pick(["octave", "gap"] as const);
  const endKind = ending === "octave" || ending === "gap" ? ending : picked; // forced: the pick is still drawn
  // the turn swaps a pitch to the 5th or b7, never the octave - that is the A' landing's move
  const turnTo = r.pick(["fifth", "b7"] as Iv[]);
  return { cell, deps, apprUp, endKind, turnTo, turnAlt: turnTo === "fifth" ? "b7" : "fifth" };
}

/** One bar of the bass form: Q / A (altered ending) / Q over the next harmony / A' (octave accent or gap).
 *  One dimension per variant (claim C07): turn = a pitch, ans = a length, end = the landing. */
function bassBar(d: BassDesign, bar: number, role: Role, legato: boolean, pitchOf: (iv: Iv, t: number) => number): BEv[] {
  let out = d.cell[bar % 2].map((e) => ({ ...e }));
  const last = () => out.length - 1;
  if (role === "turn") {
    // one pitch changes, latest note first, to the first swap that is audible over this chord (a b7 over
    // a maj7 chord plays the 5th). The octave only as a last resort - it is the A' landing's move.
    let done = false;
    for (let i = last(); i >= 1 && !done; i--) {
      if (out[i].iv === "appr") continue;
      const now = pitchOf(out[i].iv, out[i].t);
      const iv = ([d.turnTo, d.turnAlt, "root", ...(Number.isInteger(out[i].t) ? [] : ["appr"])] as Iv[]).find((x) => pitchOf(x, out[i].t) !== now);
      if (iv) {
        out[i].iv = iv;
        done = true;
      }
    }
    if (!done) out[last()].iv = pitchOf("oct", out[last()].t) !== pitchOf(out[last()].iv, out[last()].t) ? "oct" : "fifth";
  } else if (role === "ans") {
    // one attack moves a 16th relative to the kick (later if there is room, else earlier), latest first;
    // lengths follow. A chromatic approach never moves onto a beat. Nothing movable: the last note's length flips.
    const ov = legato ? 0.06 : 0;
    let moved = false;
    for (let i = last(); i >= 1 && !moved; i--) {
      const e = out[i];
      const lo = out[i - 1].t + 0.25;
      const hi = i < last() ? out[i + 1].t - 0.25 : 3.75;
      const dt = [0.25, -0.25].find((x) => e.t + x >= lo - EPS && e.t + x <= hi + EPS && !(e.iv === "appr" && Number.isInteger(e.t + x)));
      if (dt === undefined) continue;
      e.t += dt;
      e.dur = Math.max(0.25, Math.min(e.dur, (i < last() ? out[i + 1].t : 4) - e.t + ov));
      out[i - 1].dur = Math.max(0.25, Math.min(out[i - 1].dur, e.t - out[i - 1].t + ov));
      moved = true;
    }
    if (!moved) {
      const e = out[last()];
      e.dur = e.dur >= 0.5 ? 0.25 : Math.min(4 - e.t, 0.75);
    }
  } else if (role === "end") {
    // an octave landing that is already the octave would change nothing - gap instead
    let kind: "octave" | "gap" | "long" = d.endKind === "octave" && out[last()].iv === "oct" ? "gap" : d.endKind;
    if (kind === "gap") {
      // leave the last beat (or half beat) empty before bar 9
      const cut = [3, 3.5].map((c) => out.filter((e, i) => i === 0 || e.t < c - EPS)).find((k) => k.length >= 3 && k.length < out.length);
      if (cut) {
        out = cut;
        const e = out[last()];
        e.dur = Math.min(e.dur, gapAfter(out, last()) - 0.5);
        if (e.dur < 0.25) e.dur = 0.25;
      } else kind = out[last()].iv === "oct" ? "long" : "octave";
    }
    if (kind === "long") out[last()].dur = Math.min(4 - out[last()].t, 1.5); // last resort: the landing held
    if (kind === "octave") {
      const e = out[last()];
      e.iv = "oct";
      e.dur = Math.max(e.dur, Math.min(0.5, 4 - e.t));
    }
    out[last()].accent = true; // the A' landing, +8
  }
  ensureLongShort(out, legato);
  return out;
}

const BASS_VEL: Record<Iv, number> = { root: 108, oct: 88, fifth: 86, b7: 85, appr: 82 };

function writeBass(h: Harm, o: { bars: number; seed: number; mode: BassMode; section?: Section; kicks?: number[]; ending?: Ending }, roles: Role[], estKicks16: number[]) {
  const r = makeRng(mix(o.seed, "bass"));
  const d = designBass(o.mode, estKicks16, r, o.section, o.ending);
  type BN = Note & { iv: Iv | "first"; bar: number };
  const notes: (BN & { accent?: boolean })[] = [];
  const pitchAt = (iv: Iv, bar: number, t: number) => {
    const ch = chordAt(h.chords, bar * 4 + t);
    const rp = bassRootPitch(h, ch.bass ?? ch.root);
    const slash = ch.bass !== undefined && ch.bass !== ch.root;
    if (iv === "oct") return rp + 12;
    if (iv === "fifth") return slash ? rp + 12 : rp + fifthOf(ch);
    // the b7 when the chord or key has it; over a maj7 chord (or none) the 5th - a bass on the maj7 clashes
    if (iv === "b7") return !slash && seventhOf(ch, h.scale) === 10 ? rp + 10 : rp + fifthOf(ch);
    if (iv === "appr") {
      // a semitone into the next bar's root, from below unless that would leave the register
      const nx = chordAt(h.chords, (bar + 1) * 4);
      const tp = bassRootPitch(h, nx.bass ?? nx.root);
      return d.apprUp || tp - 1 < h.rootLo ? tp + 1 : tp - 1;
    }
    return rp;
  };
  roles.forEach((role, bar) => {
    bassBar(d, bar, role, o.mode !== "pocket", (iv, t) => pitchAt(iv, bar, t)).forEach((e, k) => {
      const iv = k === 0 ? "first" : e.iv;
      notes.push({ pitch: pitchAt(e.iv, bar, e.t), time: bar * 4 + e.t, duration: e.dur, velocity: (k === 0 ? 112 : BASS_VEL[e.iv]) + (e.accent ? 8 : 0), iv, bar, accent: e.accent });
    });
  });
  // 2-4 pitch classes per 2-bar cell: fold the latest departures back onto the root until it fits.
  for (let u = 0; u * 2 < o.bars; u++) {
    const unit = notes.filter((n) => n.bar === 2 * u || n.bar === 2 * u + 1);
    const pcs = () => new Set(unit.map((n) => n.pitch % 12)).size;
    for (const kind of ["appr", "b7", "fifth"] as const)
      for (const n of [...unit].reverse()) {
        if (pcs() <= 4) break;
        if (n.iv !== kind) continue;
        const ch = chordAt(h.chords, n.time);
        n.pitch = bassRootPitch(h, ch.bass ?? ch.root);
        n.iv = "root";
        n.velocity = BASS_VEL.root;
      }
    if (pcs() < 2) {
      // never the bar's first note or the A' landing
      const n = unit.find((x) => x.iv !== "first" && !x.accent);
      if (n) {
        const ch = chordAt(h.chords, n.time);
        n.pitch = bassRootPitch(h, ch.bass ?? ch.root) + fifthOf(ch);
        n.iv = "fifth";
        n.velocity = BASS_VEL.fifth;
      }
    }
  }
  // Guard: the A' bar must differ from the bar four before it (bar 8 vs bar 4). When the plan's
  // turn/ans and the ending happened to land on the same note, drop the landing (a gap) or flip its length.
  const sigOf = (bar: number) => {
    const ns = notes.filter((n) => n.bar === bar).sort(byTime);
    return ns.map((n) => `${q16(n.time - bar * 4)}:${n.pitch - ns[0].pitch}:${Math.round(n.duration * 4)}`).join(" ");
  };
  roles.forEach((role, bar) => {
    if (role !== "end" || bar < 4 || sigOf(bar) !== sigOf(bar - 4)) return;
    const ns = notes.filter((n) => n.bar === bar).sort(byTime);
    const landing = ns[ns.length - 1];
    if (ns.length >= 4 && landing.iv !== "first") notes.splice(notes.indexOf(landing), 1);
    else landing.duration = landing.duration >= 0.5 ? 0.25 : Math.min((bar + 1) * 4 - landing.time, 1);
    const rest = notes.filter((n) => n.bar === bar).sort(byTime);
    rest[rest.length - 1].velocity = Math.max(rest[rest.length - 1].velocity, BASS_VEL.root + 8); // the A' landing
    const room = (i: number) => (rest[i + 1]?.time ?? (bar + 1) * 4) - rest[i].time;
    if (!rest.some((n) => n.duration >= 0.75 - EPS)) {
      const i = range(rest.length).reduce((b, k) => (room(k) > room(b) ? k : b), 0);
      rest[i].duration = Math.min(1, room(i));
    }
    const short = rest.filter((n) => n.iv !== "first" && n.duration < 0.75 - EPS).pop();
    if (!rest.some((n) => n.duration <= 0.3 + EPS) && short) short.duration = 0.25;
  });
  if (o.mode === "pocket" && o.kicks) {
    // Last guard for the band, against the drums' real kicks: slide one inner note a 16th off (or onto)
    // a kick until the share is inside 25-50%. Never a bar's first note or the A' landing.
    const ks = new Set(o.kicks.map(q16));
    const taken = new Set(notes.map((n) => q16(n.time)));
    const share = () => notes.filter((n) => ks.has(q16(n.time))).length / notes.length;
    const canMove = (n: (typeof notes)[number], dt: number, tooMany: boolean) => {
      const t = n.time + dt;
      return ks.has(q16(t)) !== tooMany && !taken.has(q16(t)) && Math.floor(t / 4) === n.bar && !(n.iv === "appr" && q16(t) % 4 === 0);
    };
    for (let guard = 0; guard < 16 && (share() > 0.5 || share() < 0.25); guard++) {
      const tooMany = share() > 0.5;
      const mv = [...notes].reverse().find((n) => {
        if (n.iv === "first" || n.accent || ks.has(q16(n.time)) !== tooMany) return false;
        return [0.25, -0.25].some((dt) => canMove(n, dt, tooMany));
      });
      if (!mv) break;
      const dt = [0.25, -0.25].find((x) => canMove(mv, x, tooMany))!;
      taken.delete(q16(mv.time));
      mv.time += dt;
      taken.add(q16(mv.time));
      const next = notes.filter((n) => n.time > mv.time + EPS).reduce((m, n) => Math.min(m, n.time), (mv.bar + 1) * 4);
      mv.duration = Math.max(0.25, Math.min(mv.duration, next - mv.time));
      const prev = notes.filter((n) => n.time < mv.time - EPS).reduce<(typeof notes)[number] | undefined>((m, n) => (!m || n.time > m.time ? n : m), undefined);
      if (prev && prev.time + prev.duration > mv.time && o.mode === "pocket") prev.duration = Math.max(0.25, mv.time - prev.time);
    }
  }
  const clean = notes.map(({ iv: _iv, bar: _bar, accent: _a, ...n }) => n as Note);
  return { notes: humaniseBy(clean, mix(o.seed, "humanise"), "bass", 2, 0).sort(byTime), design: d };
}

// ---- Keys

const VOICE_PRIORITY = [3, 4, 10, 11, 9, 2, 5, 7, 6, 8, 1];
/** Upper-voice pitch classes: 3rd, 7th, 9th, 11th before the 5th, the root left to the bass (cluster
 *  voicing, claim garage-chords-use-cluster-voicing). A triad keeps its root so it is not a dyad. */
export function voicingPcs(c: Chord, max: number): number[] {
  const ivs = [...new Set(QUALITIES[c.quality])].filter((i) => i !== 0).sort((a, b) => VOICE_PRIORITY.indexOf(a) - VOICE_PRIORITY.indexOf(b));
  const pick = ivs.slice(0, max);
  if (pick.length < 3) pick.push(0);
  return pick.map((i) => mod12(c.root + i));
}
/** Per-voice movement between two voicings: sorted pairwise when the counts match, else each note to the nearest. */
export function voiceMoves(a: number[], b: number[]): number[] {
  const A = [...a].sort((x, y) => x - y);
  const B = [...b].sort((x, y) => x - y);
  if (A.length === B.length) return A.map((x, i) => Math.abs(x - B[i]));
  const near = (x: number, S: number[]) => Math.min(...S.map((y) => Math.abs(x - y)));
  return [...A.map((x) => near(x, B)), ...B.map((y) => near(y, A))];
}
/** Place the pitch classes: top voice inside `top`, a close cluster, and the least total movement from
 *  `prev` with no voice moving more than 4 semitones when any placement allows it (claim C04). */
function placeVoicing(pcs: number[], prev: number[] | null, top: [number, number]): number[] {
  const opts = pcs.map((pc) => range(40).map((k) => top[0] - 16 + k).filter((p) => p <= top[1] && mod12(p) === pc));
  let best: number[] = [];
  let bestScore = Infinity;
  const walk = (i: number, acc: number[]) => {
    if (i === opts.length) {
      const v = [...acc].sort((a, b) => a - b);
      const hi = v[v.length - 1];
      const span = hi - v[0];
      if (new Set(v).size !== v.length || hi < top[0] || hi > top[1] || span > 14) return;
      const mid = (top[0] + top[1]) / 2 - 1;
      let s: number;
      if (prev) {
        const mv = voiceMoves(prev, v);
        const mx = Math.max(...mv);
        s = (mx > 4 ? 100 + mx * 10 : 0) + mv.reduce((x, y) => x + y, 0) + 0.15 * Math.abs(hi - mid);
      } else s = Math.abs(hi - mid) + 0.3 * span;
      if (s < bestScore) {
        bestScore = s;
        best = v;
      }
      return;
    }
    for (const p of opts[i]) walk(i + 1, [...acc, p]);
  };
  walk(0, []);
  if (!best.length) throw new Error(`no voicing for ${pcs.map((p) => pcName(p)).join(" ")} under top ${top.join("-")}`);
  return best;
}

function keysStabs(stabs: readonly Stab[], role: Role): [number, number][] {
  const out = stabs.map(([t, d]) => [t, d] as [number, number]);
  const L = out.length - 1;
  if (role === "turn") {
    // shorten the last stab when that is audible at a 16th, else drop it
    if (out[L][1] >= 0.5 - EPS || out.length < 2) out[L][1] = Math.max(0.125, Math.min(0.25, out[L][1] / 2));
    else out.pop();
  } else if (role === "ans") {
    // push the last stab a 16th early (or late if it would touch the one before)
    const prevEnd = L > 0 ? out[L - 1][0] + out[L - 1][1] : 0;
    if (out[L][0] - 0.25 >= prevEnd - EPS) out[L][0] -= 0.25;
    else if (out[L][0] + 0.25 + out[L][1] <= 4 + EPS) out[L][0] += 0.25;
    else out[L][1] = Math.max(0.125, out[L][1] - 0.25);
  } else if (role === "end") {
    // room before bar 9: drop the last stab, and the one before it while 2 remain
    if (out.length >= 2) out.pop();
    if (out.length >= 3) out.pop();
    if (out.length === stabs.length) out[L][1] = Math.max(0.25, out[L][1] - 0.5);
  }
  return out;
}

function writeKeys(h: Harm, pr: Profile, o: { bars: number; seed: number; top: [number, number]; calm: boolean }, roles: Role[]) {
  const r = makeRng(mix(o.seed, "keys"));
  const stabs = r.pick(pr.stabs);
  const beats = o.bars * 4;
  const spans = chordTimeline(h.chords, beats);
  let prev: number[] | null = null;
  const voicings = spans.map((s) => (prev = placeVoicing(voicingPcs(s.chord, o.calm ? 3 : 4), prev, o.top)));
  const spanAt = (t: number) => spans.findIndex((s) => t >= s.start - EPS && t < s.end - EPS);
  const out: Note[] = [];
  const hasOnbeat = stabs.some(([t]) => Number.isInteger(t));
  roles.forEach((role, bar) => {
    const b0 = bar * 4;
    if (o.calm) {
      // a held pad per chord in the bar, re-struck every bar (no silent bars). The last chord of the
      // bar is where the plan shows: turn releases a beat early, ans pushes the next bar's chord in
      // at 3.5, end leaves half a beat of air before bar 9.
      spans.forEach((s, i) => {
        const on = Math.max(s.start, b0);
        let off = Math.min(s.end, b0 + 4);
        if (off - on < EPS) return;
        const lastInBar = off >= b0 + 4 - EPS;
        if (lastInBar && role === "turn") off -= 1;
        if (lastInBar && (role === "end" || role === "ans")) off -= 0.5;
        if (off - on >= 0.25) for (const p of voicings[i]) out.push(hit(p, on, 80, off - on));
        if (lastInBar && role === "ans") {
          const j = spanAt(b0 + 4) >= 0 ? spanAt(b0 + 4) : i;
          for (const p of voicings[j]) out.push(hit(p, b0 + 3.5, 76, 0.5));
        }
      });
      return;
    }
    for (const [t, d] of keysStabs(stabs, role)) {
      const at = b0 + t;
      const i = spanAt(at);
      if (i < 0) continue;
      const vel = Number.isInteger(t) ? 100 : hasOnbeat ? 88 : 94; // offbeat stabs 12 under the onbeat ones
      for (const p of voicings[i]) out.push(hit(p, at, vel, Math.min(d, spans[i].end - at)));
    }
  });
  return { notes: humaniseBy(out, mix(o.seed, "humanise"), "keys", 3, 0.008).sort(byTime), stabs, voicings: spans.map((s, i) => ({ chord: s.chord.symbol, start: s.start, voicing: voicings[i] })) };
}

// ---- Hook

// Motifs as scale steps from the anchor: an anchor repeated 2-3 times, a step or third departure, a
// stepwise return (Kammy 5-5-5-7-6-5; ten's D-C#-D turn).
const MOTIFS: readonly (readonly number[])[] = [
  [0, 0, 0, 2, 1, 0],
  [0, 0, -1, 0],
  [0, 0, 1, 0],
  [0, 0, 0, -1, 0],
  [0, 0, 2, 1, 0],
  [0, 0, 0, 1, 0],
];

function nearestAllowed(p: number, allowed: Set<number>, lo: number, hi: number, not?: number): number {
  for (let d = 0; d <= 12; d++)
    for (const q of [p - d, p + d]) if (q >= lo && q <= hi && allowed.has(mod12(q)) && q !== not) return q;
  return p;
}

function writeHook(h: Harm, o: { bars: number; seed: number; reg: [number, number]; interplay: Interplay; section?: Section }, roles: Role[], bassNotes: Note[]) {
  const r = makeRng(mix(o.seed, "hook"));
  const [lo, hi] = o.reg;
  let motif = [...r.pick(MOTIFS)];
  const bassOn = new Set(bassNotes.map((n) => q16(n.time)));
  // Entry at 0.5 or 1.0, never the downbeat. 0.75 (the Kammy entry) is left out: one 16th in a
  // motif that plays every other bar alone breaks the >= 90%-on-8ths check.
  const motifBars = range(o.bars).filter((b) => b % 2 === 0);
  const occupied = (t: number) => o.interplay === "hocket" && motifBars.some((b) => bassOn.has(q16(b * 4 + t)));
  const entries = [0.5, 1, 1.5].filter((e) => !occupied(e));
  const entry = entries.includes(0.5) && entries.includes(1) ? r.pick([0.5, 1]) : (entries[0] ?? 0.5);
  const free = range(8).map((k) => entry + k * 0.5).filter((t) => t <= 3.5 && !occupied(t));
  // a hocket against a busy bass leaves fewer 8ths: drop repeated anchors first, then the return, never the peak
  // order: the return, the anchor after the peak (the next landing returns instead), anchors past two, the peak
  while (motif.length > Math.max(2, free.length)) {
    const peakAt = motif.reduce((b, x, i) => (Math.abs(x) > Math.abs(motif[b]) ? i : b), 0);
    const ret = motif.findIndex((x, i) => x !== 0 && i !== peakAt);
    const after = motif.findIndex((x, i) => x === 0 && i > peakAt);
    const extra = motif.findIndex((x, i) => x === 0 && i >= 2 && i < peakAt);
    motif.splice(ret >= 0 ? ret : after >= 0 ? after : extra >= 0 ? extra : peakAt, 1);
  }
  let slots = free.slice(0, motif.length);
  if (free.length > motif.length && r.chance(0.6)) {
    // one breath inside the cell
    const at = 1 + r.int(motif.length - 1);
    slots = [...free.slice(0, at), ...free.slice(at + 1, motif.length + 1)];
  }
  const lastLong = r.chance(0.5);
  const spaceBars = range(o.bars).filter((b) => b % 2 === 1);
  const landFree = [0.5, 1, 1.5, 2].filter((t) => !(o.interplay === "hocket" && spaceBars.some((b) => bassOn.has(q16(b * 4 + t)))));
  const landAt = landFree.includes(0.5) && landFree.includes(1) ? r.pick([0.5, 1]) : (landFree[0] ?? 0.5);
  const ch0 = chordAt(h.chords, entry);
  // The anchor: a tone of bar 1's chord, preferring one that stays a chord tone or 7th/9th over the
  // later motif bars (bar 5 above all) and whose leap, if the motif has one, lands on a chord tone
  // there too - a repeated pitch over moving harmony (Winny) keeps the motif the same motif.
  const leap = motif.find((x) => Math.abs(x) >= 2);
  const holds = (p: number, b: number) => {
    const t = b * 4 + entry;
    const ch = chordAt(h.chords, t);
    if (!allowedPcs(ch, h.scale).has(mod12(p))) return false;
    if (leap === undefined) return true;
    return allowedPcs(chordAt(h.chords, b * 4 + slotsTime(leap)), h.scale).has(mod12(stepFrom(p, leap, localScale(h.scale, ch))));
  };
  function slotsTime(step: number) {
    return slots[Math.max(0, motif.indexOf(step))] ?? entry;
  }
  const cands = range(hi - lo + 1).map((k) => lo + k).filter((p) => p >= lo + 2 && p <= hi - 4 && ch0.pcs.includes(mod12(p)));
  const score = (p: number) => (holds(p, 4) ? 8 : 0) + motifBars.filter((b) => holds(p, b)).length + (mod12(p) === ch0.root ? 0 : 0.5);
  const bestScore = Math.max(...cands.map(score));
  const top = cands.filter((p) => score(p) >= bestScore - 0.5);
  const home = top.length ? r.pick(top) : nearestAllowed(Math.round((lo + hi) / 2), new Set(ch0.pcs), lo, hi);
  let anchor = home;
  type HN = Note & { kind: "anchor" | "dep" | "land" };
  const out: HN[] = [];
  const allowedAt = (t: number) => allowedPcs(chordAt(h.chords, t), h.scale);
  let depPitch = anchor;
  let cellPitches: number[] = [anchor]; // the last motif bar's pitches: a landing stays inside their 5-semitone window
  const landing = (al: Set<number>, near: number, not?: number) => {
    const wlo = Math.max(lo, Math.max(...cellPitches) - 5);
    const whi = Math.min(hi, Math.min(...cellPitches) + 5);
    const inWin = range(whi - wlo + 1).map((k) => wlo + k).filter((p) => al.has(mod12(p)) && p !== not);
    const own = inWin.filter((p) => cellPitches.some((c) => mod12(c) === mod12(p)));
    const pool = own.length ? own : inWin;
    return pool.length ? pool.reduce((b, p) => (Math.abs(p - near) < Math.abs(b - near) ? p : b)) : nearestAllowed(near, al, lo, hi, not);
  };
  roles.forEach((role, bar) => {
    const b0 = bar * 4;
    const motifBar = bar % 2 === 0 && !(role === "end" && bar === o.bars - 1 && o.bars % 2 === 0);
    if (motifBar) {
      // back to the home anchor whenever it is allowed again, else the nearest chord tone to it
      anchor = allowedAt(b0 + entry).has(mod12(home)) ? home : nearestAllowed(home, new Set(chordAt(h.chords, b0 + entry).pcs), lo, hi);
      const notes: HN[] = motif.map((step, k) => {
        const t = b0 + slots[k];
        const ch = chordAt(h.chords, t);
        const al = allowedPcs(ch, h.scale);
        let p = step === 0 ? anchor : stepFrom(anchor, step, localScale(h.scale, ch));
        if (step === 0 && !al.has(mod12(p))) p = nearestAllowed(p, new Set(ch.pcs), lo, hi);
        if (Math.abs(step) >= 2 && !al.has(mod12(p))) p = stepFrom(anchor, Math.sign(step), localScale(h.scale, ch)); // a leap must land on a chord tone
        const isLast = k === motif.length - 1;
        let dur = isLast && lastLong && slots[k] + 1 <= 4 ? 1 : 0.5;
        if (!al.has(mod12(p))) dur = 0.375; // a non-chord tone only passes or neighbours
        return { pitch: p, time: t, duration: dur, velocity: step === 0 ? 85 : 90, kind: step === 0 ? "anchor" : "dep" };
      });
      const peak = notes.reduce((a, n) => (n.pitch > a.pitch ? n : a), notes[0]);
      if (peak.kind === "dep") peak.velocity = 100;
      const dep = notes.find((n) => n.kind === "dep");
      if (dep) depPitch = dep.pitch;
      cellPitches = notes.map((n) => n.pitch);
      if (role === "turn") {
        // the departure goes the other way (<= 2 notes change); the anchor repeats stay
        notes.forEach((n, k) => {
          if (motif[k] === 0) return;
          const ch = chordAt(h.chords, n.time);
          let p = stepFrom(anchor, -motif[k], localScale(h.scale, ch));
          if (Math.abs(motif[k]) >= 2 && !allowedPcs(ch, h.scale).has(mod12(p))) p = stepFrom(anchor, -Math.sign(motif[k]), localScale(h.scale, ch));
          // out of the register: the nearest allowed tone inside it (clamping would land off the scale)
          n.pitch = p >= lo && p <= hi ? p : nearestAllowed(p, allowedPcs(ch, h.scale), lo, hi, anchor);
          n.duration = allowedPcs(ch, h.scale).has(mod12(n.pitch)) ? Math.max(n.duration, 0.5) : 0.375;
        });
      }
      if (role === "ans" && notes.length > 2) notes.splice(notes.indexOf(peak), 1); // the answer: no peak, just the anchor
      if (role === "end") notes.pop();
      out.push(...notes);
      if (role === "end") out.push(anticipation(bar));
      return;
    }
    // the space bar, by 2-bar unit: A = a held landing, A' = a new landing tone, A'' = the anticipation
    // of bar 9 (the spec's fixed hook form; the last bar is always A'')
    const at = b0 + landAt;
    const al = allowedAt(at);
    const land = al.has(mod12(anchor)) ? anchor : landing(al, anchor);
    const unit = Math.floor(bar / 2) % 4;
    const kind = bar === o.bars - 1 || unit === 3 ? "A''" : unit === 1 ? "A'" : "A";
    if (kind === "A'") {
      const alt = [depPitch, ...motif.map((s) => stepFrom(anchor, s, localScale(h.scale, chordAt(h.chords, at))))].find((p) => p !== land && al.has(mod12(p)) && p >= lo && p <= hi);
      out.push({ pitch: alt ?? landing(al, land + 2, land), time: at, duration: 1.5, velocity: 95, kind: "land" });
    } else if (kind === "A''") {
      const strict = new Set(chordAt(h.chords, at).pcs);
      out.push({ pitch: strict.has(mod12(land)) ? land : nearestAllowed(land, strict, lo, hi), time: at, duration: 0.5, velocity: 90, kind: "land" }, anticipation(bar));
    } else out.push({ pitch: land, time: at, duration: 1.5, velocity: 95, kind: "land" });
  });
  function anticipation(bar: number): HN {
    // anticipate the next downbeat at 3.75 and sustain across it (Delilah); a tone of the chord it lands in
    const next = chordAt(h.chords, (bar + 1) * 4);
    const here = allowedAt(bar * 4 + 3.75);
    const tones = range(hi - lo + 1).map((k) => lo + k).filter((p) => next.pcs.includes(mod12(p)));
    tones.sort((a, b) => Math.abs(a - anchor) - Math.abs(b - anchor) || (here.has(mod12(b)) ? 1 : 0) - (here.has(mod12(a)) ? 1 : 0));
    return { pitch: tones[0] ?? anchor, time: bar * 4 + 3.75, duration: 1.25, velocity: 95, kind: "land" };
  }
  let notes: Note[] = out.map(({ kind: _k, ...n }) => n);
  if (o.interplay === "hocket") {
    // never an onset shared with the bass: slide to a free neighbouring 8th, else drop it
    const taken = new Set(notes.map((n) => q16(n.time)));
    notes = notes.flatMap((n) => {
      if (!bassOn.has(q16(n.time))) return [n];
      const b0 = Math.floor(n.time / 4 + EPS) * 4;
      for (const dt of n.time - b0 > 3.6 ? [-0.25, -0.75] : [0.5, -0.5, 1, -1]) {
        const t = n.time + dt; // moves stay on the 8th grid (the 3.75 anticipation steps back onto it)
        if (t - b0 >= 0.5 - EPS && t - b0 <= 3.5 + EPS && !bassOn.has(q16(t)) && !taken.has(q16(t))) {
          taken.delete(q16(n.time));
          taken.add(q16(t));
          return [{ ...n, time: t }];
        }
      }
      return [];
    });
  }
  return { notes: humaniseBy(notes, mix(o.seed, "humanise"), "hook", 3, 0.004).sort(byTime), motif };
}

// ---- writePart

export interface WriteOpts {
  bars: number;
  seed: number;
  key?: string;
  chords?: string;
  pads?: Pads;
  kick?: UkgKick;
  mode?: BassMode;
  register?: [number, number];
  interplay?: Interplay;
  bassNotes?: Note[];
  section?: Section;
  plan?: Role[];
  planSeed?: number;
  ending?: Ending;
}
export interface WriteResult {
  notes: Note[];
  plan: Role[];
  key: string | null;
  chords: string | null;
  harmony: "given" | "assumed" | "none";
  report: PartReport;
}

export function writePart(style: string, part: Part, opts: WriteOpts): WriteResult {
  const pr = PROFILES[style];
  if (!pr) throw new Error(`unknown style "${style}" - one of ${PHRASE_STYLES.join(", ")}`);
  if (!PARTS.includes(part)) throw new Error(`part must be one of ${PARTS.join(", ")}`);
  const { bars, seed } = opts;
  if (!Number.isInteger(bars) || bars < 1) throw new Error(`bars must be a whole number >= 1, got ${bars}`);
  if (!Number.isFinite(seed)) throw new Error(`seed must be a number, got ${seed}`);
  const roles = opts.plan
    ? opts.plan.length === bars ? [...opts.plan] : planFrom(opts.plan, bars, opts.section)
    : plan(opts.planSeed ?? seed, bars, opts.section);
  const pads = opts.pads ?? { ...DRUM };
  const kick = opts.kick ?? pr.kick;
  const tonal = TONAL_PARTS.includes(part);
  if (tonal && !opts.key) throw new Error(`${part} needs a key - pass key: "E minor" (or a root like "F1" = F minor, octave 1). There is no default key.`);
  if (opts.ending !== undefined && !ENDINGS[part]?.includes(opts.ending))
    throw new Error(ENDINGS[part] ? `${part} ending must be one of ${ENDINGS[part]!.join(", ")}, got "${opts.ending}"` : `${part} has one ending - nothing to force`);
  if (part === "hook" && !opts.chords) throw new Error(`hook needs chords - pass chords: "Em9:2 Cmaj9:2 Am11:2 Bm7:2". A melody over guessed chords is the failure this guards against.`);

  const drumsFor = (lanes: "drums" | "hats") => {
    if (pr.drums === "phrase") return writeDrums(pr, { bars, seed, pads, kick, section: opts.section, ending: opts.ending }, roles, lanes);
    // trap/boombap drums are still the legacy generators. They run on lib/midi.ts's global RNG,
    // seeded here from opts.seed (the same lines as LEGACY_STYLES in lib/styles.ts).
    seedGlobal(seed);
    const hats = () => (style === "trap" ? trapHats({ bars, pads }) : straightHats({ bars, pads, base: 8, swingAmt: 0.6 }));
    const notes = lanes === "hats" ? hats() : [...kickSnare({ bars, style: style as "trap" | "boombap", pads }), ...hats()];
    return { notes: notes.sort(byTime), kicks: legacyKicks(style, bars), design: undefined };
  };

  if (!tonal) {
    const d = drumsFor(part as "drums" | "hats");
    const report = checkPart(part, d.notes, { bars, plan: roles, kicks: d.kicks, pads });
    if (d.design) report.design = { turn: d.design.turn.label, ans: d.design.ans.label, end: d.design.end.label };
    if (pr.drums === "legacy") report.engine = "legacy";
    return { notes: d.notes, plan: roles, key: null, chords: null, harmony: "none", report };
  }

  const { key, octave } = parseKeyArg(opts.key!);
  const chords = opts.chords ? parseChords(opts.chords) : progressionChords(key, pr.progression, { size: pr.size, chordsPerBar: pr.chordsPerBar });
  const scale = scalePcs(key);
  const tonicPitch = (octave ?? 1) * 12 + 24 + key.tonic;
  const h: Harm = { key, chords, scale, rootLo: Math.max(28, part === "bass" && opts.register ? opts.register[0] : tonicPitch - 8) };
  const mode = opts.mode ?? pr.bassMode;
  const estKicks16 = (pr.drums === "phrase" ? UKG_KICKS[kick] : pr.estKicks).map((k) => q16(k));
  const kicksFor = () => (pr.drums === "phrase" ? writeDrums(pr, { bars, seed, pads, kick, section: opts.section }, roles, "drums").kicks : legacyKicks(style, bars));
  const base = { bars, plan: roles, chords, key, pads };
  let notes: Note[];
  let report: PartReport;
  if (part === "bass") {
    const kicks = kicksFor();
    notes = writeBass(h, { bars, seed, mode, section: opts.section, kicks, ending: opts.ending }, roles, estKicks16).notes;
    report = checkPart(part, notes, { ...base, kicks, mode });
  } else if (part === "keys" || part === "keysCalm") {
    const top: [number, number] = opts.register ?? [64, 76];
    notes = writeKeys(h, pr, { bars, seed, top, calm: part === "keysCalm" }, roles).notes;
    report = checkPart(part, notes, { ...base, keysTop: top });
  } else {
    const reg: [number, number] = opts.register ?? [67, 79];
    const interplay = opts.interplay ?? "overlap";
    const bassNotes = opts.bassNotes ?? writeBass(h, { bars, seed, mode, section: opts.section, kicks: kicksFor() }, roles, estKicks16).notes;
    notes = writeHook(h, { bars, seed, reg, interplay, section: opts.section }, roles, bassNotes).notes;
    report = checkPart(part, notes, { ...base, bassNotes, interplay, hookRegister: reg });
  }
  return { notes, plan: roles, key: key.name, chords: formatChords(chords), harmony: opts.chords ? "given" : "assumed", report };
}

/** The old STYLES call shapes - (bars, pads) / (bars, root) - on top of writePart. No seed argument, so
 *  each call draws one from lib/midi.ts's global RNG: `loop.ts --seed` still changes the output. All
 *  parts use plan template 0, so a loop's drums, bass and keys vary on the same bars even though their
 *  seeds differ. The bass reads the kick skeleton, which is the same for every seed. */
export function phraseStyle(style: string) {
  const derived = () => Math.floor(rand() * 2147483647);
  const tpl = [...PLAN_TEMPLATES[0]];
  return {
    drums: (bars: number, pads: Pads) => writePart(style, "drums", { bars, pads, seed: derived(), plan: tpl }).notes,
    hats: (bars: number, pads: Pads) => writePart(style, "hats", { bars, pads, seed: derived(), plan: tpl }).notes,
    bass: (bars: number, root: string) => writePart(style, "bass", { bars, key: root, seed: derived(), plan: tpl }).notes,
    keys: (bars: number, root: string) => writePart(style, "keys", { bars, key: root, seed: derived(), plan: tpl }).notes,
    keysCalm: (bars: number, root: string) => writePart(style, "keysCalm", { bars, key: root, seed: derived(), plan: tpl }).notes,
  };
}

// ---- checkPart: the spec's offline checks, as data

export interface Check { name: string; pass: boolean; value: string | number; want: string }
export interface PartReport {
  part: Part;
  bars: number;
  plan: string;
  engine?: "legacy";
  design?: Record<string, string>;
  form: string;
  distinctBars: number;
  pitchClasses?: string[];
  onKick?: number;
  lowest?: { midi: number; name: string; hz: number };
  velocity: { min: number; max: number; range: number };
  checks: Check[];
  pass: boolean;
}
export interface CheckCtx {
  bars: number;
  plan?: Role[];
  chords?: Chord[];
  key?: Key;
  kicks?: number[]; // kick onsets in beats
  bassNotes?: Note[];
  interplay?: Interplay;
  mode?: BassMode;
  pads?: Pads;
  hookRegister?: [number, number];
  keysTop?: [number, number];
}

// A note up to 0.03 beats early (humanise) still belongs to the next bar; a 32nd at 3.875 stays in its own.
const barOf = (n: Note) => Math.floor((n.time + 0.03) / 4);
const in16 = (n: Note) => q16(n.time) - barOf(n) * 16;
const dur16 = (n: Note) => Math.max(1, Math.round(n.duration * 4));
function splitBars(notes: Note[], bars: number): Note[][] {
  const out: Note[][] = range(bars).map(() => []);
  for (const n of notes) {
    const b = barOf(n);
    if (b >= 0 && b < bars) out[b].push(n);
  }
  return out.map((b) => b.sort(byTime));
}
/** Per-bar signature. Drums: what hits where. Pitched lines: rhythm + intervals from the bar's first
 *  note, so the same cell over a new chord is the same bar. Keys: rhythm only (a voice-led chord
 *  changes shape, the figure does not). */
function signature(part: Part, bar: Note[], withDur = true): string[] {
  if (!bar.length) return [];
  if (part === "drums" || part === "hats") return bar.map((n) => `${n.pitch}@${in16(n)}`).sort();
  if (part === "keys" || part === "keysCalm") return [...new Set(bar.map((n) => `${in16(n)}${withDur ? ":" + dur16(n) : ""}`))].sort();
  const p0 = bar[0].pitch;
  return bar.map((n) => `${in16(n)}:${n.pitch - p0}${withDur ? ":" + dur16(n) : ""}`).sort();
}
/** The material of a bar, for the form letters and the distinct-bar count. Pitched lines use contour
 *  (same, up, down, octave) instead of exact intervals: the same cell re-fitted to another chord - a b7
 *  that becomes a 5th over a maj7 chord, an approach whose interval follows the root motion - is not
 *  new material. The bar 1/5 match and the "differs" checks still use exact intervals. */
function formSig(part: Part, bar: Note[]): string[] {
  if (part !== "bass" && part !== "hook") return signature(part, bar);
  if (!bar.length) return [];
  const p0 = bar[0].pitch;
  const c = (d: number) => (d === 0 ? "=" : Math.abs(d) % 12 === 0 ? "o" : d > 0 ? "+" : "-");
  return bar.map((n) => `${in16(n)}:${dur16(n)}:${c(n.pitch - p0)}`).sort();
}
function multisetDiff(a: string[], b: string[]): number {
  const count = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
  const A = count(a);
  const B = count(b);
  let onlyA = 0;
  let onlyB = 0;
  for (const [k, v] of A) onlyA += Math.max(0, v - (B.get(k) ?? 0));
  for (const [k, v] of B) onlyB += Math.max(0, v - (A.get(k) ?? 0));
  return Math.max(onlyA, onlyB); // a swapped hit counts once
}
const pct = (x: number) => Math.round(x * 1000) / 1000;

export function checkPart(part: Part, notes: Note[], ctx: CheckCtx): PartReport {
  const { bars } = ctx;
  const B = splitBars(notes, bars);
  const checks: Check[] = [];
  const add = (name: string, pass: boolean, value: string | number, want: string) => checks.push({ name, pass, value, want });
  const sigs = B.map((b) => signature(part, b).join(" "));
  const fsigs = B.map((b) => formSig(part, b).join(" "));
  const letters: string[] = [];
  const form = fsigs.map((s) => {
    let i = letters.indexOf(s);
    if (i < 0) i = letters.push(s) - 1;
    return String.fromCharCode(65 + Math.min(i, 25));
  }).join("");
  const distinct8 = new Set(fsigs.slice(0, 8)).size;
  const vels = notes.map((n) => n.velocity);
  const velocity = { min: Math.min(...vels), max: Math.max(...vels), range: Math.max(...vels) - Math.min(...vels) };
  const report: PartReport = { part, bars, plan: (ctx.plan ?? []).join(" "), form, distinctBars: new Set(fsigs).size, velocity, checks, pass: false };

  if (bars >= 8) {
    const a = new Set(signature(part, B[0], false));
    const b = new Set(signature(part, B[4], false));
    const match = Math.max(a.size, b.size) ? [...a].filter((x) => b.has(x)).length / Math.max(a.size, b.size) : 1;
    add("form: bars 1 and 5 share the motif", match >= 0.8, pct(match), ">= 0.8 onset+interval match");
    add("form: bar 4 differs from bar 1", sigs[3] !== sigs[0], sigs[3] !== sigs[0] ? "yes" : "same", "different (exact)");
    add("form: bar 8 differs from bar 4", sigs[7] !== sigs[3], sigs[7] !== sigs[3] ? "yes" : "same", "different (exact)");
    add("form: distinct bars in 8", distinct8 >= 3 && distinct8 <= 6, distinct8, "3-6");
  }

  if (part === "drums" || part === "hats") {
    const D = ctx.pads ?? DRUM;
    const endBars = new Set((ctx.plan ?? []).map((r, i) => (r === "end" ? i : -1)).filter((i) => i >= 0));
    if (part === "drums") {
      const anchor = notes.filter((n) => n.pitch === D.kick || n.pitch === D.snare || n.pitch === D.clap).filter((n) => !(endBars.has(barOf(n)) && in16(n) >= 8));
      const off = Math.max(0, ...anchor.map((n) => Math.abs(n.time * 4 - Math.round(n.time * 4)) / 4));
      add("drums: kick and snare unswung", off < 1e-6, pct(off), "0 beats off the 16th grid (fill zones excepted)");
    }
    if (bars >= 4) {
      const d4 = multisetDiff(signature(part, B[0]), signature(part, B[3]));
      add("drums: bar 4 within 3 hits of bar 1", d4 <= 3 && d4 > 0, d4, "1-3 hits changed");
    }
    const last = bars - 1;
    if (endBars.has(last) && last > 0) {
      const a = signature(part, B[0]);
      const b = signature(part, B[last]);
      const posOf = (s: string) => Number(s.split("@")[1]);
      const ca = new Map<string, number>();
      for (const x of a) ca.set(x, (ca.get(x) ?? 0) + 1);
      const diffs: string[] = [];
      for (const x of b) {
        const c = ca.get(x) ?? 0;
        if (c > 0) ca.set(x, c - 1);
        else diffs.push(x);
      }
      for (const [x, c] of ca) for (let i = 0; i < c; i++) diffs.push(x);
      const strays = diffs.filter((x) => posOf(x) < 8).length;
      add("drums: fill/gap in the last 1-2 beats of the last bar", diffs.length > 0 && strays === 0, `${diffs.length} changed, ${strays} outside`, "changes only from beat 3 of the last bar");
    }
  }

  if (part === "bass") {
    const rhythms = new Set(B.map((b) => b.map((n) => `${in16(n)}:${dur16(n)}`).join(" ")));
    add("bass: distinct bar rhythms", rhythms.size >= 2, rhythms.size, ">= 2");
    const cells: string[] = [];
    let cellsOk = true;
    for (let u = 0; u * 2 < bars; u++) {
      const pcs = [...new Set([...(B[2 * u] ?? []), ...(B[2 * u + 1] ?? [])].map((n) => n.pitch % 12))];
      cells.push(pcs.map((p) => pcName(p, ctx.key)).join(" "));
      if (pcs.length < 2 || pcs.length > 4) cellsOk = false;
    }
    report.pitchClasses = cells;
    add("bass: pitch classes per 2-bar cell", cellsOk, cells.map((c) => c.split(" ").length).join(","), "2-4 each");
    if (ctx.chords) {
      const bad = B.map((b, i) => (b.length && mod12(b[0].pitch) !== (chordAt(ctx.chords!, q16(b[0].time) / 4).bass ?? chordAt(ctx.chords!, q16(b[0].time) / 4).root) ? i + 1 : 0)).filter(Boolean);
      add("bass: first onset of each bar is the chord root", bad.length === 0, bad.length ? `bars ${bad.join(",")}` : "all", "every bar");
    }
    if (ctx.kicks) {
      const ks = new Set(ctx.kicks.map(q16));
      const on = notes.filter((n) => ks.has(q16(n.time))).length / Math.max(1, notes.length);
      report.onKick = pct(on);
      if ((ctx.mode ?? "pocket") === "pocket") add("bass: onsets on kicks (pocket)", on >= 0.25 - EPS && on <= 0.5 + EPS, pct(on), "0.25-0.5");
    }
    const lowest = Math.min(...notes.map((n) => n.pitch));
    add("bass: lowest note", lowest >= 28, lowest, ">= 28 (E0, 41.2 Hz)");
    add("bass: velocity range", velocity.range >= 20, velocity.range, ">= 20");
    const lsBad = B.map((b, i) => (b.length && b.some((n) => n.duration >= 0.75 - EPS) && b.some((n) => n.duration <= 0.3 + EPS) ? 0 : i + 1)).filter(Boolean);
    add("bass: a long (>= 0.75) and a short (<= 0.3) note every bar", lsBad.length === 0, lsBad.length ? `bars ${lsBad.join(",")}` : "all", "every bar");
    const flick = Math.max(...B.map((b) => (b.length ? Math.max(...b.map((n) => n.pitch - b[0].pitch)) : 0)));
    add("bass: octave flicks", flick <= 12, flick, "<= +12 over the bar's root");
  }

  if (part === "keys" || part === "keysCalm") {
    const empty = B.map((b, i) => (b.length ? 0 : i + 1)).filter(Boolean);
    add("keys: every bar has an onset", empty.length === 0, empty.length ? `silent bars ${empty.join(",")}` : "all", "every bar");
    const groups = new Map<number, number[]>();
    for (const n of notes) groups.set(q16(n.time), [...(groups.get(q16(n.time)) ?? []), n.pitch]);
    const voicings = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([, ps]) => ps.sort((a, b) => a - b));
    let maxMove = 0;
    for (let i = 1; i < voicings.length; i++) if (voicings[i].join() !== voicings[i - 1].join()) maxMove = Math.max(maxMove, ...voiceMoves(voicings[i - 1], voicings[i]));
    add("keys: movement per voice", maxMove <= 4, maxMove, "<= 4 semitones");
    const tops = voicings.map((v) => v[v.length - 1]);
    const [tlo, thi] = ctx.keysTop ?? [64, 76];
    add("keys: top voice range", Math.min(...tops) >= tlo && Math.max(...tops) <= thi, `${Math.min(...tops)}-${Math.max(...tops)}`, `${tlo}-${thi}`);
    const [hlo, hhi] = ctx.hookRegister ?? [67, 79];
    const meanTop = tops.reduce((a, b) => a + b, 0) / Math.max(1, tops.length);
    add("keys: top voice below the hook register", Math.max(...tops) < hhi && meanTop < (hlo + hhi) / 2, `max ${Math.max(...tops)}, mean ${meanTop.toFixed(1)}`, `max < ${hhi}, mean < ${(hlo + hhi) / 2}`);
  }

  if (part === "hook") {
    const ns = [...notes].sort(byTime);
    const reps = ns.slice(1).filter((n, i) => n.pitch === ns[i].pitch).length / Math.max(1, ns.length - 1);
    add("hook: pitch repeat ratio", reps >= 0.3, pct(reps), ">= 0.3");
    const A = [...(B[0] ?? []), ...(B[1] ?? [])];
    if (A.length) {
      const pcs = new Set(A.map((n) => n.pitch % 12)).size;
      const span = Math.max(...A.map((n) => n.pitch)) - Math.min(...A.map((n) => n.pitch));
      add("hook: A has <= 3 pitch classes and <= 5 semitones", pcs <= 3 && span <= 5, `${pcs} pcs, ${span} st`, "<= 3 pcs, <= 5 st");
    }
    const on8 = ns.filter((n) => q16(n.time) % 2 === 0).length / Math.max(1, ns.length);
    add("hook: onsets on 8ths", on8 >= 0.9 - EPS, pct(on8), ">= 0.9");
    const down = ns.filter((n) => in16(n) === 0).length;
    add("hook: never on the downbeat", down === 0, down, "0");
    if (ctx.chords) {
      const scale = ctx.key ? scalePcs(ctx.key) : [];
      const ok = (n: Note, strict: boolean) => {
        const t = q16(n.time) / 4;
        const here = chordAt(ctx.chords!, t);
        const next = chordAt(ctx.chords!, (barOf(n) + 1) * 4);
        const crosses = n.time + n.duration > (barOf(n) + 1) * 4 + EPS;
        const set = (c: Chord) => (strict ? new Set(c.pcs) : allowedPcs(c, scale));
        return set(here).has(mod12(n.pitch)) || (crosses && set(next).has(mod12(n.pitch)));
      };
      const bad = ns.filter((n) => n.duration >= 0.5 - EPS && !ok(n, false));
      add("hook: held notes are chord tones or 7ths/9ths", bad.length === 0, bad.length ? bad.map((n) => `${noteName(n.pitch, ctx.key)}@${q16(n.time) / 4}`).join(" ") : "all", "every note >= 0.5 beat");
      const lastBar = B[bars - 1] ?? [];
      const land = lastBar[lastBar.length - 1];
      if (land) add("hook: last-bar landing is a chord tone", ok(land, true), `${noteName(land.pitch, ctx.key)}@${q16(land.time) / 4}`, "a tone of its chord (or the chord it sustains into)");
    }
    if (ctx.interplay === "hocket" && ctx.bassNotes) {
      const bassOn = new Set(ctx.bassNotes.map((n) => q16(n.time)));
      const shared = ns.filter((n) => bassOn.has(q16(n.time))).length;
      add("hook: hocket shares no onset with the bass", shared === 0, shared, "0");
    }
  }

  if (notes.length) {
    const lo = Math.min(...notes.map((n) => n.pitch));
    if (part !== "drums" && part !== "hats") report.lowest = { midi: lo, name: noteName(lo, ctx.key), hz: hz(lo) };
  }
  report.pass = checks.every((c) => c.pass);
  return report;
}
