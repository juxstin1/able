// Keys, chord symbols and chord timelines - pure, offline, no Live. The tonal writers in
// lib/phrase.ts take their harmony from here, and `able harmony` (round 2) names what it reads with it.
//
//   parseKey("F minor" | "Fm" | "F#maj" | "Bb minor" | "E dorian" | "A")  -> { tonic, mode, name }
//   parseKeyArg("F1")            -> { key: F minor, octave: 1 }   (the old --root form; also takes any parseKey form)
//   parseChords("Em9:2 Cmaj9:2 Am11:2 Bm7:2")  -> Chord[]   (":bars", default 1, may be fractional)
//   chordAt(chords, beat)        -> the chord sounding at that beat; the timeline loops
//   chordTimeline(chords, beats) -> [{ chord, start, end }] tiling 0..beats
//   nameChord(pcWeights[12], bass?) -> { symbol, root, quality, fit 0..1 }
//   estimateKey(pcWeights[12])   -> top 3 { key, tonic, mode, score }  (Krumhansl-Kessler correlation)
//   keyVerdict(top)              -> { best, alternatives, confident, margin, ambiguity }
//   diatonicChord / progressionChords -> a style's scale-degree progression spelled in any key and mode
//
// pcWeights come from MIDI note durations, not audio chroma - the memory note
// chroma-clash-does-not-discriminate is about audio and does not apply here. estimateKey still only
// ranks: keyVerdict marks a winner under 0.05 ahead of the runner-up as not confident, and names a
// relative-key pair outright instead of hiding it.
import { SCALES, type ScaleName } from "./scales.js";

export type Mode = ScaleName;
export interface Key {
  tonic: number; // pitch class 0..11
  mode: Mode;
  name: string; // "E minor"
}

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const PC_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const PC_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const mod12 = (n: number) => ((n % 12) + 12) % 12;

const MODE_WORDS: Record<string, Mode> = {
  "": "major", maj: "major", major: "major", ionian: "major",
  m: "minor", min: "minor", minor: "minor", aeolian: "minor",
  dor: "dorian", dorian: "dorian",
  mix: "mixolydian", mixo: "mixolydian", mixolydian: "mixolydian",
  phr: "phrygian", phryg: "phrygian", phrygian: "phrygian",
};
const KEY_FORMS = `"F minor", "Fm", "F#maj", "Bb minor", "E dorian", "A" (= A major); modes: ${Object.keys(SCALES).join(", ")}`;

