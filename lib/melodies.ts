// The melody bank (docs/specs/08): learn/melodies/<id>.yaml, one excerpt of a real track per file
// (hook, bass, chords, vocal or lead), stored key-independent: st = semitones above the key's tonic.
// Offline and pure apart from reading the folder.
//
//   loadMelodies(dir = learn/melodies)  -> Melody[] sorted by id. Validates every field of every file and
//                                          throws "<file>: <field> <problem>" on the first bad one.
//   melodyStats(m)                       -> MelodyStats: pitch classes, repeat ratio, span, 8th-grid share,
//                                          entry beat, contour, cell length, long-note chord tones, onsets/bar
//   aggregate(ms, {role, genre, artist}) -> per-stat median and IQR over the matching melodies
//   likeShape(ref, {key, chords, seed, bars, register}) -> a NEW line in the reference's rhythm and contour,
//                                          re-pitched into the key, long notes on the target chords' tones
//   intervalDifference(a, b)             -> the share of interval steps that differ (the 40% rule's measure)
//   closestReferences(ms, part, style, n, seed) -> the references `audition --vary like` picks by itself
//
// The line not to cross: likeShape never hands back a transposed copy. At least 40% of its interval steps
// differ from the reference's, octave-equivalent (a copy with one note jumped an octave is still a copy),
// over the whole line and inside every repeat of the reference. A draw that falls short is mutated and
// redrawn; after `tries` draws it throws rather than return something that close.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { ROOT } from "./paths.js";
import { chordAt, chordTimeline, formatChords, parseChord, parseChords, parseKey, parseKeyArg, scalePcs, type Chord } from "./harmony.js";
import { localScale, makeRng, mix, stepFrom } from "./phrase.js";
import type { Note } from "./midi.js";

export const MELODY_ROLES = ["hook", "bass", "chords", "vocal", "lead"] as const;
export type MelodyRole = (typeof MELODY_ROLES)[number];
export const MELODY_SECTIONS = ["intro", "verse", "pre", "chorus", "drop", "breakdown", "outro", "loop"] as const;
export type MelodySection = (typeof MELODY_SECTIONS)[number];
export const SOURCE_KINDS = ["hooktheory", "midi", "piano-roll", "ear"] as const;
export const CONFIDENCES = ["community-transcription", "licensed-midi", "visual-estimate", "ear"] as const;
export const MELODIES_DIR = path.join(ROOT, "learn", "melodies");
/** st outside this is a typo (an absolute MIDI number, a missing minus), not a melody. */
export const ST_RANGE: readonly [number, number] = [-36, 36];
export const BPM_RANGE: readonly [number, number] = [40, 300];
/** A note at least this long (beats) is "long": it must sit on a chord tone. checkPart's hook "held" line. */
export const LONG = 0.5;
export const LIKE_MIN_DIFFERENCE = 0.4;

export interface MelNote { st: number; start: number; len: number }
export interface MelChord { root_st: number; quality: string; start: number; len: number }
export interface MelSource {
  kind: (typeof SOURCE_KINDS)[number];
  url?: string;
  revision?: string;
  retrieved: string; // YYYY-MM-DD
  sha256?: string;
}
export interface Melody {
  id: string;
  artist: string;
  title: string;
  section: MelodySection;
  role: MelodyRole;
  genre: string[];
  key: string;
  bpm: number;
  bars: number;
  source: MelSource;
  confidence: (typeof CONFIDENCES)[number];
  notes: MelNote[];
  chords?: MelChord[];
  remarks?: string;
  file: string; // where it was read from
}

const EPS = 1e-9;
const mod12 = (n: number) => ((n % 12) + 12) % 12;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const shown = (f: string) => {
  const rel = path.relative(ROOT, f);
  return (rel.startsWith("..") || path.isAbsolute(rel) ? f : rel).split(path.sep).join("/");
};

// ---- Loading and validation

const TOP = ["id", "artist", "title", "section", "role", "genre", "key", "bpm", "bars", "source", "confidence", "notes", "chords", "remarks"];
const SOURCE_FIELDS = ["kind", "url", "revision", "retrieved", "sha256"];

