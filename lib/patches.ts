// Patch recipes (docs/specs/09): catalog/patches/<id>.yaml is one sourced starting point for a sound
// on one of the four native synths, and catalog/params/<device>.json is that device's parameter list
// as Live reports it (the shape `able params` prints). This module is:
//   - the strict reader for both: a bad recipe throws "<file>: <field>: <problem>", nothing is guessed
//   - the offline validator behind `able patches --check` (names, items, ranges against catalog/params)
//   - the value planner `able patch` uses once a device is loaded, plus the display-string search
//     (resolveDisplays), which is handed a probe function so it never talks to Live itself.
// Value forms in a recipe (the spec pins exactly four):
//   "Saw"       a quantized item name, exactly as Live lists it (value_items)
//   "320 Hz"    a display string, found by searching the range with Live's str_for_value
//   "30%"       NN% (no space) = NN percent of the param's min..max. "35 %" (with a space) is a display string.
//   0.12        a raw number in the param's own units, inside min..max
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { CATALOG, ROOT } from "./paths.js";
import { PARTS, type Part } from "./phrase.js";
import { loadIndex } from "./catalog.js";
import { writeAtomic } from "./yamlstore.js";
import { closest } from "./cli/refs.js";

export const PATCHES_DIR = path.join(CATALOG, "patches");
export const PARAMS_DIR = path.join(CATALOG, "params");

/** The synths a recipe may be written for: the device's name in Live -> its catalog id (load path + params file). */
export const PATCH_DEVICES: Readonly<Record<string, string>> = { Drift: "drift", Meld: "meld", Operator: "operator", Wavetable: "wavetable" };
export const ROLES = ["sub", "bass", "lead", "pad", "keys", "pluck", "stab", "chord", "fx", "texture"] as const;
export const CONFIDENCE = ["frame-read", "transcript", "reconstruction"] as const;
const FIELDS = ["id", "name", "device", "role", "artists", "genre", "params", "fx", "play", "sources", "confidence", "names_checked", "untested", "remarks"] as const;
const REQUIRED = FIELDS.filter((f) => f !== "fx");

export type RawValue = string | number;
export interface FxStep {
  device: string; // catalog id
  params: Record<string, RawValue>;
}
export interface Recipe {
  id: string;
  name: string;
  device: string; // Drift | Meld | Operator | Wavetable
  role: (typeof ROLES)[number];
  artists: string[];
  genre: string[];
  params: Record<string, RawValue>;
  fx: FxStep[];
  play: { part: Part; register?: string; pattern?: string };
  sources: string[];
  confidence: (typeof CONFIDENCE)[number];
  names_checked: boolean;
  untested: boolean;
  remarks: string;
  file: string; // absolute path it was read from
}

export const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");
const isMap = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const PCT = /^[-+]?\d+(?:\.\d+)?%$/;

// ---- values

export type Value = { kind: "number"; value: number } | { kind: "pct"; pct: number } | { kind: "text"; text: string };

/** Which of the four forms a recipe value is. Throws on anything else (booleans, null, lists, "150%"). */
export function classify(v: unknown): Value {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error(`${v} is not a finite number`);
    return { kind: "number", value: v };
  }
  if (typeof v === "boolean") throw new Error(`${v} is not a value here - write the item name ("On" / "Off") or a number`);
  if (typeof v !== "string") throw new Error(`must be an item name, a display string ("320 Hz"), "NN%" or a number; got ${JSON.stringify(v)}`);
  const s = v.trim();
  if (!s) throw new Error("is empty");
  if (PCT.test(s)) {
    const pct = Number(s.slice(0, -1));
    if (pct < 0 || pct > 100) throw new Error(`"${s}" is outside 0-100% of the range`);
    return { kind: "pct", pct };
  }
  return { kind: "text", text: s };
}