/** "F minor" | "Fm" | "F#maj" | "Bb minor" | "E dorian" | "A" -> { tonic, mode, name }. Throws on anything else, listing the forms. */
export function parseKey(s: string): Key {
  const m = /^\s*([A-Ga-g])([#b♯♭]?)\s*([A-Za-z]*)\s*$/.exec(s ?? "");
  if (!m) throw new Error(`bad key "${s}" - use ${KEY_FORMS}`);
  const word = m[3] === "M" ? "maj" : m[3].toLowerCase();
  const mode = MODE_WORDS[word];
  if (!mode) throw new Error(`bad key "${s}" (unknown mode "${m[3]}") - use ${KEY_FORMS}`);
  const letter = m[1].toUpperCase();
  const acc = m[2] === "#" || m[2] === "♯" ? "#" : m[2] === "b" || m[2] === "♭" ? "b" : "";
  const tonic = mod12(LETTER[letter] + (acc === "#" ? 1 : acc === "b" ? -1 : 0));
  return { tonic, mode, name: `${letter}${acc} ${mode}` };
}

/** A key argument as the CLI takes it: any parseKey form, or the old `--root F1` form, which means
 *  "F minor, octave 1" (every old style was minor). `octave` is only set for the root form. */
export function parseKeyArg(s: string): { key: Key; octave?: number } {
  const r = /^\s*([A-Ga-g][#b]?)(-?\d)\s*$/.exec(s ?? "");
  if (r) return { key: parseKey(`${r[1]} minor`), octave: Number(r[2]) };
  return { key: parseKey(s) };
}

/** Scale pitch classes of the key, tonic first. */
export function scalePcs(key: Key): number[] {
  return SCALES[key.mode].map((x) => mod12(key.tonic + x));
}

// Offset from a mode's tonic to its parent major tonic, for choosing sharps or flats.
const TO_MAJOR: Record<Mode, number> = { major: 0, minor: 3, dorian: -2, mixolydian: 5, phrygian: -4 };
const FLAT_MAJORS = new Set([5, 10, 3, 8, 1, 6]); // F Bb Eb Ab Db Gb

/** Spell with flats? Follows the key name's own accidental, else the parent major's side of the circle. */
export function usesFlats(key: Key): boolean {
  if (/^[A-G]b/.test(key.name)) return true;
  if (/^[A-G]#/.test(key.name)) return false;
  return FLAT_MAJORS.has(mod12(key.tonic + TO_MAJOR[key.mode]));
}
export const pcName = (pc: number, key?: Key) => (key && usesFlats(key) ? PC_FLAT : PC_SHARP)[mod12(pc)];
/** 40 -> "E1" (Live convention, C3 = 60). */
export const noteName = (midi: number, key?: Key) => `${pcName(midi, key)}${Math.floor(midi / 12) - 2}`;
export const hz = (midi: number) => Math.round(440 * 2 ** ((midi - 69) / 12) * 10) / 10;

// ---- Chords

/** Supported chord qualities as semitones above the root. Keys are the canonical suffixes. */
export const QUALITIES: Record<string, number[]> = {
  "": [0, 4, 7], m: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7],
  "7": [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], m7b5: [0, 3, 6, 10], dim7: [0, 3, 6, 9], "7sus4": [0, 5, 7, 10],
  "6": [0, 4, 7, 9], m6: [0, 3, 7, 9], add9: [0, 4, 7, 2], madd9: [0, 3, 7, 2],
  "9": [0, 4, 7, 10, 2], maj9: [0, 4, 7, 11, 2], m9: [0, 3, 7, 10, 2],
  "11": [0, 4, 7, 10, 2, 5], m11: [0, 3, 7, 10, 2, 5],
};
// Tie-break order for nameChord when two readings explain the notes equally well (Am7 = C6, Gsus4 = Csus2):
// the commoner reading in this music first. A bass note overrides it.
const QUALITY_ORDER = ["m7", "", "m", "7", "maj7", "m9", "maj9", "9", "m11", "11", "sus4", "sus2", "m7b5", "dim", "aug", "dim7", "7sus4", "6", "m6", "add9", "madd9"];
const ALIASES: Record<string, string> = {
  maj: "", M: "", min: "m", "-": "m", mi: "m", M7: "maj7", Maj7: "maj7", "Δ": "maj7", "Δ7": "maj7", ma7: "maj7",
  min7: "m7", "-7": "m7", mi7: "m7", min9: "m9", "-9": "m9", M9: "maj9", Maj9: "maj9", min11: "m11", "-11": "m11",
  "ø": "m7b5", "ø7": "m7b5", min7b5: "m7b5", "-7b5": "m7b5", "°": "dim", o: "dim", "°7": "dim7", o7: "dim7", "+": "aug",
  sus: "sus4", "2": "sus2", madd2: "madd9", add2: "add9", min6: "m6", "-6": "m6", "7sus": "7sus4",
};

export interface Chord {
  symbol: string; // canonical: "Em9", "C/E"
  root: number; // pitch class
  quality: string; // a QUALITIES key
  pcs: number[]; // root first, then the rest in interval order; a slash bass not in the chord is appended
  bars: number; // duration in bars (4/4); may be fractional
  bass?: number; // slash bass pitch class
}

const CHORD_FORMS = `e.g. "Em9:2 Cmaj9:2 Am11 C/E:0.5"; qualities: ${Object.keys(QUALITIES).map((q) => q || "(major)").join(" ")}, slash bass`;

/** One chord symbol, without the ":bars" suffix. */
export function parseChord(sym: string, bars = 1): Chord {
  const s = sym.trim();
  const m = /^([A-Ga-g])([#b]?)([^/]*)(?:\/([A-Ga-g])([#b]?))?$/.exec(s);
  if (!m) throw new Error(`bad chord "${sym}" - ${CHORD_FORMS}`);
  const raw = m[3];
  const quality = raw in QUALITIES ? raw : ALIASES[raw];
  if (quality === undefined) throw new Error(`bad chord "${sym}" (unknown quality "${raw}") - ${CHORD_FORMS}`);
  const rootName = m[1].toUpperCase() + m[2];
  const root = mod12(LETTER[m[1].toUpperCase()] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0));
  const pcs = [...new Set(QUALITIES[quality].map((i) => mod12(root + i)))];
  let bass: number | undefined;
  let bassName = "";
  if (m[4]) {
    bassName = m[4].toUpperCase() + m[5];
    bass = mod12(LETTER[m[4].toUpperCase()] + (m[5] === "#" ? 1 : m[5] === "b" ? -1 : 0));
    if (!pcs.includes(bass)) pcs.push(bass);
  }
  if (!(bars > 0) || !Number.isFinite(bars)) throw new Error(`bad chord length "${sym}:${bars}" - bars must be > 0`);
  return { symbol: `${rootName}${quality}${bass !== undefined ? "/" + bassName : ""}`, root, quality, pcs, bars, ...(bass !== undefined ? { bass } : {}) };
}

/** "Em9:2 Cmaj9:2 Am11:2 Bm7:2" -> Chord[]. Separators: spaces, commas, "|". Bars default 1, may be fractional (":0.5"). */
export function parseChords(s: string): Chord[] {
  const toks = (s ?? "").split(/[\s,|]+/).filter(Boolean);
  if (!toks.length) throw new Error(`no chords in "${s}" - ${CHORD_FORMS}`);
  return toks.map((t) => {
    const [sym, len, extra] = t.split(":");
    if (extra !== undefined || len === "") throw new Error(`bad chord "${t}" - ${CHORD_FORMS}`);
    return parseChord(sym, len === undefined ? 1 : Number(len));
  });
}

/** Chord[] -> "Em9:2 Cmaj9:2" (parseChords round-trips it). */
export const formatChords = (chords: Chord[]) => chords.map((c) => `${c.symbol}:${+c.bars.toFixed(4)}`).join(" ");

const totalBeats = (chords: Chord[]) => chords.reduce((a, c) => a + c.bars * 4, 0);

/** The chord sounding at `beat`. The timeline loops when the part is longer than it. */
export function chordAt(chords: Chord[], beat: number): Chord {
  const total = totalBeats(chords);
  if (!(total > 0)) throw new Error("chordAt: empty chord timeline");
  let b = ((beat % total) + total) % total;
  for (const c of chords) {
    const len = c.bars * 4;
    if (b < len - 1e-9) return c;
    b -= len;
  }
  return chords[chords.length - 1];
}

/** Chord spans tiling [0, beats), looping the timeline. */
export function chordTimeline(chords: Chord[], beats: number): { chord: Chord; start: number; end: number }[] {
  const total = totalBeats(chords);
  if (!(total > 0)) throw new Error("chordTimeline: empty chord timeline");
  const out: { chord: Chord; start: number; end: number }[] = [];
  for (let t = 0, i = 0; t < beats - 1e-9; i = (i + 1) % chords.length) {
    const len = chords[i].bars * 4;
    out.push({ chord: chords[i], start: t, end: Math.min(beats, t + len) });
    t += len;
  }
  return out;
}

/** The best chord symbol for a set of pitch-class weights (e.g. summed note durations), with a 0..1 fit.
 *  fit = share of the weight the chord explains x (0.6 + 0.4 x share of the chord's tones present).
 *  An exact match scores 1. Equal fits (Am7 = C6, Csus2 = Gsus4, the symmetric aug/dim7) go to the
 *  root matching `bass` when given, else the heavier root, else the commoner quality. A bass that is
 *  in the notes but not the root is written as a slash chord. */
export function nameChord(pcWeights: number[], bass?: number): { symbol: string; root: number; quality: string; fit: number } {
  if (pcWeights.length !== 12) throw new Error("nameChord: pcWeights must have 12 entries");
  const total = pcWeights.reduce((a, b) => a + Math.max(0, b), 0);
  if (!(total > 0)) return { symbol: "N.C.", root: -1, quality: "", fit: 0 };
  const present = pcWeights.map((w) => w > total * 0.02);
  let best: { root: number; quality: string; fit: number; key: number[] } | undefined;
  for (let r = 0; r < 12; r++)
    QUALITY_ORDER.forEach((q, qi) => {
      const T = [...new Set(QUALITIES[q].map((i) => mod12(r + i)))];
      const inW = T.reduce((a, pc) => a + Math.max(0, pcWeights[pc]), 0);
      const recall = T.filter((pc) => present[pc]).length / T.length;
      const fit = (inW / total) * (0.6 + 0.4 * recall);
      // lexicographic: fit (rounded so float noise can't decide), bass is root, root weight, quality order
      const key = [Math.round(fit * 1e6), bass !== undefined && mod12(bass) === r ? 1 : 0, pcWeights[r], -qi];
      if (!best || cmp(key, best.key) > 0) best = { root: r, quality: q, fit, key };
    });
  const b = best!;
  const slash = bass !== undefined && mod12(bass) !== b.root && pcWeights[mod12(bass)] > 0 ? `/${PC_SHARP[mod12(bass)]}` : "";
  return { symbol: `${PC_SHARP[b.root]}${b.quality}${slash}`, root: b.root, quality: b.quality, fit: Math.round(b.fit * 1000) / 1000 };
}
function cmp(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

// ---- Key estimation (Krumhansl-Kessler probe-tone profiles)

const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearson(x: number[], y: number[]) {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

export interface KeyEstimate { key: string; tonic: number; mode: "major" | "minor"; score: number }

/** Top 3 major/minor keys by correlation of the weights with the KK profiles. Ranks only - see keyVerdict. */
export function estimateKey(pcWeights: number[]): KeyEstimate[] {
  if (pcWeights.length !== 12) throw new Error("estimateKey: pcWeights must have 12 entries");
  const all: KeyEstimate[] = [];
  for (let t = 0; t < 12; t++)
    for (const [mode, prof] of [["major", KK_MAJOR], ["minor", KK_MINOR]] as const) {
      const rotated = pcWeights.map((_, pc) => prof[mod12(pc - t)]);
      const k = { tonic: t, mode, name: "" } as Key;
      all.push({ key: `${pcName(t, k)} ${mode}`, tonic: t, mode, score: Math.round(pearson(pcWeights, rotated) * 1000) / 1000 });
    }
  return all.sort((a, b) => b.score - a.score).slice(0, 3);
}

/** What to do with an estimate: confident only with a 0.05 lead over the runner-up. A relative
 *  major/minor pair in the top 2 is named in `ambiguity` - same notes, only the tonic decides. */
export function keyVerdict(top: KeyEstimate[], minMargin = 0.05) {
  const [a, b] = top;
  const margin = b ? Math.round((a.score - b.score) * 1000) / 1000 : 1;
  const relative = b && a.mode !== b.mode && mod12(a.tonic + (a.mode === "minor" ? 3 : -3)) === b.tonic;
  const ambiguity = relative
    ? `${a.key} and ${b.key} are relatives (same notes) - the tonic decides; check which note the bass and the phrases land on`
    : margin < minMargin ? `${a.key} leads ${b.key} by only ${margin}` : null;
  return { best: a.key, alternatives: top.slice(1).map((k) => ({ key: k.key, score: k.score })), confident: margin >= minMargin, margin, ambiguity };
}

// ---- Diatonic chords from a key (so a style's degree progression works in major as well as minor)

const pickQuality = (ivs: number[]) => {
  const set = [...new Set(ivs.map(mod12))].sort((a, b) => a - b).join(",");
  return Object.keys(QUALITIES).find((q) => [...new Set(QUALITIES[q])].sort((a, b) => a - b).join(",") === set);
};

/** The chord built in thirds on scale degree `degree` (0-based) of the key: size 3 = triad, 4 = 7th,
 *  5 = 9th. A 9th that is a minor 2nd above the root (b9) is dropped rather than spelled. */
export function diatonicChord(key: Key, degree: number, size: 3 | 4 | 5 = 4, bars = 1): Chord {
  const sc = SCALES[key.mode];
  const d = ((degree % 7) + 7) % 7;
  const rootPc = mod12(key.tonic + sc[d]);
  let ivs = [0, 2, 4, 6, 8].slice(0, size).map((k) => mod12(sc[(d + k) % 7] - sc[d]));
  if (size === 5 && ivs[4] !== 2) ivs = ivs.slice(0, 4);
  let q = pickQuality(ivs);
  while (q === undefined && ivs.length > 3) {
    ivs = ivs.slice(0, -1);
    q = pickQuality(ivs);
  }
  if (q === undefined) throw new Error(`no chord quality for degree ${degree} of ${key.name}`);
  return parseChord(`${pcName(rootPc, key)}${q}`, bars);
}

/** A degree progression as a chord timeline: one chord per 1/chordsPerBar bars, consecutive repeats merged. */
export function progressionChords(key: Key, degrees: number[], o: { size?: 3 | 4 | 5; chordsPerBar?: number } = {}): Chord[] {
  const { size = 4, chordsPerBar = 1 } = o;
  const out: Chord[] = [];
  for (const deg of degrees) {
    const c = diatonicChord(key, deg, size, 1 / chordsPerBar);
    const last = out[out.length - 1];
    if (last && last.symbol === c.symbol) last.bars += c.bars;
    else out.push(c);
  }
  return out;
}
