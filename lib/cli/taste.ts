// Verdicts from the CLI. `verdict` logs one through lib/taste.ts (append-only: the CLI never rewrites
// history); `liked` reads them back ranked by the recency-decayed score. A bare letter (A, B, ...) is
// a variant of the latest audition, resolved through its receipt (format below).
import fs from "node:fs";
import path from "node:path";
import { OUT, ROOT } from "../paths.js";
import { logVerdict, verdicts, type Verdict, type VerdictRow } from "../taste.js";
import { localDate, writeAtomic } from "../yamlstore.js";
import { parseArgs, num, str } from "./args.js";
import type { Command } from "./types.js";

// ---- Audition receipts
// `able audition` writes one receipt per audition and points out/auditions/latest.json at it.
//   out/auditions/<yyyy-mm-dd>-<style>-<part>-<n>.json   (n counts up per day, style and part)
//   {
//     "id": "ukg-bass-2026-12-12-1",            // <style>-<part>-<yyyy-mm-dd>-<n>
//     "date": "2026-12-12", "style": "ukg", "part": "bass",
//     "key": "F minor", "chords": "Fm9:2 Dbmaj9:2 Bbm9:2 Cm7:2", "track": "Audition Bass",
//     "vary": "seed", "barsEach": 8, "harmony": "given", "bpm": 132,     // what produced it, for an exact rebuild
//     "variants": [
//       { "letter": "A", "seed": 3, "vary": "seed", "bars": [33, 40], "plan": [...], "report": {...} },
//       ...                                        // bars: 1-based, first and last bar, inclusive
//     ]                                            // (a --scene audition has "scene": N instead of bars)
//   }
//   out/auditions/latest.json = { "receipt": "out/auditions/2026-12-12-ukg-bass-1.json" }
//   (repo-relative, forward slashes; an absolute path is accepted too)
// Variant B of that receipt is the verdict subject part:ukg-bass-2026-12-12-1/B-s8. Extra fields on the
// receipt or a variant are kept as written, so whatever rebuilds a keep exactly can live there.
// A --vary patch receipt's variants also carry "patch": "<recipe id>" and "track": "Audition B <id>";
// such a variant resolves to sound:<recipe id> instead (same notes on every variant: the sound was judged).

export const AUDITIONS_DIR = path.join(OUT, "auditions");
export const LATEST_AUDITION = path.join(AUDITIONS_DIR, "latest.json");

export interface AuditionVariant {
  letter: string; // "A".."Z"
  seed: number;
  vary: string; // the one dimension that changed: seed | ending | kick | mode
  bars?: [number, number]; // Arrangement: 1-based first and last bar, inclusive
  scene?: number; // Session (--scene): the 1-based scene it went into
  plan?: unknown;
  report?: unknown;
  [extra: string]: unknown;
}
export interface AuditionReceipt {
  id: string;
  date: string;
  style: string;
  part: string;
  key?: string;
  chords?: unknown;
  track: string;
  variants: AuditionVariant[];
  [extra: string]: unknown;
}

const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");

/** Write a receipt under the next free id for (date, style, part) and point latest.json at it. */
export function saveAuditionReceipt(r: Omit<AuditionReceipt, "id" | "date">, date = localDate()): { id: string; file: string; receipt: AuditionReceipt } {
  if (!r.style || !r.part) throw new Error("audition receipt needs a style and a part");
  if (!Array.isArray(r.variants) || r.variants.length === 0) throw new Error("audition receipt needs at least one variant");
  const letters = r.variants.map((v) => v.letter);
  if (letters.some((l) => !/^[A-Z]$/.test(l)) || new Set(letters).size !== letters.length) throw new Error(`variant letters must be distinct A-Z, got ${letters.join(", ")}`);
  fs.mkdirSync(AUDITIONS_DIR, { recursive: true });
  const prefix = `${date}-${r.style}-${r.part}-`;
  const taken = fs.readdirSync(AUDITIONS_DIR).filter((f) => f.startsWith(prefix) && f.endsWith(".json")).map((f) => Number(f.slice(prefix.length, -5)));
  const n = Math.max(0, ...taken.filter(Number.isInteger)) + 1;
  const { id: _id, date: _date, ...rest } = r as AuditionReceipt;
  const receipt: AuditionReceipt = { id: `${r.style}-${r.part}-${date}-${n}`, date, ...rest };
  const file = path.join(AUDITIONS_DIR, `${prefix}${n}.json`);
  writeAtomic(file, JSON.stringify(receipt, null, 2) + "\n");
  writeAtomic(LATEST_AUDITION, JSON.stringify({ receipt: rel(file) }, null, 2) + "\n");
  return { id: receipt.id, file, receipt };
}