/** The chord's pitch classes relative to the melody's tonic. */
export function chordPcs(c: MelChord): number[] {
  return parseChord(`C${c.quality}`).pcs.map((pc) => mod12(pc + c.root_st));
}

function validate(raw: unknown, file: string): Melody {
  const where = shown(file);
  const fail = (field: string, msg: string): never => {
    throw new Error(`${where}: ${field} ${msg}`);
  };
  if (!isObj(raw)) return fail("(file)", "is not a YAML mapping - see docs/specs/08-melody-bank.md for the format");
  const unknown = Object.keys(raw).filter((k) => !TOP.includes(k));
  if (unknown.length) fail(`unknown field "${unknown[0]}"`, `- the format has ${TOP.join(", ")}`);
  for (const k of TOP) if (!["chords", "remarks"].includes(k) && raw[k] === undefined) fail(k, "is missing");
  const text = (field: string, v: unknown): string => (typeof v === "string" && v.trim() ? v : fail(field, `must be a non-empty string, got ${JSON.stringify(v)}`));
  const oneOf = <T extends string>(field: string, v: unknown, values: readonly T[]): T =>
    (values as readonly unknown[]).includes(v) ? (v as T) : fail(field, `must be one of ${values.join(" | ")}, got ${JSON.stringify(v)}`);
  const number = (field: string, v: unknown, lo: number, hi: number, int = false): number => {
    if (typeof v !== "number" || !Number.isFinite(v) || (int && !Number.isInteger(v)) || v < lo || v > hi)
      return fail(field, `must be ${int ? "a whole number" : "a number"} in ${lo}..${hi}, got ${JSON.stringify(v)}`);
    return v;
  };

  const base = path.basename(file).replace(/\.yaml$/, "");
  const id = text("id", raw.id);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) fail("id", `must be lowercase words joined by dashes, got "${id}"`);
  if (id !== base) fail("id", `"${id}" must equal the file name without .yaml ("${base}")`);
  const artist = text("artist", raw.artist);
  const title = text("title", raw.title);
  const section = oneOf("section", raw.section, MELODY_SECTIONS);
  const role = oneOf("role", raw.role, MELODY_ROLES);
  if (!Array.isArray(raw.genre)) fail("genre", `must be a list of tags like [uk-garage, house], got ${JSON.stringify(raw.genre)}`);
  const genre = (raw.genre as unknown[]).map((g, i) => text(`genre[${i}]`, g));
  const key = text("key", raw.key);
  try {
    parseKey(key);
  } catch (e) {
    fail("key", `is not a key: ${(e as Error).message}`);
  }
  const bpm = number("bpm", raw.bpm, BPM_RANGE[0], BPM_RANGE[1]);
  const bars = number("bars", raw.bars, 1, 64, true);
  const beats = bars * 4;

  if (!isObj(raw.source)) fail("source", "must be a mapping {kind, url, revision, retrieved, sha256}");
  const s = raw.source as Record<string, unknown>;
  const sx = Object.keys(s).filter((k) => !SOURCE_FIELDS.includes(k));
  if (sx.length) fail(`source: unknown field "${sx[0]}"`, `- source has ${SOURCE_FIELDS.join(", ")}`);
  const kind = oneOf("source.kind", s.kind, SOURCE_KINDS);
  const url = s.url === undefined && kind === "ear" ? undefined : text("source.url", s.url);
  const revision = s.revision === undefined ? undefined : typeof s.revision === "number" ? String(s.revision) : text("source.revision", s.revision);
  const retrieved = s.retrieved instanceof Date && !isNaN(s.retrieved.getTime()) ? s.retrieved.toISOString().slice(0, 10) : s.retrieved;
  if (typeof retrieved !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(retrieved)) fail("source.retrieved", `must be a date YYYY-MM-DD, got ${JSON.stringify(s.retrieved)}`);
  if (s.sha256 !== undefined && (typeof s.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(s.sha256))) fail("source.sha256", `must be 64 hex characters, got ${JSON.stringify(s.sha256)}`);
  const confidence = oneOf("confidence", raw.confidence, CONFIDENCES);

  if (!Array.isArray(raw.notes) || !raw.notes.length) fail("notes", "must be a non-empty list of { st, start, len }");
  const notes = (raw.notes as unknown[]).map((n, i): MelNote => {
    const f = `notes[${i}]`;
    if (!isObj(n)) return fail(f, `must be { st, start, len }, got ${JSON.stringify(n)}`);
    const nx = Object.keys(n).filter((k) => !["st", "start", "len"].includes(k));
    if (nx.length) fail(`${f}: unknown field "${nx[0]}"`, "- a note is { st, start, len }");
    return {
      st: number(`${f}.st`, n.st, ST_RANGE[0], ST_RANGE[1], true),
      start: number(`${f}.start`, n.start, 0, beats - 1e-6),
      len: number(`${f}.len`, n.len, 1e-6, 64),
    };
  });

  let chords: MelChord[] | undefined;
  if (raw.chords !== undefined && raw.chords !== null) {
    if (!Array.isArray(raw.chords)) fail("chords", "must be a list of { root_st, quality, start, len }");
    chords = (raw.chords as unknown[]).map((c, i): MelChord => {
      const f = `chords[${i}]`;
      if (!isObj(c)) return fail(f, `must be { root_st, quality, start, len }, got ${JSON.stringify(c)}`);
      const cx = Object.keys(c).filter((k) => !["root_st", "quality", "start", "len"].includes(k));
      if (cx.length) fail(`${f}: unknown field "${cx[0]}"`, "- a chord is { root_st, quality, start, len }");
      const quality = typeof c.quality === "string" ? c.quality : fail(`${f}.quality`, `must be a chord quality like "m7" ("" = major), got ${JSON.stringify(c.quality)}`);
      try {
        if (quality.includes("/")) throw new Error("a slash bass is not a quality");
        parseChord(`C${quality}`);
      } catch (e) {
        fail(`${f}.quality`, `"${quality}" is not a chord quality (${(e as Error).message})`);
      }
      return {
        root_st: number(`${f}.root_st`, c.root_st, -24, 24, true),
        quality,
        start: number(`${f}.start`, c.start, 0, beats - 1e-6),
        len: number(`${f}.len`, c.len, 1e-6, 64),
      };
    });
    if (!chords.length) chords = undefined;
  }
  const remarks = raw.remarks === undefined || raw.remarks === null ? undefined : typeof raw.remarks === "string" ? raw.remarks : fail("remarks", "must be text");

  return {
    id, artist, title, section, role, genre, key, bpm, bars,
    source: { kind, ...(url !== undefined ? { url } : {}), ...(revision !== undefined ? { revision } : {}), retrieved: retrieved as string, ...(s.sha256 !== undefined ? { sha256: String(s.sha256) } : {}) },
    confidence, notes, ...(chords ? { chords } : {}), ...(remarks !== undefined ? { remarks } : {}), file,
  };
}

