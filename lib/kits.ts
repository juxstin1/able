// Read Drum Rack presets (.adg = gzipped XML) straight off disk to learn which pad holds what.
// Live stores ReceivingNote as 128 - midi note.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { FACTORY_PACKS, LIVE_CORE, USER_LIBRARY, OUT } from "./paths.js";
import { DRUM } from "./midi.js";

export type Pads = Record<keyof typeof DRUM, number>;
const CACHE = path.join(OUT, "kits.json");
const DUPES = path.join(OUT, "kits-dupes.json");
let scannedThisRun = false; // a rescan walks the whole disk; once per process is enough

/** Walk every kit folder. Returns name -> first path found, and name -> every path for names that occur more than once. */
function scanKits(): { map: Record<string, string>; dupes: Record<string, string[]> } {
  const all: Record<string, string[]> = {};
  const walk = (dir: string, depth: number) => {
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 6 && !/^(Samples|Ableton (Folder|Project) Info)$/.test(e.name)) walk(p, depth + 1);
      } else if (/\.adg$/i.test(e.name)) (all[e.name] ??= []).push(p);
    }
  };
  walk(path.join(LIVE_CORE, "Drum Racks"), 0);
  walk(path.join(LIVE_CORE, "Racks", "Drum Racks"), 0);
  walk(FACTORY_PACKS, 0);
  walk(path.join(USER_LIBRARY, "Presets"), 0);
  const map: Record<string, string> = {};
  const dupes: Record<string, string[]> = {};
  for (const [name, paths] of Object.entries(all)) {
    map[name] = paths[0]; // Core before packs before user presets, as before
    if (paths.length > 1) dupes[name] = paths;
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(map, null, 1));
  fs.writeFileSync(DUPES, JSON.stringify(dupes, null, 1));
  scannedThisRun = true;
  return { map, dupes };
}

/** name -> absolute path (first match), cached in out/kits.json. */
export function kitFiles(refresh = false): Record<string, string> {
  // No dupes file means the cache predates collision tracking: rescan once so it exists.
  if (!refresh && fs.existsSync(CACHE) && fs.existsSync(DUPES)) return JSON.parse(fs.readFileSync(CACHE, "utf8"));
  return scanKits().map;
}

/** Names that exist as more than one file (Core and a pack, say), with every path. */
export function kitDupes(): Record<string, string[]> {
  if (!fs.existsSync(DUPES)) scanKits();
  return JSON.parse(fs.readFileSync(DUPES, "utf8"));
}

/** [{note, name}] for every pad in the kit. */
export function kitPads(file: string): { note: number; name: string }[] {
  const xml = zlib.gunzipSync(fs.readFileSync(file)).toString("utf8");
  const out: { note: number; name: string }[] = [];
  for (const m of xml.matchAll(/<DrumBranchPreset[^>]*>([\s\S]*?)<\/DrumBranchPreset>/g)) {
    const blk = m[1];
    const rn = /<ReceivingNote Value="(\d+)"/.exec(blk);
    const nm = /<(?:UserName|Name)[^>]*Value="([^"]{2,})"/.exec(blk);
    if (rn) out.push({ note: 128 - Number(rn[1]), name: nm?.[1] ?? "" });
  }
  return out.sort((a, b) => a.note - b.note);
}

const ROLE: [keyof typeof DRUM, RegExp][] = [
  ["kick", /kick|bd\b|bass ?drum|808 ?(?!.*(hat|snare|clap))/i],
  ["snare", /snare|sd\b/i],
  ["clap", /clap/i],
  ["ohat", /open|oh\b|hat.*open/i],
  ["chat", /closed|hihat|hi-?hat|hat|ch\b/i],
  ["ride", /ride/i],
  ["crash", /crash|cymbal/i],
  ["rim", /rim|stick/i],
  ["tom", /tom/i],
  ["perc", /perc|shaker|tamb|conga|bongo|cowbell|block/i],
];

/** Resolve a kit name (or a full .adg path) to a file. A missing file or an unknown name triggers one rescan per process. */
function resolveKit(kit: string): string | undefined {
  if (/[\\/]/.test(kit)) return fs.existsSync(kit) ? kit : undefined; // full path: no lookup, pick the exact file
  let file: string | undefined = kitFiles()[kit];
  if (file && !fs.existsSync(file) && !scannedThisRun) file = scanKits().map[kit]; // stale cache path
  else if (!file && !scannedThisRun) file = scanKits().map[kit]; // unknown name: look once, then give up
  return file && fs.existsSync(file) ? file : undefined;
}

/** Warn when a bare kit name maps to files with different pad layouts, since the first one wins. */
function warnIfAmbiguous(kit: string, file: string) {
  if (/[\\/]/.test(kit)) return;
  const paths = kitDupes()[kit];
  if (!paths) return;
  const layout = (f: string) => JSON.stringify(kitPads(f).map((p) => [p.note, p.name]));
  const mine = layout(file);
  const other = paths.filter((f) => f !== file && layout(f) !== mine);
  if (other.length)
    console.error(
      `kits: "${kit}" exists as ${paths.length} files with different pad layouts; using ${file}. Others: ${other.join("; ")}. Pass a full path to choose.`,
    );
}

/** Role -> note for a kit (name or full .adg path), falling back to the GM-style map for roles the kit lacks. */
export function padsFor(kitName: string): { pads: Pads; missing: string[]; file?: string } {
  const file = resolveKit(kitName);
  if (!file) return { pads: { ...DRUM }, missing: ["kit file not found; using GM map"] };
  warnIfAmbiguous(kitName, file);
  const pads = kitPads(file);
  const out = { ...DRUM } as Pads;
  const missing: string[] = [];
  const used = new Set<number>();
  for (const [role, re] of ROLE) {
    const hit = pads.find((p) => re.test(p.name) && !used.has(p.note));
    if (hit) {
      out[role] = hit.note;
      used.add(hit.note);
    } else missing.push(role);
  }
  // no open hat? use the ride as the offbeat voice; no ride either? second closed hat velocity does the job
  if (missing.includes("ohat") && !missing.includes("ride")) out.ohat = out.ride;
  return { pads: out, missing, file };
}
