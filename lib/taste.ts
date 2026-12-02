// Verdicts on things that are not device chains: loops, patterns, sounds, whole scenes.
// One append-only file. Subjects are free text but follow "kind:id" (loop:trap-7, sound:operator-pulse, part:trap-7/hats).
import path from "node:path";
import { ROOT } from "./paths.js";
import { loadRows, saveRows, localDate } from "./yamlstore.js";

export const TASTE_FILE = path.join(ROOT, "graph", "verdicts.yaml");
export const LOOPS_FILE = path.join(ROOT, "graph", "loops.yaml");

export type Verdict = "keep" | "bin" | "meh";
export interface VerdictRow {
  subject: string;
  v: Verdict;
  date: string;
  context?: string; // "house bass", "trap" - the situation it was judged in
  note?: string; // Justin's words, verbatim where possible
  tag?: string; // cross-cutting label for querying across subjects, e.g. "conditioning-bell", "bass-candidate"
}
export interface LoopRecord {
  id: string; // style-seed
  date: string;
  style: string;
  bpm: number;
  root: string;
  kit: string;
  scene: number;
  parts: Record<string, unknown>; // generator params per part, enough to rebuild
  sounds: Record<string, string>; // part -> device/preset description
}

const today = localDate;
const load = <T>(f: string, key: string): T[] => loadRows<T>(f, key); // throws on an empty/damaged file
const save = (f: string, key: string, rows: unknown[]) => saveRows(f, key, rows); // atomic

export function logVerdict(subject: string, v: Verdict, note?: string, context?: string, tag?: string): VerdictRow {
  const rows = load<VerdictRow>(TASTE_FILE, "verdicts");
  const row: VerdictRow = { subject, v, date: today(), context, note, tag };
  rows.push(row);
  save(TASTE_FILE, "verdicts", rows);
  return row;
}

/** Latest verdict per subject, for subjects that were ever tagged `tag`. The newest row decides even if
 *  it carries no tag - a later untagged `bin` is the current verdict and must not be skipped. */
export function byTag(tag: string): VerdictRow[] {
  const latest = new Map<string, VerdictRow>();
  const tagged = new Set<string>();
  for (const r of verdicts()) {
    latest.set(r.subject, r);
    if (r.tag === tag) tagged.add(r.subject);
  }
  return [...latest.values()].filter((r) => tagged.has(r.subject));
}

export function verdicts(filter?: (r: VerdictRow) => boolean): VerdictRow[] {
  const rows = load<VerdictRow>(TASTE_FILE, "verdicts");
  return filter ? rows.filter(filter) : rows;
}

export function recordLoop(rec: Omit<LoopRecord, "date">): LoopRecord {
  const rows = load<LoopRecord>(LOOPS_FILE, "loops").filter((r) => r.id !== rec.id);
  const row = { date: today(), ...rec };
  rows.push(row);
  save(LOOPS_FILE, "loops", rows);
  return row;
}

/** Recency-weighted score for a subject: keep=+1, bin=-1, meh=0, half-life 90 days. */
export function score(subject: string, halfLifeDays = 90) {
  const now = Date.now();
  let s = 0;
  let n = 0;
  for (const r of verdicts((r) => r.subject === subject)) {
    const age = (now - Date.parse(r.date)) / 86_400_000;
    const w = Math.pow(0.5, age / halfLifeDays);
    s += w * (r.v === "keep" ? 1 : r.v === "bin" ? -1 : 0);
    n++;
  }
  return { subject, score: Number(s.toFixed(3)), n, low_confidence: n < 3 };
}