/** Every learn/melodies/*.yaml (or `dir`), validated, sorted by id. A missing folder is an empty bank. */
export function loadMelodies(dir = MELODIES_DIR): Melody[] {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".yaml")).sort();
  return files
    .map((f) => {
      const file = path.join(dir, f);
      let raw: unknown;
      try {
        raw = YAML.parse(fs.readFileSync(file, "utf8"));
      } catch (e) {
        throw new Error(`${shown(file)}: not valid YAML (${(e as Error).message.split("\n")[0]})`);
      }
      return validate(raw, file);
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** The melody with this id, or an error listing what the bank has. */
export function findMelody(ms: Melody[], id: string, dir = MELODIES_DIR): Melody {
  const m = ms.find((x) => x.id === id.trim());
  if (m) return m;
  if (!ms.length) throw new Error(`no melody "${id}": ${shown(dir)} is empty or missing - nothing to borrow a shape from`);
  const near = ms.filter((x) => x.id.includes(id.trim().toLowerCase())).map((x) => x.id);
  const list = (near.length ? near : ms.map((x) => x.id)).slice(0, 12);
  throw new Error(`no melody "${id}" in ${shown(dir)} (${near.length ? "did you mean" : `${ms.length} in the bank, e.g.`} ${list.join(", ")}) - able melodies lists them`);
}

// ---- Filtering

export interface MelodyFilter { role?: string; genre?: string; artist?: string }
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
/** role: exact. artist and genre: case- and punctuation-blind substring ("fred" finds "Fred again.."). */
export function filterMelodies(ms: Melody[], f: MelodyFilter = {}): Melody[] {
  return ms.filter(
    (m) =>
      (!f.role || m.role === f.role) &&
      (!f.artist || norm(m.artist).includes(norm(f.artist))) &&
      (!f.genre || m.genre.some((g) => norm(g).includes(norm(f.genre!)))),
  );
}

// ---- Stats

/** One note per onset, sorted: the top voice, or the bottom one for a bass. */
export function lineOf(m: Pick<Melody, "notes" | "role">): MelNote[] {
  const at = new Map<number, MelNote>();
  for (const n of m.notes) {
    const k = Math.round(n.start * 960);
    const cur = at.get(k);
    if (!cur || (m.role === "bass" ? n.st < cur.st : n.st > cur.st)) at.set(k, n);
  }
  return [...at.values()].sort((a, b) => a.start - b.start);
}

const contourChar = (d: number) => (d === 0 ? "=" : Math.abs(d) <= 2 ? (d > 0 ? "u" : "d") : d > 0 ? "U" : "D");
/** One character per step: "=" repeat, "u"/"d" a step (1-2 semitones), "U"/"D" a leap (3+). */
export const contourOf = (seq: readonly number[]) => seq.slice(1).map((x, i) => contourChar(x - seq[i])).join("");

export interface MelodyStats {
  notes: number;
  pitchClasses: number; // distinct pitch classes
  repeatRatio: number; // share of consecutive line notes that repeat the pitch (checkPart's hook repeat ratio)
  span: number; // semitones, highest - lowest
  on8: number; // share of onsets on the 8th grid
  entry: number; // beat in the bar (0-based) of the first onset
  contour: string; // contourOf the line
  cellBars: number; // shortest period (bars) the onset pattern repeats at with >= 80% match; the excerpt length if none
  chordToneRatio: number | null; // long notes (>= 0.5 beat) on a tone of the chord under them; null with no chords or no long notes
  onsetsPerBar: number;
}

/** The chord sounding at beat t, or the last one that started before it (a gap holds the chord). */
function melChordAt(cs: MelChord[], t: number): MelChord | undefined {
  const sounding = cs.find((c) => t >= c.start - EPS && t < c.start + c.len - EPS);
  if (sounding) return sounding;
  return [...cs].filter((c) => c.start <= t + EPS).sort((a, b) => b.start - a.start)[0];
}

/** The shortest period of the onset pattern, in bars, among 1/2, 1, 2, 4... below the excerpt length. */
function cellBars(onsets16: number[], bars: number): number {
  const S = new Set(onsets16);
  const total = bars * 16;
  for (const P of [0.5, 1, 2, 4, 8, 16, 32].filter((x) => x < bars)) {
    const p = P * 16;
    const head = onsets16.filter((t) => t < total - p);
    const tail = onsets16.filter((t) => t >= p);
    if (!head.length && !tail.length) continue;
    const hits = head.filter((t) => S.has(t + p)).length;
    if (hits / Math.max(head.length, tail.length) >= 0.8 - EPS) return P;
  }
  return bars;
}

export function melodyStats(m: Melody): MelodyStats {
  const line = lineOf(m);
  const seq = line.map((n) => n.st);
  const sts = m.notes.map((n) => n.st);
  const reps = seq.slice(1).filter((x, i) => x === seq[i]).length;
  const onsets16 = [...new Set(m.notes.map((n) => Math.round(n.start * 4)))].sort((a, b) => a - b);
  const on8 = line.filter((n) => Math.abs(n.start * 2 - Math.round(n.start * 2)) < 1e-6).length / line.length;
  let chordToneRatio: number | null = null;
  if (m.chords?.length) {
    const long = m.notes.filter((n) => n.len >= LONG - EPS);
    if (long.length) {
      const on = long.filter((n) => {
        const c = melChordAt(m.chords!, n.start);
        return !!c && chordPcs(c).includes(mod12(n.st));
      }).length;
      chordToneRatio = r3(on / long.length);
    }
  }
  return {
    notes: m.notes.length,
    pitchClasses: new Set(sts.map(mod12)).size,
    repeatRatio: r3(reps / Math.max(1, seq.length - 1)),
    span: Math.max(...sts) - Math.min(...sts),
    on8: r3(on8),
    entry: r4(line[0].start % 4),
    contour: contourOf(seq),
    cellBars: cellBars(onsets16, m.bars),
    chordToneRatio,
    onsetsPerBar: r3(line.length / m.bars),
  };
}

export const NUMERIC_STATS = ["notes", "pitchClasses", "repeatRatio", "span", "on8", "entry", "cellBars", "chordToneRatio", "onsetsPerBar"] as const;
export type NumericStat = (typeof NUMERIC_STATS)[number];
export interface Spread { n: number; median: number; q1: number; q3: number; iqr: number }

/** Linear-interpolated quantile of sorted values (the R-7 / numpy default). */
function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
export function spread(values: number[]): Spread | null {
  const s = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const q1 = quantile(s, 0.25);
  const q3 = quantile(s, 0.75);
  return { n: s.length, median: r3(quantile(s, 0.5)), q1: r3(q1), q3: r3(q3), iqr: r3(q3 - q1) };
}

/** Median and IQR of every numeric stat over the melodies matching `f`. chordToneRatio counts only the
 *  melodies that have one. A stat with no values is null. */
export function aggregate(ms: Melody[], f: MelodyFilter = {}): { n: number; filter: MelodyFilter; stats: Record<NumericStat, Spread | null> } {
  const pick = filterMelodies(ms, f);
  const st = pick.map(melodyStats);
  const stats = Object.fromEntries(NUMERIC_STATS.map((k) => [k, spread(st.map((s) => s[k]).filter((v): v is number => v !== null))])) as Record<NumericStat, Spread | null>;
  const filter = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as MelodyFilter;
  return { n: pick.length, filter, stats };
}

// ---- The 40% rule

/**
 * The share (0..1) of interval steps where pitch sequences a and b differ. Intervals do not change under
 * transposition, so both may be in any key or octave: a transposed copy scores 0. Octave-equivalent: +2 and
 * -10 are the same step, so a copy with one note jumped an octave still scores 0 there. Unequal lengths:
 * the steps past the shorter one count as different. Fewer than two notes in both: 0.
 */
export function intervalDifference(a: readonly number[], b: readonly number[]): number {
  const ia = a.slice(1).map((x, i) => x - a[i]);
  const ib = b.slice(1).map((x, i) => x - b[i]);
  const len = Math.max(ia.length, ib.length);
  if (!len) return 0;
  let diff = 0;
  for (let k = 0; k < len; k++) if (k >= ia.length || k >= ib.length || mod12(ia[k]) !== mod12(ib[k])) diff++;
  return diff / len;
}

// ---- likeShape

/** Which reference roles each writable part may borrow from, and how well they suit it. */
export const LIKE_ROLES: Record<"hook" | "bass", Partial<Record<MelodyRole, number>>> = { hook: { hook: 2, lead: 1, vocal: 1 }, bass: { bass: 2 } };
/** The genre tags that count as each style's own, for picking references. */
export const STYLE_GENRES: Record<string, string[]> = {
  ukg: ["uk-garage", "ukg", "garage", "2-step", "speed-garage", "bassline"],
  house: ["house", "deep-house", "tech-house", "french-house", "disco", "garage-house"],
  trap: ["trap", "hip-hop"],
  boombap: ["boom-bap", "boombap", "hip-hop"],
};

/** Throws unless `ref` can shape this part: a hook from a hook, lead or vocal line; a bass from a bass. */
export function assertLikeFits(ref: Melody, part: string) {
  if (part !== "hook" && part !== "bass") throw new Error(`--like writes a hook (or a bass from a bass reference), not ${part}`);
  if (!LIKE_ROLES[part][ref.role]) {
    const ok = Object.keys(LIKE_ROLES[part]).join(", ");
    throw new Error(`${ref.id} is a ${ref.role} reference; a ${part} borrows from ${ok}${ref.role === "bass" ? " (try the bass part)" : ""}`);
  }
}

/** The n references closest to this part's role and the style's genre, best first. Ties are broken by a
 *  hash of (seed, id), so a new seed explores the bank and the same seed picks the same ones. */
export function closestReferences(ms: Melody[], part: "hook" | "bass", style: string, n: number, seed: number): Melody[] {
  const roles = LIKE_ROLES[part];
  const words = STYLE_GENRES[style] ?? [style];
  const score = (m: Melody) => (roles[m.role] ?? 0) + (m.genre.some((g) => words.includes(g.toLowerCase())) ? 2 : 0);
  return ms
    .filter((m) => roles[m.role] && lineOf(m).length >= 3)
    .map((m) => ({ m, s: score(m), tie: mix(seed, m.id) }))
    .sort((a, b) => b.s - a.s || a.tie - b.tie)
    .slice(0, n)
    .map((x) => x.m);
}

export interface LikeOpts {
  key: string; // "E minor" (any parseKeyArg form; "F1" also sets a bass's octave)
  chords: string; // "Em9:2 Cmaj9:2 Am11:2 Bm7:2"
  seed: number;
  bars?: number; // default: the reference's length. Longer repeats its rhythm, shorter cuts it.
  register?: [number, number]; // default: hook-type 64-84; bass from the key's octave 1 tonic -7..+12
  tries?: number; // draws before giving up on the 40% rule (default 40)
}
export interface LikeResult {
  notes: Note[];
  ref: string;
  key: string;
  chords: string;
  bars: number;
  register: [number, number];
  difference: number; // share of interval steps that differ from the reference (>= 0.4), 3 decimals
  attempts: number; // draws it took
  contour: { ref: string; result: string; kept: number }; // kept: share of steps going the same direction
}

// A step's rough size from its semitones, and the scale steps that size may become.
const sizeOf = (d: number) => {
  const a = Math.abs(d);
  return a === 0 ? 0 : a <= 2 ? 1 : a <= 4 ? 2 : a <= 7 ? 3 : a <= 11 ? 4 : 5;
};
const SIZE_STEPS: readonly (readonly number[])[] = [[0], [1], [2], [3, 4], [5, 6], [7]];

function defaultRegister(role: MelodyRole, keyArg: string): [number, number] {
  if (role !== "bass") return [64, 84];
  const { key, octave } = parseKeyArg(keyArg);
  const tonic = (octave ?? 1) * 12 + 24 + key.tonic;
  return [Math.max(28, tonic - 7), tonic + 12];
}

/**
 * A new line in the shape of `ref`: its onsets and lengths (repeated to fill `bars`), and its contour - each
 * step keeps its direction and rough size (repeat, step, skip, leap, octave) but is re-drawn as scale steps of
 * the target key over the target chords. Long notes (>= 0.5 beat) land on tones of the chord under them; a
 * bass puts the chord's bass note on the first onset of every chord. Each repeat of the reference starts back
 * on the same home pitch (or the nearest chord tone to it), so the cell repeats, re-fitted to its chords.
 * Then the 40% rule (see intervalDifference): a draw too close to the reference has more of its copied steps
 * forced to another size (a repeat becomes a neighbour), and is redrawn, up to `tries` times; then it throws.
 * Deterministic: same ref + opts, same notes.
 */
export function likeShape(ref: Melody, o: LikeOpts): LikeResult {
  if (ref.role === "chords") throw new Error(`${ref.id} is a chords part - likeShape borrows a single line (hook, lead, vocal or bass)`);
  const line = lineOf(ref);
  const { key } = parseKeyArg(o.key);
  const chords: Chord[] = parseChords(o.chords);
  const bars = o.bars ?? ref.bars;
  if (!Number.isInteger(bars) || bars < 1) throw new Error(`bars must be a whole number >= 1, got ${bars}`);
  if (!Number.isFinite(o.seed)) throw new Error(`seed must be a number, got ${o.seed}`);
  const [lo, hi] = o.register ?? defaultRegister(ref.role, o.key);
  if (![lo, hi].every((x) => Number.isInteger(x) && x >= 0 && x <= 127) || lo > hi) throw new Error(`register must be [lo, hi], whole MIDI numbers 0-127 with lo <= hi, got [${lo}, ${hi}]`);
  const tries = o.tries ?? 40;
  const scale = scalePcs(key);
  const bass = ref.role === "bass";

  // the rhythm: the reference's onsets and lengths, repeated to fill `bars`, cut at the end; no overlaps
  const refBeats = ref.bars * 4;
  const total = bars * 4;
  const evs: { t: number; dur: number; refSt: number; tile: number; j: number }[] = [];
  for (let tile = 0; tile * refBeats < total - EPS; tile++)
    line.forEach((n, j) => {
      const t = tile * refBeats + n.start;
      if (t < total - EPS) evs.push({ t, dur: n.len, refSt: n.st, tile, j });
    });
  if (evs.length < 3) throw new Error(`${ref.id} has ${evs.length} onset(s) in ${bars} bar(s) - too few to borrow a shape from (needs 3+)`);
  evs.forEach((e, i) => (e.dur = Math.min(e.dur, (i + 1 < evs.length ? evs[i + 1].t : total) - e.t)));
  const n = evs.length;
  const refSeq = evs.map((e) => e.refSt);
  const chordOf = evs.map((e) => chordAt(chords, e.t));
  const isLong = evs.map((e) => e.dur >= LONG - EPS);
  const rootAt = new Set<number>(); // bass: the first onset inside each chord span
  if (bass)
    for (const s of chordTimeline(chords, total)) {
      const i = evs.findIndex((e) => e.t >= s.start - EPS && e.t < s.end - EPS);
      if (i >= 0) rootAt.add(i);
    }
  const tiles = [...new Set(evs.map((e) => e.tile))].map((k) => [evs.findIndex((e) => e.tile === k), evs.length - 1 - [...evs].reverse().findIndex((e) => e.tile === k)] as [number, number]);
  const base = mix(o.seed, `like:${ref.id}`);
  const inReg = range(hi - lo + 1).map((k) => lo + k);
  const nearestOf = (p: number, pcs: readonly number[], pool = inReg) => {
    const ok = pool.filter((x) => pcs.includes(mod12(x)));
    return (ok.length ? ok : pool).reduce((b, x) => (Math.abs(x - p) < Math.abs(b - p) ? x : b));
  };
  /** Into the register by octaves (the pitch class stays); a register under an octave wide takes the nearest allowed pitch. */
  const fit = (p: number, pcs: readonly number[]) => {
    let q = p;
    while (q > hi) q -= 12;
    while (q < lo) q += 12;
    return q <= hi ? q : nearestOf(p, pcs);
  };
  const tonesAt = (i: number) => (bass && rootAt.has(i) ? [chordOf[i].bass ?? chordOf[i].root] : chordOf[i].pcs);

  // home: a tone of the first chord where the reference's whole profile fits the register, near its middle
  const rel = refSeq.map((x) => x - refSeq[0]);
  const [minRel, maxRel] = [Math.min(...rel), Math.max(...rel)];
  const mid = (lo + hi) / 2;
  const fitScore = (p: number) => 4 * (Math.max(0, lo - (p + minRel)) + Math.max(0, p + maxRel - hi)) + Math.abs(p + (minRel + maxRel) / 2 - mid);
  const homeCands = inReg.filter((p) => tonesAt(0).includes(mod12(p))).sort((a, b) => fitScore(a) - fitScore(b) || a - b);
  const home = homeCands.length
    ? makeRng(mix(base, "home")).pick(homeCands.filter((p) => fitScore(p) <= fitScore(homeCands[0]) + 3).slice(0, 3))
    : nearestOf(Math.round(mid), tonesAt(0));

  const draw = (forced: ReadonlySet<number>): number[] => {
    const out: number[] = [];
    evs.forEach((e, i) => {
      const ch = chordOf[i];
      if (e.j === 0) {
        // every repeat of the reference starts at home, or the nearest tone of its chord to home
        out.push(tonesAt(i).includes(mod12(home)) ? home : fit(nearestOf(home, tonesAt(i)), tonesAt(i)));
        return;
      }
      // one stream per position in the reference: the same choice in every repeat
      const r = makeRng(mix(base, `n${e.j}`));
      const sc = localScale(scale, ch);
      const prev = out[i - 1];
      const d = e.refSt - evs[i - 1].refSt;
      let dir = Math.sign(d);
      let steps = r.pick(SIZE_STEPS[sizeOf(d)]);
      if (forced.has(e.j)) {
        if (dir === 0) {
          dir = r.pick([1, -1]); // a repeat becomes a neighbour
          steps = 1;
        } else {
          const alt = [steps + 1, steps - 1, steps + 2].filter((s) => s >= 1);
          steps = alt.find((s) => mod12(stepFrom(prev, dir * s, sc) - prev) !== mod12(d)) ?? steps + 1;
        }
      }
      let p = dir === 0 ? prev : stepFrom(prev, dir * steps, sc);
      const tones = tonesAt(i);
      if ((isLong[i] || (bass && rootAt.has(i))) && !tones.includes(mod12(p))) {
        // onto the nearest chord tone, keeping the step's direction when one is near
        const cands = range(15).map((k) => p - 7 + k).filter((q) => tones.includes(mod12(q)));
        const cost = (q: number) => (dir !== 0 && Math.sign(q - prev) !== dir ? 10 : 0) + Math.abs(q - p) + (q < lo || q > hi ? 5 : 0);
        const best = Math.min(...cands.map(cost));
        p = r.pick(cands.filter((q) => cost(q) === best));
      }
      out.push(fit(p, isLong[i] || (bass && rootAt.has(i)) ? tones : sc));
    });
    return out;
  };
  const measure = (ps: number[]) => {
    const per = tiles.map(([a, b]) => (b > a ? intervalDifference(ps.slice(a, b + 1), refSeq.slice(a, b + 1)) : 1));
    const all = intervalDifference(ps, refSeq);
    return { all, per, worst: Math.min(all, ...per) };
  };

  const forced = new Set<number>();
  let best = 0;
  for (let attempt = 1; attempt <= tries; attempt++) {
    const ps = draw(forced);
    const m = measure(ps);
    best = Math.max(best, m.worst);
    if (m.worst >= LIKE_MIN_DIFFERENCE - EPS) {
      const jit = (i: number) => Math.round((mix(base, `v${i}`) / 4294967296) * 6 - 3);
      const notes: Note[] = evs.map((e, i) => {
        const v = (Math.abs(e.t - Math.round(e.t)) < EPS ? 96 : Math.abs(e.t * 2 - Math.round(e.t * 2)) < EPS ? 90 : 84) + (isLong[i] ? 4 : 0) + jit(i);
        return { pitch: ps[i], time: r4(e.t), duration: r4(e.dur), velocity: Math.max(1, Math.min(127, v)) };
      });
      const ia = ps.slice(1).map((x, i) => Math.sign(x - ps[i]));
      const ib = refSeq.slice(1).map((x, i) => Math.sign(x - refSeq[i]));
      return {
        notes, ref: ref.id, key: key.name, chords: formatChords(chords), bars, register: [lo, hi],
        difference: r3(m.all), attempts: attempt,
        contour: { ref: contourOf(refSeq), result: contourOf(ps), kept: r3(ia.filter((s, k) => s === ib[k]).length / Math.max(1, ia.length)) },
      };
    }
    // mutate: force more of the steps that still copy the reference, in the repeat that falls shortest,
    // moves before repeats (a repeat is the hook's identity), the order seeded
    const w = m.per.indexOf(Math.min(...m.per));
    const [a, b] = tiles[w];
    const r = makeRng(mix(base, `mutate${attempt}`));
    const same = range(b - a).map((k) => a + 1 + k).filter((i) => !forced.has(evs[i].j) && mod12(ps[i] - ps[i - 1]) === mod12(refSeq[i] - refSeq[i - 1]));
    if (!same.length) break;
    const order = same.map((i) => ({ i, k: (refSeq[i] === refSeq[i - 1] ? 1 : 0) + r.next() * 0.5 })).sort((x, y) => x.k - y.k).map((x) => x.i);
    const need = Math.max(1, Math.ceil((LIKE_MIN_DIFFERENCE - m.worst) * Math.max(1, b - a)));
    for (const i of order.slice(0, need)) forced.add(evs[i].j);
  }
  throw new Error(
    `likeShape: could not move ${ref.id} far enough from the reference (best ${Math.round(best * 100)}% of steps differ, need ${LIKE_MIN_DIFFERENCE * 100}%) - try other chords, a wider register or another seed`,
  );
}