/** Unit families a display string compares in: "1.20 kHz" and "320 Hz" are both hz, "1.2 s" is 1200 ms. */
const UNITS: Record<string, [string, number]> = { hz: ["hz", 1], khz: ["hz", 1000], ms: ["ms", 1], s: ["ms", 1000], sec: ["ms", 1000], db: ["db", 1], "%": ["%", 1] };

/** "320 Hz" -> {n: 320, unit: "hz"}, "1.2 kHz" -> {n: 1200, unit: "hz"}, "-inf dB" -> {n: -Infinity, unit: "db"}. Null when it does not start with a number. */
export function parseDisplay(s: string): { n: number; unit: string } | null {
  const m = /^\s*([-+]?(?:inf|\d+(?:\.\d*)?|\.\d+))\s*(.*?)\s*$/i.exec(s);
  if (!m) return null;
  const raw = m[1].toLowerCase();
  const n = raw.endsWith("inf") ? (raw.startsWith("-") ? -Infinity : Infinity) : Number(raw);
  const u = m[2].toLowerCase().replace(/\s+/g, "");
  const [unit, scale] = UNITS[u] ?? [u, 1];
  return { n: n * scale, unit };
}
const sameText = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

// ---- recipes

/** Parse and validate one recipe. Every problem throws "<file>: <field>: <problem>". */
export function parseRecipe(text: string, file: string): Recipe {
  const where = rel(file);
  const fail = (field: string, msg: string): never => {
    throw new Error(`${where}: ${field}: ${msg}`);
  };
  let doc: unknown;
  try {
    doc = YAML.parse(text);
  } catch (e) {
    throw new Error(`${where}: not valid YAML (${(e as Error).message.split("\n")[0]})`);
  }
  if (!isMap(doc)) fail("(file)", "must be a mapping of fields (id, name, device, ...)");
  const d = doc as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!(FIELDS as readonly string[]).includes(k)) fail(k, `unknown field (fields: ${FIELDS.join(", ")})`);
  for (const k of REQUIRED) if (d[k] === undefined || d[k] === null) fail(k, "missing");

  const str = (k: string, v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : fail(k, `must be a non-empty string, got ${JSON.stringify(v)}`));
  const list = (k: string, v: unknown, min = 0) => {
    if (!Array.isArray(v)) fail(k, `must be a list, got ${JSON.stringify(v)}`);
    const a = v as unknown[];
    if (a.length < min) fail(k, `needs at least ${min} entr${min === 1 ? "y" : "ies"}`);
    return a.map((x, i) => str(`${k}[${i}]`, x));
  };
  const oneOf = <T extends string>(k: string, v: unknown, values: readonly T[]) => ((values as readonly unknown[]).includes(v) ? (v as T) : fail(k, `must be one of ${values.join(" | ")}, got ${JSON.stringify(v)}`));
  const bool = (k: string, v: unknown) => (typeof v === "boolean" ? v : fail(k, `must be true or false, got ${JSON.stringify(v)}`));
  const params = (k: string, v: unknown, min: number) => {
    if (!isMap(v)) fail(k, "must be a mapping of Live parameter name -> value");
    const out: Record<string, RawValue> = {};
    for (const [name, value] of Object.entries(v as Record<string, unknown>)) {
      const n = name.trim();
      if (!n) fail(k, "has an empty parameter name");
      if (Object.hasOwn(out, n)) fail(`${k}."${n}"`, "is listed twice");
      try {
        classify(value);
      } catch (e) {
        fail(`${k}."${n}"`, (e as Error).message);
      }
      out[n] = typeof value === "string" ? value.trim() : (value as number);
    }
    if (Object.keys(out).length < min) fail(k, `needs at least ${min} parameter`);
    return out;
  };

  const id = str("id", d.id);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) fail("id", `"${id}" must be lowercase-dashes (a-z, 0-9, -)`);
  const base = path.basename(file).replace(/\.ya?ml$/i, "");
  if (id !== base) fail("id", `"${id}" must match the file name (${base})`);
  const device = str("device", d.device);
  if (!Object.hasOwn(PATCH_DEVICES, device)) {
    const near = Object.keys(PATCH_DEVICES).find((x) => x.toLowerCase() === device.toLowerCase());
    fail("device", near ? `write it as Live names it: "${near}", not "${device}"` : `must be one of ${Object.keys(PATCH_DEVICES).join(" | ")}, got "${device}"`);
  }

  const fx: FxStep[] = [];
  if (d.fx !== undefined && d.fx !== null) {
    if (!Array.isArray(d.fx)) fail("fx", "must be a list of {device: <catalog id>, params: {...}}");
    (d.fx as unknown[]).forEach((step, i) => {
      const k = `fx[${i}]`;
      if (!isMap(step)) fail(k, "must be {device: <catalog id>, params: {...}}");
      const s = step as Record<string, unknown>;
      for (const key of Object.keys(s)) if (key !== "device" && key !== "params") fail(`${k}.${key}`, "unknown field (device, params)");
      const dev = str(`${k}.device`, s.device);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(dev)) fail(`${k}.device`, `"${dev}" must be a catalog id (lowercase-dashes, e.g. saturator)`);
      fx.push({ device: dev, params: s.params === undefined || s.params === null ? {} : params(`${k}.params`, s.params, 0) });
    });
  }

  if (!isMap(d.play)) fail("play", "must be {part, register?, pattern?}");
  const pl = d.play as Record<string, unknown>;
  for (const key of Object.keys(pl)) if (!["part", "register", "pattern"].includes(key)) fail(`play.${key}`, "unknown field (part, register, pattern)");
  const play: Recipe["play"] = { part: oneOf("play.part", pl.part, PARTS) };
  if (pl.register !== undefined) play.register = str("play.register", pl.register);
  if (pl.pattern !== undefined) play.pattern = str("play.pattern", pl.pattern);

  if (typeof d.remarks !== "string") fail("remarks", `must be a string, got ${JSON.stringify(d.remarks)}`);
  return {
    id,
    name: str("name", d.name),
    device,
    role: oneOf("role", d.role, ROLES),
    artists: list("artists", d.artists),
    genre: list("genre", d.genre),
    params: params("params", d.params, 1),
    fx,
    play,
    sources: list("sources", d.sources, 1),
    confidence: oneOf("confidence", d.confidence, CONFIDENCE),
    names_checked: bool("names_checked", d.names_checked),
    untested: bool("untested", d.untested),
    remarks: d.remarks as string,
    file,
  };
}

