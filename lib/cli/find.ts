// `able find` - search sounds without paying tsx startup per query. The browser cache (~5 MB,
// 22k rows) and the catalog index are parsed once and kept in the daemon, reloaded only when the
// file on disk changes (browser-dump, catalog-scan). Tags (out/tags.json, scripts/tags-build.ts) are
// Ableton's own Character|Dark / Drums|Hihat|Closed Hihat metadata and outrank plain name hits.
import fs from "node:fs";
import { BROWSER_CACHE, type BrowserRow } from "../browser.js";
import { find as catalogFind } from "../catalog.js";
import { loadTags, rowKey, TAGS_CACHE } from "../tags.js";
import { parseArgs, str, num } from "./args.js";
import type { Command } from "./types.js";

interface Item {
  r: BrowserRow;
  hay: string; // lowercase path
  name: string;
  tags: string[];
  tagsLc: string[];
  key: string;
}
let cache: { mtime: number; tmtime: number; items: Item[] } | null = null;
function items(): Item[] {
  let st: fs.Stats;
  try {
    st = fs.statSync(BROWSER_CACHE);
  } catch {
    throw new Error(`no ${BROWSER_CACHE} - build it once with scripts/browser-dump.ts (needs Live)`);
  }
  let tm = 0;
  try {
    tm = fs.statSync(TAGS_CACHE).mtimeMs;
  } catch {
    /* no tags yet */
  }
  if (!cache || cache.mtime !== st.mtimeMs || cache.tmtime !== tm) {
    const rows: BrowserRow[] = JSON.parse(fs.readFileSync(BROWSER_CACHE, "utf8"));
    const by = loadTags()?.byFileId ?? {};
    cache = {
      mtime: st.mtimeMs,
      tmtime: tm,
      items: rows
        .filter((r) => r.loadable)
        .map((r) => {
          const key = rowKey(r);
          const tags = by[key] ?? [];
          return { r, hay: r.path.join(" ").toLowerCase(), name: r.name.toLowerCase(), tags, tagsLc: tags.map((t) => t.toLowerCase()), key };
        }),
    };
  }
  return cache.items;
}

const ROOT_RANK: Record<string, number> = { sounds: 0, drums: 0 };

export const find: Command = {
  summary: "search sounds by name and Ableton's own tags (Character|Dark, Drums|Hihat...), or devices from the catalog",
  usage:
    'able find "dark pad" [--root sounds|instruments|drums|packs|...] [--cat Bass] [--limit 25]\n' +
    '       able find "kick" --char punchy,dark | --tag "Drums|Hihat" [--tag "Character|Dark"] [--tags] [--all]\n' +
    '       able find "warm bass" --devices [--kind instrument|effect|midi-effect|pack]',
  help:
    "Preset rows come back as root:Seg/Seg - pass one straight to `able load <row> --track X`.\n" +
    "Query terms match tags (any level, case-insensitive) as well as name/path; tag hits rank first.\n" +
    "--tag FACET|PATH (repeatable or comma-separated, all must match, prefix match: Drums|Hihat covers Closed Hihat).\n" +
    "--char a,b is shorthand for --tag Character|a,Character|b. --tags returns [{row, tags}] instead of plain rows.\n" +
    "Rows that are the same file in several browser views (shared FileId) collapse to one unless --all. `able tags` lists the vocabulary.\n" +
    "--devices searches catalog/ (tags, good_for) and returns catalog ids, also loadable by `able load`.",
  async run(args) {
    const p = parseArgs(args, ["devices", "tags", "all"]);
    const terms = p.pos.join(" ").toLowerCase().split(/\s+/).filter(Boolean);
    const limit = num(p, "limit", 25)!;
    if (p.flags.devices) {
      const kind = str(p, "kind") as Parameters<typeof catalogFind>[1];
      return catalogFind(terms.join(" "), kind).slice(0, limit);
    }
    const root = str(p, "root");
    const cat = str(p, "cat")?.toLowerCase();
    const split = (xs: string[] = []) => xs.flatMap((x) => x.split(",")).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const want = [...split(p.all.tag), ...split(p.all.char).map((c) => `character|${c}`)];
    if (want.length && !loadTags()) throw new Error(`no ${TAGS_CACHE} - build it once with scripts/tags-build.ts (offline)`);
    const hasTag = (it: Item, w: string) => it.tagsLc.some((t) => t === w || t.startsWith(w + "|"));

    const scored = items()
      .filter((it) => (!root || it.r.root === root) && (!cat || it.r.path.some((s) => s.toLowerCase() === cat)) && want.every((w) => hasTag(it, w)))
      .map((it) => {
        let score = 0;
        let hit = 0;
        for (const t of terms) {
          const tagHit = it.tagsLc.some((x) => x.includes(t));
          const pathHit = it.hay.includes(t);
          if (tagHit || pathHit) hit++;
          score += (tagHit ? 3 : 0) + (pathHit ? 1 : 0);
        }
        if (terms.length && hit === terms.length) score += 100; // every term matched somewhere
        if (terms.every((t) => it.name.includes(t))) score += 1;
        return { it, score, hit };
      })
      .filter((x) => terms.length === 0 || x.hit > 0)
      .sort((a, b) => b.score - a.score || (ROOT_RANK[a.it.r.root] ?? 1) - (ROOT_RANK[b.it.r.root] ?? 1) || a.it.r.path.length - b.it.r.path.length);

    const seen = new Set<string>();
    const out: Item[] = [];
    for (const { it } of scored) {
      if (!p.flags.all && it.key.startsWith("FileId_")) {
        if (seen.has(it.key)) continue;
        seen.add(it.key);
      }
      out.push(it);
      if (out.length >= limit) break;
    }
    const row = (it: Item) => `${it.r.root}:${it.r.path.join("/")}`;
    return p.flags.tags ? out.map((it) => ({ row: row(it), tags: it.tags })) : out.map(row);
  },
};

export const tags: Command = {
  summary: "the tag vocabulary with counts: what you can search `find` by",
  usage: "able tags [facet] [--limit 60]",
  help: "No argument: the facets (Character, Drums, Sounds, Genres, ...) with how many tagged files each covers.\nWith a facet: its values, nested as Value|Sub, most common first. Counts are files (one per FileId).\nUse them as `find --tag \"Facet|Value\"`.",
  async run(args) {
    const p = parseArgs(args);
    const t = loadTags();
    if (!t) throw new Error(`no ${TAGS_CACHE} - build it once with scripts/tags-build.ts (offline)`);
    const facet = p.pos.join(" ").toLowerCase();
    if (!facet) {
      const files: Record<string, number> = {};
      for (const tg of Object.values(t.byFileId)) for (const f of new Set(tg.map((x) => x.split("|")[0]))) files[f] = (files[f] ?? 0) + 1;
      return Object.fromEntries(Object.entries(files).sort((a, b) => b[1] - a[1]).map(([f, n]) => [f, `${n} files, ${Object.keys(t.vocab[f] ?? {}).length} values`]));
    }
    const f = Object.keys(t.vocab).find((k) => k.toLowerCase() === facet);
    if (!f) throw new Error(`no facet "${facet}" - have: ${Object.keys(t.vocab).join(", ")}`);
    return Object.fromEntries(Object.entries(t.vocab[f]).sort((a, b) => b[1] - a[1]).slice(0, num(p, "limit", 60)!));
  },
};
