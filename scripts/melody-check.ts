// Validate the melody bank (learn/melodies/*.yaml, spec 08) - every field, the key, the note ranges.
//   tsx scripts/melody-check.ts                 # all files; exit 1 on any error
//   tsx scripts/melody-check.ts <id> [<id>...]  # just these
//   tsx scripts/melody-check.ts --no-cache      # skip the sha256-vs-cache check (a fresh clone has no out/)
//
// Checks, per file: id = file name, lowercase dashes, unique; section/role/confidence/source.kind from
// the spec's lists; key parses with parseKey (lib/harmony.ts); bpm 60-200; bars an integer 1-8;
// source.url http(s), retrieved YYYY-MM-DD, sha256 64 hex and - when out/learn/melodies/raw/ exists -
// equal to a cached raw response there; notes non-empty, st an integer within +-36, start >= 0,
// len > 0, every note inside the excerpt (start + len <= bars * 4); melody roles monophonic; chords
// optional with root_st 0-11 and a quality parseChord accepts. Unknown keys are errors, so a typo
// cannot hide a field. Then prints the counts by role, artist and source kind.
//
// The files are written by scripts/melody-fetch.py (`build`); run this after every build.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";
import { parseKey, parseChord, pcName } from "../lib/harmony.js";
import { ROOT } from "../lib/paths.js";

const BANK = path.join(ROOT, "learn", "melodies");
const RAW = path.join(ROOT, "out", "learn", "melodies", "raw");
const SECTIONS = ["intro", "verse", "pre", "chorus", "drop", "breakdown", "outro", "loop"];
const ROLES = ["hook", "bass", "chords", "vocal", "lead"];
const KINDS = ["hooktheory", "midi", "piano-roll", "ear"];
const CONFIDENCE = ["community-transcription", "licensed-midi", "visual-estimate", "ear"];
const KIND_CONFIDENCE: Record<string, string[]> = {
  hooktheory: ["community-transcription"], "piano-roll": ["visual-estimate"],
  midi: ["licensed-midi", "community-transcription"], ear: ["ear"],
};
const TOP = ["id", "artist", "title", "section", "role", "genre", "key", "bpm", "bars", "source", "confidence", "notes", "chords", "remarks"];
const SOURCE = ["kind", "url", "revision", "retrieved", "sha256"];
const EPS = 1e-3; // times are written to 4 decimals, so triplets (0.6667 + 0.6667) overshoot by 1e-4

const args = process.argv.slice(2);
const noCache = args.includes("--no-cache");
const only = args.filter((a) => !a.startsWith("--"));

function cacheHashes(): Set<string> | null {
  if (noCache || !fs.existsSync(RAW)) return null;
  const out = new Set<string>();
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.add(crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex"));
    }
  };
  walk(RAW);
  return out;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === "string" && x.trim().length > 0;