export const loadRecipe = (file: string) => parseRecipe(fs.readFileSync(file, "utf8"), file);

/** Every recipe in the folder. A broken file does not hide the others: it comes back under invalid. */
export function loadRecipes(dir = PATCHES_DIR): { recipes: Recipe[]; invalid: { file: string; error: string }[] } {
  const recipes: Recipe[] = [];
  const invalid: { file: string; error: string }[] = [];
  if (!fs.existsSync(dir)) return { recipes, invalid };
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".yaml")).sort()) {
    const file = path.join(dir, f);
    try {
      recipes.push(loadRecipe(file));
    } catch (e) {
      invalid.push({ file: rel(file), error: (e as Error).message });
    }
  }
  return { recipes, invalid };
}

/** One recipe by id. */
export function findRecipe(id: string, dir = PATCHES_DIR): Recipe {
  const file = path.join(dir, `${id.trim()}.yaml`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id.trim()) || !fs.existsSync(file)) {
    const ids = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith(".yaml")).map((x) => x.slice(0, -5)) : [];
    throw new Error(`no recipe "${id}" in ${rel(dir)}${ids.length ? ` (closest: ${closest(id, ids).join(", ")})` : ""} - able patches lists them`);
  }
  return loadRecipe(file);
}

/**
 * Flip `names_checked: false` to true in a hand-written recipe, touching nothing else: the one value
 * on that one line (a trailing comment keeps its column). Re-reads the result and restores the
 * original if it no longer parses. Returns false when there was nothing to flip.
 */
