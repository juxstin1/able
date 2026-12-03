// Ableton's own browser tags (Character|Dark, Drums|Hihat|Closed Hihat, ...), read from the XMP
// sidecars Live 12 keeps beside the Core Library, each Factory Pack and the User Library, then
// joined onto the browser cache (out/browser.json) so `able find` can search by what a sound IS.
//
// The join is the hard part: a browser row has a uri with a FileId and a name/path, an XMP item has
// a relative file path, and nothing links them. Every browser view of one file shares a FileId, so
// rows are grouped by FileId first, then candidates are XMP items with the same file name, scored by
// how many of the rows' folder segments appear in the XMP path (+ pack name match). A unique best
// score wins; a tie between candidates with different tags is counted as ambiguous and left untagged.
import fs from "node:fs";
import path from "node:path";
import { BROWSER_CACHE, type BrowserRow } from "./browser.js";
import { LIVE_CORE, FACTORY_PACKS, USER_LIBRARY, OUT } from "./paths.js";

export const TAGS_CACHE = path.join(OUT, "tags.json");

export interface XmpItem {
  file: string; // path relative to the library/pack root, forward slashes
  pack: string | null; // pack folder name; null for core and user library
  tags: string[];
}

export interface RootCoverage {
  rows: number;
  loadable: number;
  tagged: number; // loadable rows with tags
}

export interface TagsFile {
  built: string;
  xmpFiles: number;
  xmpItems: number;
  /** FileId (or the whole uri for rows without one) -> tags. */
  byFileId: Record<string, string[]>;
  /** facet -> "Value|Sub" -> number of tagged files carrying that tag or a deeper one under it. */
  vocab: Record<string, Record<string, number>>;
  unmatched: number; // loadable file keys with no XMP candidate at all
  ambiguous: number; // keys whose best candidates disagree on tags (tags are merged)
  coverage: Record<string, RootCoverage>;
  examples: { unmatched: string[]; ambiguous: string[] };
}

const unescape = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
    const l = e.toLowerCase();
    if (l === "amp") return "&";
    if (l === "lt") return "<";
    if (l === "gt") return ">";
    if (l === "quot") return '"';
    if (l === "apos") return "'";
    return String.fromCodePoint(l[1] === "x" ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10));
  });

const ITEM = /<ablFR:filePath>([^<]*)<\/ablFR:filePath>\s*<ablFR:keywords>\s*<rdf:Bag>([\s\S]*?)<\/rdf:Bag>/g;
const LI = /<rdf:li>([^<]*)<\/rdf:li>/g;

export function parseXmp(text: string, pack: string | null): XmpItem[] {
  const out: XmpItem[] = [];
  for (const m of text.matchAll(ITEM)) {
    const tags = [...m[2].matchAll(LI)].map((t) => unescape(t[1]).trim()).filter(Boolean);
    if (tags.length) out.push({ file: unescape(m[1]).replace(/\\/g, "/"), pack, tags });
  }
  return out;
}

function xmpIn(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith(".xmp")).map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

/** Every XMP file we know of, with the pack it belongs to. */
function xmpSources(): { file: string; pack: string | null }[] {
  const src: { file: string; pack: string | null }[] = [];
  for (const f of xmpIn(path.join(LIVE_CORE, "Ableton Folder Info"))) src.push({ file: f, pack: null });
  try {
    for (const d of fs.readdirSync(FACTORY_PACKS)) // follows the junction
      for (const f of xmpIn(path.join(FACTORY_PACKS, d, "Ableton Folder Info"))) src.push({ file: f, pack: d });
  } catch {
    /* no packs installed */
  }
  const walk = (dir: string, depth: number) => {
    for (const f of xmpIn(dir)) src.push({ file: f, pack: null });
    if (depth > 0)
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) walk(path.join(dir, e.name), depth - 1);
  };
  try {
    walk(path.join(USER_LIBRARY, "Ableton Folder Info"), 3);
  } catch {
    /* no user tags */
  }
  return src;
}

const fileIdOf = (uri: string) => /FileId_\d+/.exec(uri)?.[0];
// wav/aif/aiff/flac/mp3 are interchangeable: the browser can show a sample under a different extension than the XMP lists.
const fileKey = (n: string) => n.slice(n.lastIndexOf("/") + 1).toLowerCase().replace(/\.(wav|aif|aiff|flac|mp3)$/, ".audio");