const FULL_SUBJECT = "give the full subject instead, e.g. part:ukg-bass-2026-12-12-1/B-s8 or sound:operator-pulse";

/** The receipt latest.json points at. Throws a clear message when there is none. */
export function latestAudition(): { file: string; receipt: AuditionReceipt } {
  if (!fs.existsSync(LATEST_AUDITION)) throw new Error(`no latest audition (${rel(LATEST_AUDITION)} does not exist) - ${FULL_SUBJECT}`);
  const readJson = (f: string) => {
    try {
      return JSON.parse(fs.readFileSync(f, "utf8"));
    } catch (e) {
      throw new Error(`${rel(f)} is not valid JSON (${(e as Error).message}) - ${FULL_SUBJECT}`);
    }
  };
  const ptr = readJson(LATEST_AUDITION);
  if (typeof ptr?.receipt !== "string") throw new Error(`${rel(LATEST_AUDITION)} has no "receipt" path - ${FULL_SUBJECT}`);
  const file = path.isAbsolute(ptr.receipt) ? ptr.receipt : path.resolve(ROOT, ptr.receipt);
  if (!fs.existsSync(file)) throw new Error(`the latest audition receipt ${ptr.receipt} does not exist - ${FULL_SUBJECT}`);
  const receipt = readJson(file) as AuditionReceipt;
  if (typeof receipt?.id !== "string" || !Array.isArray(receipt.variants)) throw new Error(`${rel(file)} is not an audition receipt (needs id and variants) - ${FULL_SUBJECT}`);
  return { file, receipt };
}

/** Verdict subject for one variant: part:<id>/<letter>-s<seed>, or sound:<patch-id> for a --vary patch variant (the notes were the same on every one; the sound is what was judged). */
export function variantSubject(receipt: AuditionReceipt, letter: string): string {
  const L = letter.toUpperCase();
  const v = receipt.variants.find((x) => String(x.letter).toUpperCase() === L);
  if (!v) throw new Error(`audition ${receipt.id} has no variant ${L} (it has ${receipt.variants.map((x) => x.letter).join(", ")})`);
  if (typeof v.patch === "string" && v.patch.trim()) return `sound:${v.patch.trim()}`;
  if (!Number.isFinite(v.seed)) throw new Error(`audition ${receipt.id} variant ${L} has no seed`);
  return `part:${receipt.id}/${L}-s${v.seed}`;
}

// ---- verdict

const VERDICTS: readonly Verdict[] = ["keep", "bin", "meh"];

export const verdict: Command = {
  summary: "log a one-word verdict (keep | bin | meh) on a subject, or on variant A/B/C... of the latest audition",
  usage: 'able verdict <subject|A|B|C|D> <keep|bin|meh> ["his words"] [--context s] [--tag t]',
  help: [
    "  subject   kind:id as given - sound:operator-pulse, loop:ukg-7, part:trap-7/hats, chain:...",
    "            A bare letter is a variant of the latest audition (out/auditions/latest.json):",
    "            B -> part:<audition id>/B-s<seed>, context defaults to \"<style> <part>\".",
    "            A --vary patch variant is the sound, not the part: B -> sound:<patch id>.",
    "  words     his words, verbatim; unquoted words after the verdict are joined.",
    "  Appends one row to graph/verdicts.yaml through lib/taste.ts; never edits an earlier row.",
    "  Output: {subject, verdict, note, date, context, tag} (+ audition: the receipt, for a letter).",
  ].join("\n"),
  async run(args) {
    const p = parseArgs(args);
    const [who, word, ...words] = p.pos;
    if (!who?.trim() || !word) throw new Error(this.usage);
    const v = word.toLowerCase() as Verdict;
    if (!VERDICTS.includes(v)) throw new Error(`verdict must be keep, bin or meh, got "${word}"`);
    let subject = who.trim();
    let context = str(p, "context");
    let audition: string | undefined;
    if (/^[A-Za-z]$/.test(subject)) {
      const { file, receipt } = latestAudition();
      subject = variantSubject(receipt, subject);
      context ??= [receipt.style, receipt.part].filter(Boolean).join(" ") || undefined;
      audition = rel(file);
    }
    const note = words.join(" ").trim() || undefined;
    const row = logVerdict(subject, v, note, context, str(p, "tag"));
    return { subject: row.subject, verdict: row.v, note: row.note, date: row.date, context: row.context, tag: row.tag, ...(audition ? { audition } : {}) };
  },
};