export function markNamesChecked(file: string): boolean {
  const before = fs.readFileSync(file, "utf8");
  const re = /^(names_checked:[ \t]*)false(?![^\s#])([ \t]+#)?/m;
  if (!re.test(before)) return false;
  const after = before.replace(re, (_m, head: string, comment?: string) => `${head}true${comment ? " " + comment : ""}`);
  writeAtomic(file, after);
  try {
    if (parseRecipe(after, file).names_checked !== true) throw new Error("names_checked did not read back true");
  } catch (e) {
    writeAtomic(file, before);
    throw new Error(`${rel(file)}: could not set names_checked (${(e as Error).message}); left as it was`);
  }
  return true;
}

// ---- parameter lists

export interface ParamSpec {
  name: string;
  min: number;
  max: number;
  quantized: boolean;
  items?: string[];
}
export interface ParamsFile {
  device: string; // the device's name in Live
  class: string | null; // Live's class_name; null when it was never seen
  count: number;
  source?: string; // where the list came from
  params: ParamSpec[];
}

export const paramsPath = (catalogId: string) => path.join(PARAMS_DIR, `${catalogId}.json`);

/** catalog/params/<id>.json, or undefined when there is none. A damaged file throws (never read as empty). */
export function loadParams(catalogId: string): ParamsFile | undefined {
  const file = paramsPath(catalogId);
  if (!fs.existsSync(file)) return undefined;
  let f: ParamsFile;
  try {
    f = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${rel(file)} is not valid JSON (${(e as Error).message})`);
  }
  if (!Array.isArray(f?.params) || f.params.some((p) => typeof p?.name !== "string" || typeof p.min !== "number" || typeof p.max !== "number"))
    throw new Error(`${rel(file)} is not a params file ({device, class, count, params: [{name, min, max, quantized, items?}]})`);
  return f;
}

/** One param per line: a 195-param device stays readable and diffs line by line. */
export function formatParams(f: ParamsFile): string {
  const head = { device: f.device, class: f.class, count: f.params.length, ...(f.source ? { source: f.source } : {}) };
  const top = Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  const rows = f.params.map((p) => `    ${JSON.stringify({ name: p.name, min: p.min, max: p.max, quantized: p.quantized, ...(p.items ? { items: p.items } : {}) })}`);
  return `{\n${top.join("\n")}\n  "params": [\n${rows.join(",\n")}\n  ]\n}\n`;
}

export function writeParams(catalogId: string, f: ParamsFile): string {
  const file = paramsPath(catalogId);
  writeAtomic(file, formatParams(f));
  return file;
}

// ---- planning values against a parameter list

export interface Planned {
  name: string;
  value: number;
}
export interface DisplayAsk {
  name: string;
  spec: ParamSpec;
  text: string;
}

/**
 * Check every value of one device against its parameter list and turn what can be turned offline into
 * numbers. Display strings come back in `display` (they need Live's str_for_value); everything wrong
 * comes back in `errors`, all of them, so one run names every problem.
 */
export function planValues(label: string, specs: ParamSpec[], values: Record<string, RawValue>): { fixed: Planned[]; display: DisplayAsk[]; errors: string[] } {
  const byName = new Map<string, ParamSpec>();
  for (const s of specs) if (!byName.has(s.name.trim())) byName.set(s.name.trim(), s);
  const fixed: Planned[] = [];
  const display: DisplayAsk[] = [];
  const errors: string[] = [];
  const range = (s: ParamSpec) => `${s.min}..${s.max}`;
  for (const [name, raw] of Object.entries(values)) {
    const spec = byName.get(name.trim());
    if (!spec) {
      errors.push(`${label}: unknown param "${name}" (closest: ${closest(name, specs.map((s) => s.name.trim())).join(", ")})`);
      continue;
    }
    let v: Value;
    try {
      v = classify(raw);
    } catch (e) {
      errors.push(`${label}: "${name}" ${(e as Error).message}`);
      continue;
    }
    if (v.kind === "number") {
      if (v.value < spec.min - 1e-9 || v.value > spec.max + 1e-9) errors.push(`${label}: "${name}" ${v.value} is outside its range ${range(spec)} - write a display string ("320 Hz") or NN% if those are not its units`);
      else if (spec.quantized && !Number.isInteger(v.value)) errors.push(`${label}: "${name}" is a switch/list (${range(spec)}); ${v.value} is not a whole step${spec.items?.length ? ` - items: ${spec.items.join(", ")}` : ""}`);
      else fixed.push({ name: spec.name, value: v.value });
    } else if (v.kind === "pct") {
      const x = spec.min + ((spec.max - spec.min) * v.pct) / 100;
      fixed.push({ name: spec.name, value: spec.quantized ? Math.round(x) : x });
    } else if (spec.quantized && spec.items?.length) {
      const i = spec.items.indexOf(v.text);
      if (i < 0) errors.push(`${label}: "${name}" has no item "${v.text}" (closest: ${closest(v.text, spec.items).join(", ")})`);
      else fixed.push({ name: spec.name, value: spec.min + i });
    } else if (!parseDisplay(v.text)) {
      errors.push(`${label}: "${name}" is a continuous control; "${v.text}" is not a display value (a number and unit as Live shows it, like "320 Hz"), "NN%" or a number`);
    } else display.push({ name: spec.name, spec, text: v.text });
  }
  return { fixed, display, errors };
}

/**
 * Offline check of one recipe against catalog/params: the instrument and every fx step. Devices with
 * no params file are listed as unchecked, never passed or failed. An fx id with no catalog entry is
 * an error (able patch could not load it).
 */
export function checkRecipe(r: Recipe, params: (id: string) => ParamsFile | undefined = loadParams): { errors: string[]; unchecked: string[] } {
  const errors: string[] = [];
  const unchecked: string[] = [];
  let index: Record<string, unknown> | undefined;
  try {
    index = loadIndex();
  } catch {
    index = undefined;
  }
  const one = (label: string, id: string, values: Record<string, RawValue>) => {
    const pf = params(id);
    if (!pf) return void unchecked.push(id);
    errors.push(...planValues(label, pf.params, values).errors);
  };
  one(r.device, PATCH_DEVICES[r.device], r.params);
  r.fx.forEach((s, i) => {
    if (index && !Object.hasOwn(index, s.device)) return void errors.push(`fx[${i}]: no catalog entry "${s.device}" (closest: ${closest(s.device, Object.keys(index)).join(", ")})`);
    one(`fx[${i}] ${s.device}`, s.device, s.params);
  });
  return { errors, unchecked: [...new Set(unchecked)] };
}

// ---- display strings -> values, through Live's str_for_value

export interface DisplayTarget {
  key: string; // caller's handle (e.g. the param id)
  name: string;
  min: number;
  max: number;
  quantized: boolean;
  text: string;
}
/** What the device shows at each value, in order; an Error where Live refused the call. */
export type Probe = (asks: { key: string; value: number }[]) => Promise<(string | Error)[]>;

/**
 * Find, for each target, the value whose display reads as the target. A k-ary search: each round asks
 * Live for `points`+1 displays across the current interval of EVERY target in one probe call (one
 * batch), keeps the bracket the target falls in, and narrows. Assumes the display is monotonic in the
 * value (true for frequency, time, gain, percent knobs) and refuses when it is not. Exact text matches
 * win; otherwise the closest display found is used and reported as `shown`.
 */
export async function resolveDisplays(targets: DisplayTarget[], probe: Probe, opts: { points?: number; rounds?: number } = {}): Promise<{ resolved: Map<string, { value: number; shown: string }>; errors: string[] }> {
  const K = opts.points ?? 16;
  const R = opts.rounds ?? 6;
  const resolved = new Map<string, { value: number; shown: string }>();
  const errors: string[] = [];
  interface St { t: DisplayTarget; goal: { n: number; unit: string }; lo: number; hi: number; best?: { value: number; shown: string; d: number }; done: boolean; failed: boolean }
  const states: St[] = [];
  const fail = (s: St, msg: string) => {
    errors.push(msg);
    s.done = s.failed = true;
  };
  for (const t of targets) {
    const goal = parseDisplay(t.text);
    if (!goal) errors.push(`"${t.name}": "${t.text}" is not a display value`);
    else states.push({ t, goal, lo: t.min, hi: t.max, done: false, failed: false });
  }
  // a switch-like param (quantized, no item names) is searched on whole steps only
  const grid = (s: St) => Array.from({ length: K + 1 }, (_, i) => (i === K ? s.hi : s.lo + ((s.hi - s.lo) * i) / K)).map((x) => (s.t.quantized ? Math.round(x) : x));
  for (let round = 0; round < R && states.some((s) => !s.done); round++) {
    const active = states.filter((s) => !s.done);
    const xs = active.map(grid);
    const answers = await probe(active.flatMap((s, j) => xs[j].map((value) => ({ key: s.t.key, value }))));
    let at = 0;
    for (const [j, s] of active.entries()) {
      const shown = answers.slice(at, at + K + 1);
      at += K + 1;
      const refused = shown.find((x): x is Error => x instanceof Error);
      if (refused) {
        fail(s, `"${s.t.name}": Live did not answer str_for_value (${refused.message}). Display values need it - write "${s.t.name}" as NN% or a raw number instead`);
        continue;
      }
      const strs = shown.map(String);
      const vals = strs.map((x) => {
        const d = parseDisplay(x);
        return d && d.unit === s.goal.unit ? d.n : null;
      });
      // the closest display so far; an exact text match ends the search
      for (let i = 0; i <= K; i++) {
        const v = vals[i];
        if (v === null) continue;
        const exact = sameText(strs[i], s.t.text);
        const d = exact ? -1 : Math.abs(v - s.goal.n);
        if (!s.best || d < s.best.d) s.best = { value: xs[j][i], shown: strs[i], d };
        if (exact) break;
      }
      if (s.best?.d === -1) {
        s.done = true;
        continue;
      }
      if (round === 0) {
        const known = vals.filter((v): v is number => v !== null);
        const range = `${strs[0]} .. ${strs[K]}`;
        if (known.length < 2) {
          fail(s, `"${s.t.name}" shows ${range}; "${s.t.text}" is not in those units`);
          continue;
        }
        const dir = Math.sign(known[known.length - 1] - known[0]);
        const mono = known.every((v, k) => k === 0 || v === known[k - 1] || (v - known[k - 1]) * dir >= 0); // equal neighbours ("-inf dB" twice) are fine
        if (!dir || !mono) {
          fail(s, `"${s.t.name}" does not move one way across its range (${range}); write it as NN% or a raw number`);
          continue;
        }
        const lo = Math.min(known[0], known[known.length - 1]);
        const hi = Math.max(known[0], known[known.length - 1]);
        if (s.goal.n < lo - Math.abs(lo) * 1e-6 || s.goal.n > hi + Math.abs(hi) * 1e-6) {
          fail(s, `"${s.t.name}": "${s.t.text}" is outside what it shows (${range})`);
          continue;
        }
      }
      // narrow to the bracket holding the goal
      let next: [number, number] | undefined;
      for (let i = 0; i < K && !next; i++) {
        const a = vals[i];
        const b = vals[i + 1];
        if (a !== null && b !== null && (a - s.goal.n) * (b - s.goal.n) <= 0) next = [xs[j][i], xs[j][i + 1]];
      }
      const enough = s.t.quantized ? 1 : (s.t.max - s.t.min) * 1e-9;
      if (!next || next[1] - next[0] <= enough) s.done = true;
      else [s.lo, s.hi] = next;
    }
  }
  for (const s of states) if (s.best && !s.failed) resolved.set(s.t.key, { value: s.best.value, shown: s.best.shown });
  return { resolved, errors };
}
