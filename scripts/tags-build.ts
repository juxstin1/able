// Rebuild out/tags.json: Ableton's own browser tags (XMP sidecars) joined onto out/browser.json.
// usage: tsx scripts/tags-build.ts
// Offline - no Live. Needs out/browser.json (scripts/browser-dump.ts). Prints coverage per root
// (loadable rows with tags), plus unmatched/ambiguous join counts with examples. Rerun after
// browser-dump or installing a pack. Then: `able find "dark pad"`, `able tags`.
import fs from "node:fs";
import { BROWSER_CACHE, type BrowserRow } from "../lib/browser.js";
import { buildTags, writeTags, TAGS_CACHE } from "../lib/tags.js";

const rows: BrowserRow[] = JSON.parse(fs.readFileSync(BROWSER_CACHE, "utf8"));
const t0 = Date.now();
const t = buildTags(rows);
writeTags(t);
let tagged = 0;
let loadable = 0;
for (const [root, c] of Object.entries(t.coverage)) {
  console.log(`${root.padEnd(14)} ${String(c.tagged).padStart(5)} / ${String(c.loadable).padStart(5)} loadable tagged`);
  tagged += c.tagged;
  loadable += c.loadable;
}
console.log(`${"TOTAL".padEnd(14)} ${String(tagged).padStart(5)} / ${String(loadable).padStart(5)} (${((100 * tagged) / loadable).toFixed(1)}%)`);
console.log(`xmp: ${t.xmpFiles} files, ${t.xmpItems} tagged items; ${Object.keys(t.byFileId).length} file keys tagged`);
console.log(`unmatched: ${t.unmatched} (no XMP item with that file name)`, t.examples.unmatched);
console.log(`ambiguous: ${t.ambiguous} (best candidates disagree on tags; tags merged)`, t.examples.ambiguous);
console.log(`wrote ${TAGS_CACHE} in ${Date.now() - t0} ms`);
