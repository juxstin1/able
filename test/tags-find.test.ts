// Sound search: Ableton's XMP tags joined onto the browser cache (lib/tags.ts), and `able find` /
// `able tags` on top (lib/cli/find.ts). Both read and write fixed files under out/, so this runs in a
// sandbox with a fixture browser cache and fixture XMP sidecars.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import YAML from "yaml";
import { makeSandbox } from "./helpers/sandbox.js";
import type { BrowserRow } from "../lib/browser.js";

const row = (root: string, path: string[], uri: string, extra: Partial<BrowserRow> = {}): BrowserRow => ({ root, path, name: path[path.length - 1], uri, loadable: true, device: false, ...extra });
const ROWS: BrowserRow[] = [
  row("sounds", ["Bass", "Dark Sub.adv"], "query:Synths#FileId_100"),
  row("sounds", ["Pad", "Dark Pad.adv"], "query:Synths#FileId_101"),
  row("sounds", ["Pad", "Favourites", "Dark Pad.adv"], "query:Synths#FileId_101"), // same file, second view
  row("drums", ["Hihats", "Closed Hat 1.wav"], "query:Drums#FileId_200"), // XMP lists it as .aif
  row("packs", ["Pack A", "Samples", "Kick 1.wav"], "query:Packs#FileId_300"),
  row("sounds", ["Keys", "Piano.adv"], "query:Synths#FileId_400"), // two XMP candidates, same score, different tags
  row("sounds", ["Keys", "Untagged.adv"], "query:Synths#FileId_500"), // no XMP at all
  row("sounds", ["Pad"], "query:Synths#Pad", { loadable: false }), // a folder
  row("audio_effects", ["Saturator"], "query:AudioFx#Saturator", { device: true }), // devices are never tagged
];
const item = (file: string, tags: string[]) => `<rdf:li rdf:parseType="Resource"><ablFR:filePath>${file}</ablFR:filePath>\n  <ablFR:keywords>\n   <rdf:Bag>${tags.map((t) => `<rdf:li>${t}</rdf:li>`).join("")}</rdf:Bag></ablFR:keywords></rdf:li>`;
const xmp = (...items: string[]) => `<x:xmpmeta><rdf:RDF><rdf:Description><ablFR:items><rdf:Bag>${items.join("\n")}</rdf:Bag></ablFR:items></rdf:Description></rdf:RDF></x:xmpmeta>`;

const sb = makeSandbox();
test.after(() => sb.cleanup());
sb.write(
  "_live/core/Ableton Folder Info/core.xmp",
  xmp(
    item("Sounds/Bass/Dark Sub.adv", ["Character|Dark", "Sounds|Bass|Sub Bass"]),
    item("Sounds/Pad/Dark Pad.adv", ["Character|Dark", "Character|Warm", "Sounds|Pad"]),
    item("Samples\\Hihats\\Closed Hat 1.aif", ["Drums|Hihat|Closed Hihat"]),
    item("Sounds/Keys/Piano.adv", ["Sounds|Piano"]),
    item("Sounds/Keys/Piano.adv", ["Character|Rock &amp; Roll", "Sounds|Piano"]),
    item("Sounds/Empty.adv", []),
  ),
);
sb.write("_live/packs/Pack A/Ableton Folder Info/a.xmp", xmp(item("Samples/Kick 1.wav", ["Drums|Kick"])));
sb.write("_live/packs/Pack B/Ableton Folder Info/b.xmp", xmp(item("Samples/Kick 1.wav", ["Drums|Kick", "Character|Punchy"])));
sb.write("catalog/index.yaml", YAML.stringify({ saturator: { path: "effects/saturator.yaml", id: "saturator", kind: "effect", format: "native", name: "Saturator", tags: ["warm", "drive"], good_for: "" } }));

const tags = await sb.import<typeof import("../lib/tags.js")>("lib/tags.ts");
const { find: findCmd, tags: tagsCmd } = await sb.import<typeof import("../lib/cli/find.js")>("lib/cli/find.ts");
const ctx = { cwd: sb.dir, stdin: null, log() {}, live: async () => assert.fail("find must not touch Live"), exec: async () => null };
const find = (...a: string[]) => findCmd.run(a, ctx as any) as Promise<any>;

test("parseXmp: entities decoded, backslashes normalised, untagged items skipped", () => {
  const items = tags.parseXmp(xmp(item("A\\B &amp; C.wav", ["Character|Rock &amp; Roll", " Drums|Kick ", "x&#233;&#x41;"]), item("Empty.wav", [])), "Pack");
  assert.deepEqual(items, [{ file: "A/B & C.wav", pack: "Pack", tags: ["Character|Rock & Roll", "Drums|Kick", "xéA"] }]);
});

test("rowKey: the FileId when the uri has one, else the uri", () => {
  assert.equal(tags.rowKey(ROWS[0]), "FileId_100");
  assert.equal(tags.rowKey(ROWS[7]), "query:Synths#Pad");
});

