// `able find` - search sounds without paying tsx startup per query. The browser cache (~5 MB,
// 22k rows) and the catalog index are parsed once and kept in the daemon, reloaded only when the
// file on disk changes (browser-dump, catalog-scan). Same scoring as scripts/browser-find.ts.
import fs from "node:fs";
import { BROWSER_CACHE, type BrowserRow } from "../browser.js";
import { find as catalogFind } from "../catalog.js";
import { parseArgs, str, num } from "./args.js";
import type { Command } from "./types.js";

let cache: { mtime: number; rows: BrowserRow[] } | null = null;
function browserRows(): BrowserRow[] {
  let st: fs.Stats;
  try {
    st = fs.statSync(BROWSER_CACHE);
  } catch {
    throw new Error(`no ${BROWSER_CACHE} - build it once with scripts/browser-dump.ts (needs Live)`);
  }
  if (!cache || cache.mtime !== st.mtimeMs) cache = { mtime: st.mtimeMs, rows: JSON.parse(fs.readFileSync(BROWSER_CACHE, "utf8")) };
  return cache.rows;
}

export const find: Command = {
  summary: "search sounds: presets/kits/samples from the browser cache, or devices from the catalog",
  usage: 'able find "808 pure" [--root sounds|instruments|drums|packs|...] [--cat Bass] [--limit 25]\n       able find "warm bass" --devices [--kind instrument|effect|midi-effect|pack]',
  help: "Preset rows come back as root:Seg/Seg - pass one straight to `able load <row> --track X`.\n--devices searches catalog/ (tags, good_for) and returns catalog ids, also loadable by `able load`.",
  async run(args) {
    const p = parseArgs(args, ["devices"]);
    const terms = p.pos.join(" ").toLowerCase().split(/\s+/).filter(Boolean);
    const limit = num(p, "limit", 25)!;
    if (p.flags.devices) {
      const kind = str(p, "kind") as Parameters<typeof catalogFind>[1];
      return catalogFind(terms.join(" "), kind).slice(0, limit);
    }
    const root = str(p, "root");
    const cat = str(p, "cat")?.toLowerCase();
    return browserRows()
      .filter((r) => r.loadable && (!root || r.root === root) && (!cat || r.path.some((s) => s.toLowerCase() === cat)))
      .map((r) => {
        const hay = r.path.join(" ").toLowerCase();
        const name = r.name.toLowerCase();
        return { r, score: terms.filter((t) => hay.includes(t)).length + (terms.every((t) => name.includes(t)) ? 1 : 0) };
      })
      .filter((x) => terms.length === 0 || x.score > 0)
      .sort((a, b) => b.score - a.score || a.r.path.length - b.r.path.length)
      .slice(0, limit)
      .map(({ r }) => `${r.root}:${r.path.join("/")}`);
  },
};