// ---- liked

export interface LikedRow {
  subject: string;
  verdict: Verdict; // the latest verdict on the subject
  note: string | null; // ...and its note
  date: string;
  score: number;
}

/**
 * Every subject's score in one pass: the same formula as lib/taste.ts score() (keep +1, bin -1,
 * meh 0, half-life 90 days, 3 decimals) without re-reading the file per subject - score() does,
 * which costs ~3 s over 250 rows. test/taste-cli.test.ts holds the two equal.
 */
export function scoreAll(rows: VerdictRow[], halfLifeDays = 90, now = Date.now()): Map<string, { score: number; latest: VerdictRow; order: number }> {
  const acc = new Map<string, { s: number; latest: VerdictRow; order: number }>();
  rows.forEach((r, i) => {
    const age = (now - Date.parse(r.date)) / 86_400_000;
    const w = Math.pow(0.5, age / halfLifeDays);
    const a = acc.get(r.subject) ?? { s: 0, latest: r, order: i };
    a.s += w * (r.v === "keep" ? 1 : r.v === "bin" ? -1 : 0);
    a.latest = r; // the file is append-only, so the last row is the newest
    a.order = i;
    acc.set(r.subject, a);
  });
  return new Map([...acc].map(([k, a]) => [k, { score: Number(a.s.toFixed(3)), latest: a.latest, order: a.order }]));
}

export const liked: Command = {
  summary: "what he kept (--bins: binned), strongest and newest first, by recency-decayed verdict score",
  usage: "able liked [kind] [--limit 20] [--bins]",
  help: [
    "  kind      sound | loop | part | chain | any prefix: keeps subjects that start with \"<kind>:\".",
    "  Score per subject = keep +1, bin -1, meh 0, each halved every 90 days (lib/taste.ts score()).",
    "  Liked = score > 0, highest first; --bins = score < 0, lowest first. Ties: newest verdict first.",
    "  --limit N  rows to show (default 20; 0 = all).",
    "  Rows: {subject, verdict, note, date, score} - verdict/note/date are the subject's latest verdict.",
  ].join("\n"),
  async run(args) {
    const p = parseArgs(args, ["bins"]);
    const [kind, extra] = p.pos;
    if (extra !== undefined) throw new Error(this.usage);
    const limit = num(p, "limit", 20)!;
    if (!Number.isInteger(limit) || limit < 0) throw new Error(`--limit must be a whole number >= 0, got ${limit}`);
    const prefix = kind ? (kind.endsWith(":") ? kind : `${kind}:`) : "";
    const bins = !!p.flags.bins;
    const rows = [...scoreAll(verdicts((r) => typeof r.subject === "string" && r.subject.startsWith(prefix)))]
      .filter(([, x]) => (bins ? x.score < 0 : x.score > 0))
      .sort(([, a], [, b]) => (bins ? a.score - b.score : b.score - a.score) || String(b.latest.date).localeCompare(String(a.latest.date)) || b.order - a.order)
      .map(([subject, x]): LikedRow => ({ subject, verdict: x.latest.v, note: x.latest.note ?? null, date: String(x.latest.date), score: x.score }));
    return limit ? rows.slice(0, limit) : rows;
  },
};
