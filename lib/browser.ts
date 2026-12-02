import fs from "node:fs";
import path from "node:path";
import type { Ableton } from "ableton-js";
import type { BrowserItem } from "ableton-js/ns/browser-item";
import type { Track } from "ableton-js/ns/track";
import { OUT } from "./paths.js";

const browser = (live: Ableton) => live.application.browser;

export interface BrowserRow {
  root: string; // instruments | audio_effects | midi_effects | drums | plugins | packs | user_library
  path: string[]; // names from the root down, e.g. ["Trap Drums by Sound Oracle", "Drum Racks", "Kit 1"]
  name: string;
  uri: string;
  loadable: boolean;
  device: boolean;
}

export const ROOTS = ["instruments", "sounds", "audio_effects", "midi_effects", "drums", "plugins", "packs", "user_library"] as const;
// Live reports is_folder=false on devices and packs that still have children, so expand by name instead.
// .alc/.ascl/.agr (clips, scales, grooves) never have children; expanding them was ~400 wasted round trips.
const LEAF = /\.(adg|adv|amxd|wav|aif|aiff|mp3|flac|als|mid|vst3|dll|alc|ascl|agr)$/i;
// Folder expansions in flight at once. Each is one request on Live's socket; more than this just queues.
const WALK_CONCURRENCY = 12;
export type Root = (typeof ROOTS)[number];
export const BROWSER_CACHE = path.join(OUT, "browser.json");

/** Walk one browser root breadth-first up to maxDepth. Each folder expansion is one round trip;
 *  a level's expansions run WALK_CONCURRENCY at a time. Rows come out in the same order as a
 *  one-at-a-time walk: level by level, each parent's children in Live's order. */
export async function walkRoot(live: Ableton, root: Root, maxDepth: number, onRow?: (r: BrowserRow) => void) {
  const rows: BrowserRow[] = [];
  const top = (await (browser(live) as any).get(root)) as BrowserItem[]; // "sounds" exists in Live 12 but not in ableton-js typings
  let level: { item: BrowserItem; path: string[] }[] = top.map((item) => ({ item, path: [] }));
  for (let depth = 0; level.length; depth++) {
    const parents: { item: BrowserItem; path: string[] }[] = [];
    for (const { item, path: p } of level) {
      const r = item.raw;
      const row: BrowserRow = { root, path: [...p, r.name], name: r.name, uri: r.uri, loadable: r.is_loadable, device: r.is_device };
      rows.push(row);
      onRow?.(row);
      if ((r.is_folder || !LEAF.test(r.name)) && depth < maxDepth) parents.push({ item, path: row.path });
    }
    const kids = new Array<BrowserItem[]>(parents.length);
    let next = 0;
    const worker = async () => {
      while (next < parents.length) {
        const i = next++;
        kids[i] = (await parents[i].item.get("children")) as BrowserItem[];
      }
    };
    await Promise.all(Array.from({ length: Math.min(WALK_CONCURRENCY, parents.length) }, worker));
    level = parents.flatMap((par, i) => kids[i].map((item) => ({ item, path: par.path })));
  }
  return rows;
}

export function readCache(): BrowserRow[] {
  return JSON.parse(fs.readFileSync(BROWSER_CACHE, "utf8"));
}

/** Re-find a live BrowserItem by walking the cached path (ids are per-session, paths are stable).
 *  Sibling names can repeat; `uri` (from the cache/catalog) picks between them at the leaf, and an
 *  ambiguous middle segment is tried in order until the rest of the path resolves. */
export async function findByPath(live: Ableton, root: Root, segs: string[], uri?: string): Promise<BrowserItem> {
  const top = (await (browser(live) as any).get(root)) as BrowserItem[];
  const descend = async (level: BrowserItem[], i: number): Promise<BrowserItem | undefined> => {
    const hits = level.filter((it) => it.raw.name === segs[i]); // by index: "Bass/Bass" must descend once, not stop at the first "Bass"
    if (i === segs.length - 1) return (uri && hits.find((it) => it.raw.uri === uri)) || hits[0];
    for (const h of hits) {
      const found = await descend((await h.get("children")) as BrowserItem[], i + 1);
      if (found) return found;
    }
    return undefined;
  };
  const item = await descend(top, 0);
  if (!item) throw new Error(`browser path not found: ${root}/${segs.join("/")}`);
  return item;
}

/** Select the track, then load the browser item onto it. */
export async function loadOnTrack(live: Ableton, track: Track, root: Root, segs: string[], uri?: string) {
  const item = await findByPath(live, root, segs, uri);
  if (!item.raw.is_loadable) throw new Error(`not loadable: ${segs.join("/")}`);
  await live.song.view.set("selected_track", track.raw.id);
  await browser(live).loadItem(item);
  return item.raw.uri;
}

/** loadOnTrack, then wait (bounded) for the new device to show up in track.devices. Live applies a load a
 *  beat after loadItem resolves, so an immediate read is empty or stale. Spots the new device by id, so
 *  loading an instrument that replaces another still counts. Throws if nothing new appears in ~3s. */
export async function loadAndConfirm(live: Ableton, track: Track, root: Root, segs: string[], uri?: string) {
  const ids = async () => (await track.get("devices")).map((d) => d.raw.id);
  const before = new Set(await ids());
  await loadOnTrack(live, track, root, segs, uri);
  for (let i = 0; i < 20; i++) {
    const devices = await track.get("devices");
    const fresh = devices.filter((d) => !before.has(d.raw.id));
    if (fresh.length) return (await fresh[fresh.length - 1].get("name")) as string;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`loaded ${root}/${segs.join("/")} but no new device appeared in track.devices after 3s`);
}