export function buildTags(rows: BrowserRow[]): TagsFile {
  const sources = xmpSources();
  const byName = new Map<string, XmpItem[]>();
  let xmpItems = 0;
  for (const s of sources) {
    for (const it of parseXmp(fs.readFileSync(s.file, "utf8"), s.pack)) {
      xmpItems++;
      const k = fileKey(it.file);
      (byName.get(k) ?? byName.set(k, []).get(k)!).push(it);
    }
  }

  // Group loadable file rows (not devices) by key: FileId when the uri has one, else the uri.
  const groups = new Map<string, BrowserRow[]>();
  for (const r of rows) {
    if (!r.loadable || r.device) continue;
    const k = fileIdOf(r.uri) ?? r.uri;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
  }

  const byFileId: Record<string, string[]> = {};
  const examples = { unmatched: [] as string[], ambiguous: [] as string[] };
  let unmatched = 0;
  let ambiguous = 0;
  for (const [key, rs] of groups) {
    const cands = byName.get(fileKey(rs[0].name));
    if (!cands) {
      unmatched++;
      if (examples.unmatched.length < 6) examples.unmatched.push(`${rs[0].root}:${rs[0].path.join("/")}`);
      continue;
    }
    let best = -1;
    let top: XmpItem[] = [];
    for (const c of cands) {
      const segs = new Set(c.file.toLowerCase().split("/").slice(0, -1));
      let score = 0;
      for (const r of rs) {
        let s = r.path.slice(r.root === "packs" ? 1 : 0, -1).filter((x) => segs.has(x.toLowerCase())).length;
        if (r.root === "packs") s += c.pack && c.pack.toLowerCase() === r.path[0].toLowerCase() ? 3 : c.pack ? -5 : 0;
        score = Math.max(score, s);
      }
      if (score > best) {
        best = score;
        top = [c];
      } else if (score === best) top.push(c);
    }
    const sets = new Set(top.map((c) => [...c.tags].sort().join("\n")));
    if (sets.size > 1) {
      // Same file listed under two library paths with different tags. Counted, and merged (union) rather than dropped.
      ambiguous++;
      if (examples.ambiguous.length < 6) examples.ambiguous.push(`${rs[0].root}:${rs[0].path.join("/")} (${top.length} candidates)`);
      byFileId[key] = [...new Set(top.flatMap((c) => c.tags))].sort();
    } else byFileId[key] = top[0].tags;
  }

  const vocab: TagsFile["vocab"] = {};
  for (const tags of Object.values(byFileId)) {
    const seen = new Set<string>();
    for (const t of tags) {
      const parts = t.split("|");
      for (let i = 2; i <= parts.length; i++) seen.add(parts.slice(0, i).join("|"));
    }
    for (const t of seen) {
      const i = t.indexOf("|");
      const f = (vocab[t.slice(0, i)] ??= {});
      f[t.slice(i + 1)] = (f[t.slice(i + 1)] ?? 0) + 1;
    }
  }

  const coverage: TagsFile["coverage"] = {};
  for (const r of rows) {
    const c = (coverage[r.root] ??= { rows: 0, loadable: 0, tagged: 0 });
    c.rows++;
    if (r.loadable) {
      c.loadable++;
      if (byFileId[fileIdOf(r.uri) ?? r.uri]) c.tagged++;
    }
  }

  return { built: new Date().toISOString(), xmpFiles: sources.length, xmpItems, byFileId, vocab, unmatched, ambiguous, coverage, examples };
}

export function writeTags(t: TagsFile) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(TAGS_CACHE, JSON.stringify(t));
}

let cache: { mtime: number; tags: TagsFile } | null = null;
/** Cached by mtime like the browser cache. Returns null when tags-build has not run yet. */
export function loadTags(): TagsFile | null {
  let st: fs.Stats;
  try {
    st = fs.statSync(TAGS_CACHE);
  } catch {
    return null;
  }
  if (!cache || cache.mtime !== st.mtimeMs) cache = { mtime: st.mtimeMs, tags: JSON.parse(fs.readFileSync(TAGS_CACHE, "utf8")) };
  return cache.tags;
}

export const rowKey = (r: BrowserRow) => fileIdOf(r.uri) ?? r.uri;
export { BROWSER_CACHE };
