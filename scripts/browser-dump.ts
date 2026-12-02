// Walk Live's browser, cache every item to out/browser.json, and write a `load` block
// (root + path + uri) into each catalog entry whose name matches a loadable item.
// usage: node_modules/.bin/tsx scripts/browser-dump.ts [maxDepth=3] [--roots sounds,instruments] [--cached]
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { withLive, print } from "../lib/live.js";
import { ROOTS, walkRoot, BROWSER_CACHE, type BrowserRow } from "../lib/browser.js";
import { loadIndex, type Entry } from "../lib/catalog.js";
import { CATALOG } from "../lib/paths.js";

// --cached: skip the walk and relink from out/browser.json
const cached = process.argv.includes("--cached");
const maxDepth = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 3);
const norm = (s: string) =>
  s.toLowerCase().replace(/\.(adg|adv|amxd|vst3|dll)$/i, "").replace(/[^a-z0-9]+/g, " ").trim();

// --roots sounds,instruments  : walk only these roots and merge them into the existing cache
const rootsI = process.argv.indexOf("--roots");
const rootsArg = rootsI >= 0 ? process.argv[rootsI + 1] : undefined;
if (rootsI >= 0 && (!rootsArg || rootsArg.startsWith("--"))) throw new Error(`--roots needs a comma list: ${ROOTS.join(", ")}`);
const only = (rootsArg ? rootsArg.split(",").map((r) => r.trim()) : [...ROOTS]) as (typeof ROOTS)[number][];
const badRoot = only.find((r) => !(ROOTS as readonly string[]).includes(r));
if (badRoot) throw new Error(`unknown root "${badRoot}"; roots are ${ROOTS.join(", ")}`);

let rows: BrowserRow[];
if (cached) {
  if (!fs.existsSync(BROWSER_CACHE)) throw new Error(`--cached needs ${BROWSER_CACHE}; run once without --cached (Live open) to build it`);
  rows = JSON.parse(fs.readFileSync(BROWSER_CACHE, "utf8"));
} else {
  const fresh = await withLive(async (live) => {
    const all: BrowserRow[] = [];
    for (const root of only) {
      const depth = root === "drums" ? 1 : root === "plugins" ? 2 : maxDepth;
      const before = all.length;
      await walkRoot(live, root, depth, (r) => all.push(r));
      console.error(`${root}: ${all.length - before} items`);
    }
    return all;
  });
  const old: BrowserRow[] = fs.existsSync(BROWSER_CACHE) ? JSON.parse(fs.readFileSync(BROWSER_CACHE, "utf8")) : [];
  rows = [...old.filter((r) => !(only as string[]).includes(r.root)), ...fresh];
  fs.mkdirSync(path.dirname(BROWSER_CACHE), { recursive: true });
  fs.writeFileSync(BROWSER_CACHE, JSON.stringify(rows, null, 1));
}

// Match catalog entries to a loadable browser item. Keys, best tier first:
//   0 exact name; 1 vendor-folder + name ("FabFilter" + "Pro-Q 4"); 2 name with a leading word dropped ("Nils' K1v" -> "K1v").
// An exact name must beat an alias: "Limiter" is not "Color Limiter" with its first word dropped.
// Within a tier, prefer the shallowest hit in a root matching the entry kind; packs match by folder name.
const byName = new Map<string, { r: BrowserRow; tier: number }[]>();
const put = (k: string, r: BrowserRow, tier: number) => {
  if (!k) return;
  if (!byName.has(k)) byName.set(k, []);
  const list = byName.get(k)!;
  const have = list.find((x) => x.r === r);
  if (!have) list.push({ r, tier });
  else have.tier = Math.min(have.tier, tier);
};
for (const r of rows) {
  const n = norm(r.name);
  put(n, r, 0);
  put(n.replace(/ /g, ""), r, 0); // "Speedrum Lite" vs "SpeedrumLite"
  const vendor = r.path.length >= 2 ? r.path[r.path.length - 2] : "";
  if (vendor && !/^vst3?$/i.test(vendor)) put(norm(`${vendor} ${r.name}`), r, 1);
  const words = n.split(" ");
  if (words.length > 1) put(words.slice(1).join(" "), r, 2);
}
const lookup = (name: string) => {
  const n = norm(name);
  return [...(byName.get(n) ?? []), ...(byName.get(n.replace(/ /g, "")) ?? [])];
};
const kindRoots: Record<string, string[]> = {
  instrument: ["instruments", "drums", "plugins"],
  effect: ["audio_effects", "plugins"],
  "midi-effect": ["midi_effects", "plugins"],
  pack: ["packs"],
};

let linked = 0;
const unmatched: string[] = [];
for (const row of Object.values(loadIndex())) {
  const file = path.join(CATALOG, row.path);
  const e: Entry & { load?: unknown } = YAML.parse(fs.readFileSync(file, "utf8"));
  const cands = lookup(e.name)
    .filter((c) => kindRoots[e.kind]?.includes(c.r.root))
    .filter((c) => e.kind === "pack" || c.r.loadable)
    .sort((a, b) => a.tier - b.tier || a.r.path.length - b.r.path.length);
  const hit = cands[0]?.r;
  if (!hit) {
    unmatched.push(e.id);
    continue;
  }
  e.load = { root: hit.root, path: hit.path, uri: hit.uri };
  fs.writeFileSync(file, YAML.stringify(e));
  linked++;
}
print({ items: rows.length, linked, unmatched });
