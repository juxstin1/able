import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { KIND_DIR, stub, loadIndex, type Entry } from "../lib/catalog.js";
import { ROOTS } from "../lib/browser.js";
import { makeSandbox, REPO } from "./helpers/sandbox.js";

// Fixture catalog for search and load-path parsing. Set up before any test() is registered: with
// top-level awaits after a test, node:test can run the file's after() hook before the later tests.

const sb = makeSandbox();
test.after(() => sb.cleanup());
const idx = {
  "warm-sat": { path: "effects/warm-sat.yaml", id: "warm-sat", kind: "effect", format: "native", name: "Warm Saturator", tags: ["saturation", "warm"], good_for: "bass grit" },
  analog: { path: "instruments/analog.yaml", id: "analog", kind: "instrument", format: "native", name: "Analog", tags: ["bass", "warm", "synth"], good_for: "warm basses" },
  ghost: { path: "effects/ghost.yaml", id: "ghost", kind: "effect", format: "vst3", name: "Ghost", tags: [], good_for: "" },
};
sb.write("catalog/index.yaml", YAML.stringify(idx));
sb.write("catalog/instruments/analog.yaml", YAML.stringify({ id: "analog", kind: "instrument", load: { root: "instruments", path: ["Analog"], uri: "query:Synths#Analog" } }));
sb.write("catalog/effects/ghost.yaml", YAML.stringify({ id: "ghost", kind: "effect" }));
const cat = await sb.import<typeof import("../lib/catalog.js")>("lib/catalog.ts");
const tracks = await sb.import<typeof import("../lib/cli/tracks.js")>("lib/cli/tracks.ts");


// ---- the real, checked-in catalog (read only)

test("catalog/index.yaml and the entry files agree", () => {
  const idx = loadIndex();
  const ids = Object.keys(idx);
  assert.ok(ids.length > 100, `only ${ids.length} entries`);
  for (const [id, e] of Object.entries(idx)) {
    assert.equal(e.id, id, `index key ${id} vs id ${e.id}`);
    const file = path.join(REPO, "catalog", e.path);
    assert.ok(fs.existsSync(file), `${id}: missing ${e.path}`);
    assert.equal(e.path.split("/")[0], KIND_DIR[e.kind], `${id}: ${e.kind} filed under ${e.path}`);
    const entry = YAML.parse(fs.readFileSync(file, "utf8")) as Entry & { load?: { root: string; path: string[] } };
    assert.equal(entry.id, id, `${e.path} says id ${entry.id}`);
    if (entry.load) {
      assert.ok((ROOTS as readonly string[]).includes(entry.load.root), `${id}: load.root ${entry.load.root}`);
      assert.ok(Array.isArray(entry.load.path) && entry.load.path.length > 0, `${id}: load.path`);
    }
  }
});

test("every entry file on disk is in the index", () => {
  const indexed = new Set(Object.values(loadIndex()).map((e) => e.path));
  for (const dir of Object.values(KIND_DIR))
    for (const f of fs.readdirSync(path.join(REPO, "catalog", dir))) if (f.endsWith(".yaml")) assert.ok(indexed.has(`${dir}/${f}`), `${dir}/${f} not in index.yaml`);
});

test("stub fills empty fields and keeps what it is given", () => {
  const s = stub({ id: "x", kind: "effect", format: "vst3", name: "X", tags: ["a"] });
  assert.deepEqual(s, { id: "x", kind: "effect", format: "vst3", name: "X", tags: ["a"], good_for: "", avoid: "", key_params: [], presets: [], notes: "" });
});

test("find: more matching terms rank first, kind filters, misses drop out", () => {
  assert.deepEqual(cat.find("warm synth").map((e) => e.id), ["analog", "warm-sat"]);
  assert.deepEqual(cat.find("warm", "effect").map((e) => e.id), ["warm-sat"]);
  assert.deepEqual(cat.find("WARM grit").map((e) => e.id)[0], "warm-sat", "case-insensitive, good_for counts");
  assert.deepEqual(cat.find("nothing-like-this"), []);
  assert.deepEqual(Object.keys(cat.find("analog")[0]).sort(), ["format", "good_for", "id", "kind", "name", "tags"]);
});

test("loadEntry reads the entry file, unknown ids throw", () => {
  assert.equal((cat.loadEntry("analog") as any).load.root, "instruments");
  assert.throws(() => cat.loadEntry("nope"), /no catalog entry "nope"/);
});

test("parseLoad: browser rows split on the first colon only", () => {
  assert.deepEqual(tracks.parseLoad("sounds:Bass/Dark Sub.adv"), { root: "sounds", segs: ["Bass", "Dark Sub.adv"] });
  assert.deepEqual(tracks.parseLoad("packs:Pack A/Kits/Kit 1: Dusty.adg"), { root: "packs", segs: ["Pack A", "Kits", "Kit 1: Dusty.adg"] });
  assert.throws(() => tracks.parseLoad("sound:Bass/x"), /unknown root "sound"; roots are instruments, sounds/);
});

test("parseLoad: catalog ids carry their own load path", () => {
  assert.deepEqual(tracks.parseLoad("analog"), { root: "instruments", segs: ["Analog"], uri: "query:Synths#Analog" });
  assert.throws(() => tracks.parseLoad("ghost"), /has no load path yet/);
  assert.throws(() => tracks.parseLoad("nope"), /no catalog entry/);
});