function check(file: string, d: any, hashes: Set<string> | null): string[] {
  const e: string[] = [];
  const bad = (m: string) => e.push(m);
  if (!d || typeof d !== "object" || Array.isArray(d)) return ["not a mapping"];
  for (const k of Object.keys(d)) if (!TOP.includes(k)) bad(`unknown key "${k}"`);
  for (const k of TOP) if (k !== "chords" && !(k in d)) bad(`missing "${k}"`);

  const stem = path.basename(file, ".yaml");
  if (d.id !== stem) bad(`id "${d.id}" != file name "${stem}"`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(d.id))) bad(`id "${d.id}" is not lowercase-dashes`);
  if (!isStr(d.artist)) bad("artist empty");
  if (!isStr(d.title)) bad("title empty");
  if (!SECTIONS.includes(d.section)) bad(`section "${d.section}" not in ${SECTIONS.join("|")}`);
  if (!ROLES.includes(d.role)) bad(`role "${d.role}" not in ${ROLES.join("|")}`);
  if (!Array.isArray(d.genre) || !d.genre.length || !d.genre.every((g: unknown) => typeof g === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(g)))
    bad(`genre must be a non-empty list of lowercase-dash tags, got ${JSON.stringify(d.genre)}`);
  try {
    const k = parseKey(d.key);
    if (k.name !== d.key) bad(`key "${d.key}" parses as "${k.name}" - write it in that canonical form`);
  } catch (err) {
    bad(`key: ${(err as Error).message}`);
  }
  if (!isNum(d.bpm) || d.bpm < 60 || d.bpm > 200) bad(`bpm ${d.bpm} not a number in 60-200`);
  if (!Number.isInteger(d.bars) || d.bars < 1 || d.bars > 8) bad(`bars ${d.bars} not an integer 1-8`);
  const beats = Number.isInteger(d.bars) ? d.bars * 4 : 0;

  const s = d.source;
  if (!s || typeof s !== "object") bad("source missing");
  else {
    for (const k of Object.keys(s)) if (!SOURCE.includes(k)) bad(`unknown source key "${k}"`);
    if (!KINDS.includes(s.kind)) bad(`source.kind "${s.kind}" not in ${KINDS.join("|")}`);
    if (!/^https?:\/\/\S+$/.test(String(s.url ?? ""))) bad(`source.url "${s.url}" is not an http(s) URL`);
    if (typeof s.revision !== "string") bad("source.revision must be a string (empty when there is none)");
    const day = s.retrieved instanceof Date ? s.retrieved.toISOString().slice(0, 10) : String(s.retrieved ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) bad(`source.retrieved "${s.retrieved}" is not YYYY-MM-DD`);
    if (!/^[0-9a-f]{64}$/.test(String(s.sha256 ?? ""))) bad(`source.sha256 is not 64 hex chars`);
    else if (hashes && !hashes.has(s.sha256)) bad(`source.sha256 matches no cached file under out/learn/melodies/raw/`);
    if (KIND_CONFIDENCE[s.kind] && !KIND_CONFIDENCE[s.kind].includes(d.confidence))
      bad(`confidence "${d.confidence}" does not fit source.kind "${s.kind}" (expected ${KIND_CONFIDENCE[s.kind].join(" or ")})`);
  }
  if (!CONFIDENCE.includes(d.confidence)) bad(`confidence "${d.confidence}" not in ${CONFIDENCE.join("|")}`);

  const timed = (what: string, i: number, x: any) => {
    if (!isNum(x?.start) || x.start < -EPS) bad(`${what}[${i}].start ${x?.start} must be a number >= 0`);
    if (!isNum(x?.len) || x.len <= 0) bad(`${what}[${i}].len ${x?.len} must be > 0`);
    if (beats && isNum(x?.start) && isNum(x?.len) && x.start + x.len > beats + EPS)
      bad(`${what}[${i}] ends at ${x.start + x.len}, past the excerpt's ${beats} beats`);
  };
  if (!Array.isArray(d.notes) || !d.notes.length) bad("notes must be a non-empty list");
  else {
    d.notes.forEach((n: any, i: number) => {
      for (const k of Object.keys(n ?? {})) if (!["st", "start", "len"].includes(k)) bad(`notes[${i}] unknown key "${k}"`);
      if (!Number.isInteger(n?.st) || Math.abs(n.st) > 36) bad(`notes[${i}].st ${n?.st} must be an integer within +-36`);
      timed("notes", i, n);
    });
    for (let i = 1; i < d.notes.length; i++) if (d.notes[i].start < d.notes[i - 1].start - EPS) bad(`notes not sorted by start at [${i}]`);
    if (d.role !== "chords") {
      for (let i = 1; i < d.notes.length; i++) {
        const a = d.notes[i - 1], b = d.notes[i];
        if (a.start + a.len > b.start + EPS) bad(`notes[${i - 1}] overlaps notes[${i}] in a ${d.role} line (expected one voice)`);
      }
    }
  }
  if (d.chords !== undefined) {
    if (!Array.isArray(d.chords)) bad("chords must be a list when present");
    else
      d.chords.forEach((c: any, i: number) => {
        for (const k of Object.keys(c ?? {})) if (!["root_st", "quality", "start", "len"].includes(k)) bad(`chords[${i}] unknown key "${k}"`);
        if (!Number.isInteger(c?.root_st) || c.root_st < 0 || c.root_st > 11) bad(`chords[${i}].root_st ${c?.root_st} must be an integer 0-11`);
        if (typeof c?.quality !== "string") bad(`chords[${i}].quality must be a string`);
        else
          try {
            parseChord(`${pcName(c.root_st)}${c.quality}`);
          } catch (err) {
            bad(`chords[${i}]: ${(err as Error).message}`);
          }
        timed("chords", i, c);
      });
  }
  if (d.role === "chords" && !(Array.isArray(d.chords) && d.chords.length)) bad("a chords-role excerpt needs a chords list");
  if (!isStr(d.remarks)) bad("remarks empty");
  return e;
}

const files = fs.readdirSync(BANK).filter((f) => f.endsWith(".yaml")).sort()
  .filter((f) => !only.length || only.includes(path.basename(f, ".yaml")));
if (!files.length) {
  console.error(`no melody files${only.length ? ` matching ${only.join(", ")}` : ""} in ${BANK}`);
  process.exit(1);
}
const hashes = cacheHashes();
const ids = new Map<string, string>();
let errors = 0;
const docs: any[] = [];
for (const f of files) {
  let d: any;
  let errs: string[];
  try {
    d = YAML.parse(fs.readFileSync(path.join(BANK, f), "utf8"));
    errs = check(f, d, hashes);
  } catch (err) {
    errs = [`does not parse: ${(err as Error).message}`];
  }
  if (d?.id && ids.has(d.id)) errs.push(`duplicate id, also in ${ids.get(d.id)}`);
  if (d?.id) ids.set(d.id, f);
  if (errs.length) {
    errors += errs.length;
    console.log(`FAIL ${f}`);
    for (const m of errs) console.log(`     ${m}`);
  } else docs.push(d);
}

const count = (key: (d: any) => string) => {
  const m = new Map<string, number>();
  for (const d of docs) m.set(key(d), (m.get(key(d)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k} ${n}`).join(", ");
};
console.log(`${docs.length}/${files.length} files valid, ${errors} error(s)${hashes ? "" : " (sha256 cache check skipped)"}`);
if (docs.length) {
  console.log(`  role:   ${count((d) => d.role)}`);
  console.log(`  artist: ${count((d) => d.artist)}`);
  console.log(`  source: ${count((d) => `${d.source.kind}/${d.confidence}`)}`);
  console.log(`  notes:  ${docs.reduce((n, d) => n + d.notes.length, 0)} across ${docs.reduce((n, d) => n + d.bars, 0)} bars`);
}
process.exit(errors ? 1 : 0);