test("buildTags joins XMP onto browser rows", () => {
  const t = tags.buildTags(ROWS);
  assert.equal(t.xmpFiles, 3);
  assert.equal(t.xmpItems, 7, "the empty item is skipped");
  assert.deepEqual(t.byFileId.FileId_100, ["Character|Dark", "Sounds|Bass|Sub Bass"]);
  assert.deepEqual(t.byFileId.FileId_101, ["Character|Dark", "Character|Warm", "Sounds|Pad"], "both views share one entry");
  assert.deepEqual(t.byFileId.FileId_200, ["Drums|Hihat|Closed Hihat"], ".wav row matches .aif XMP");
  assert.deepEqual(t.byFileId.FileId_300, ["Drums|Kick"], "the pack named in the row path wins over another pack");
  assert.deepEqual(t.byFileId.FileId_400, ["Character|Rock & Roll", "Sounds|Piano"], "a tie with different tags is merged");
  assert.equal(t.ambiguous, 1);
  assert.equal(t.unmatched, 1);
  assert.equal(t.byFileId.FileId_500, undefined);
  assert.ok(!("query:AudioFx#Saturator" in t.byFileId), "devices are not tagged");
});

test("buildTags vocab counts files per tag at every depth below the facet", () => {
  const { vocab } = tags.buildTags(ROWS);
  assert.deepEqual(vocab.Character, { Dark: 2, Warm: 1, "Rock & Roll": 1 });
  assert.deepEqual(vocab.Drums, { Hihat: 1, "Hihat|Closed Hihat": 1, Kick: 1 });
  assert.deepEqual(vocab.Sounds, { Bass: 1, "Bass|Sub Bass": 1, Pad: 1, Piano: 1 });
});

test("buildTags coverage per browser root", () => {
  const { coverage } = tags.buildTags(ROWS);
  assert.deepEqual(coverage.sounds, { rows: 6, loadable: 5, tagged: 4 });
  assert.deepEqual(coverage.audio_effects, { rows: 1, loadable: 1, tagged: 0 });
});

test("find: errors until the caches exist", async () => {
  await assert.rejects(find("dark"), /browser\.json - build it once with scripts\/browser-dump\.ts/);
  sb.write("out/browser.json", ROWS);
  await assert.rejects(find("--char", "dark"), /tags\.json - build it once with scripts\/tags-build\.ts/);
  await assert.rejects(tagsCmd.run([], ctx as any), /tags\.json/);
  assert.equal(tags.loadTags(), null);
  tags.writeTags(tags.buildTags(ROWS));
  assert.ok(tags.loadTags());
});

test("find: tag hits rank first and shared FileIds collapse", async () => {
  const out = await find("dark");
  assert.deepEqual(out, ["sounds:Bass/Dark Sub.adv", "sounds:Pad/Dark Pad.adv"]);
  const all = await find("dark", "--all");
  assert.equal(all.length, 3, "--all keeps every browser view");
  assert.deepEqual(await find("sub"), ["sounds:Bass/Dark Sub.adv"]);
  assert.deepEqual(await find("piano", "rock"), ["sounds:Keys/Piano.adv"], "terms can match tags or path");
});

test("find: --tag is a prefix match, --char is shorthand, filters combine", async () => {
  assert.deepEqual(await find("--tag", "Drums|Hihat"), ["drums:Hihats/Closed Hat 1.wav"]);
  assert.deepEqual(await find("--tag", "drums|hih"), [], "prefix by whole segments, not characters");
  assert.deepEqual((await find("--char", "dark,warm")).length, 1);
  assert.deepEqual(await find("--tag", "Character|Dark", "--tag", "Sounds|Pad"), ["sounds:Pad/Dark Pad.adv"]);
  assert.deepEqual(await find("kick", "--root", "packs"), ["packs:Pack A/Samples/Kick 1.wav"]);
  assert.deepEqual(await find("dark", "--cat", "BASS"), ["sounds:Bass/Dark Sub.adv"]);
  assert.deepEqual(await find("dark", "--limit", "1"), ["sounds:Bass/Dark Sub.adv"]);
  assert.deepEqual(await find("zzz"), []);
});

test("find --tags returns rows with their tags; --devices searches the catalog", async () => {
  assert.deepEqual(await find("sub", "--tags"), [{ row: "sounds:Bass/Dark Sub.adv", tags: ["Character|Dark", "Sounds|Bass|Sub Bass"] }]);
  const dev = await find("warm", "--devices");
  assert.deepEqual(dev.map((d: any) => d.id), ["saturator"]);
});

test("find reloads when browser.json changes on disk", async () => {
  sb.write("out/browser.json", [...ROWS, row("sounds", ["Bass", "Reese.adv"], "query:Synths#FileId_900")]);
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(sb.p("out", "browser.json"), later, later);
  assert.deepEqual(await find("reese"), ["sounds:Bass/Reese.adv"]);
});

test("tags: facets with file counts, then one facet's values", async () => {
  const facets = (await tagsCmd.run([], ctx as any)) as Record<string, string>;
  assert.deepEqual(Object.keys(facets), ["Character", "Sounds", "Drums"]);
  assert.equal(facets.Character, "3 files, 3 values");
  assert.deepEqual(await tagsCmd.run(["drums"], ctx as any), { Hihat: 1, "Hihat|Closed Hihat": 1, Kick: 1 });
  await assert.rejects(tagsCmd.run(["nope"], ctx as any), /no facet "nope" - have: Character/);
});
