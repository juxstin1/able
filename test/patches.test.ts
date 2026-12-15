// Sound recipes (docs/specs/09): the strict loader, `able patches --check / --check-live`, `able patch`
// (all four value forms, all-or-nothing, the fx chain, the --force rules) and `able audition --vary patch`
// through `able verdict A keep` -> sound:<id>. Sandboxed (it writes catalog/params, catalog/patches,
// out/auditions and graph/verdicts.yaml) against fake Live. Fixtures: test/fixtures/patches/, copied in
// per test; never the real catalog/patches.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { makeSandbox, REPO } from "./helpers/sandbox.js";
import { FakeLive, FakeTrack, FakeClip, FakeDevice, FakeParam } from "./helpers/fake-live.js";

const sb = makeSandbox();
test.after(() => sb.cleanup());
const cli = await sb.import<typeof import("../lib/cli/index.js")>("lib/cli/index.ts");
const pt = await sb.import<typeof import("../lib/patches.js")>("lib/patches.ts");
const tc = await sb.import<typeof import("../lib/cli/taste.js")>("lib/cli/taste.ts");
const house = await sb.import<typeof import("../lib/cli/house.js")>("lib/cli/house.ts");
const { OWN_MARK } = await sb.import<typeof import("../lib/midi.js")>("lib/midi.ts");
const { writePart } = await sb.import<typeof import("../lib/phrase.js")>("lib/phrase.ts");

const FIX = path.join(REPO, "test", "fixtures", "patches");
const PATCHES = sb.p("catalog", "patches");

// The sandbox catalog: the entries the fixtures load (with browser paths) and the real Operator params file.
const entry = (id: string, kind: string, name: string, root: string) => ({ id, kind, format: "native", name, load: { root, path: [name] } });
const ENTRIES = [entry("drift", "instrument", "Drift", "instruments"), entry("operator", "instrument", "Operator", "instruments"), entry("meld", "instrument", "Meld", "instruments"), entry("saturator", "effect", "Saturator", "audio_effects")];
sb.write("catalog/index.yaml", YAML.stringify(Object.fromEntries(ENTRIES.map((e) => [e.id, { path: `${e.kind === "effect" ? "effects" : "instruments"}/${e.id}.yaml`, id: e.id, kind: e.kind, format: e.format, name: e.name }]))));
for (const e of ENTRIES) sb.write(`catalog/${e.kind === "effect" ? "effects" : "instruments"}/${e.id}.yaml`, YAML.stringify(e));
const OPERATOR = JSON.parse(fs.readFileSync(path.join(REPO, "catalog", "params", "operator.json"), "utf8"));
sb.write("catalog/params/operator.json", fs.readFileSync(path.join(REPO, "catalog", "params", "operator.json"), "utf8"));

/** Exactly these fixtures in the sandbox's catalog/patches, and no params file but Operator's (a --check-live run writes more). */
function usePatches(...ids: string[]) {
  for (const f of fs.readdirSync(sb.p("catalog", "params"))) if (f !== "operator.json") fs.rmSync(sb.p("catalog", "params", f));
  fs.rmSync(PATCHES, { recursive: true, force: true });
  fs.mkdirSync(PATCHES, { recursive: true });
  for (const id of ids) fs.copyFileSync(path.join(FIX, `${id}.yaml`), path.join(PATCHES, `${id}.yaml`));
}

function ctxFor(live: FakeLive | null) {
  const ctx: any = {
    cwd: sb.dir,
    stdin: null,
    log() {},
    liveCalls: 0,
    async live() {
      ctx.liveCalls++;
      if (!live) throw new Error("this command must not touch Live");
      return live;
    },
    async exec() {
      throw new Error("exec not wired here");
    },
  };
  return ctx;
}
const run = (live: FakeLive | null, argv: string[], ctx = ctxFor(live)): Promise<any> => cli.lookup(argv[0])!.run(argv.slice(1), ctx);

// A Drift whose LP Freq reads 20 Hz .. 20 kHz the way Live prints it, and a Saturator whose Drive reads -36..36 dB.
const hz = (f: number) => (f < 1000 ? `${f < 100 ? f.toFixed(1) : f.toFixed(0)} Hz` : `${(f / 1000).toFixed(2)} kHz`);
const driftParams = (display = true) => [
  new FakeParam("Device On", 1, 0, 1, { items: ["Off", "On"] }),
  new FakeParam("Osc 1 Shape", 0, 0, 3, { items: ["Sine", "Triangle", "Saw", "Square"] }),
  new FakeParam("LP Freq", 1, 0, 1, display ? { display: (v) => hz(20 * 1000 ** v) } : {}),
  new FakeParam("LP Reso", 0, 0, 1.25),
  new FakeParam("Glide Time", 0, 0, 1),
];
const saturator = () => new FakeDevice("Saturator", [new FakeParam("Device On", 1, 0, 1, { items: ["Off", "On"] }), new FakeParam("Drive", 0.5, 0, 1, { display: (v) => `${(v * 72 - 36).toFixed(1)} dB` })], "Saturator");
const operator = () => new FakeDevice("Operator", OPERATOR.params.map((p: any) => new FakeParam(p.name, p.min, p.min, p.max, p.items ? { items: p.items } : {})), "Operator");
function patchLive(tracks: FakeTrack[] = [], o: { display?: boolean } = {}) {
  const live = new FakeLive({ tracks });
  live.browserItems = { ...live.browserItems, instruments: ["Drift", "Operator", "Meld"], audio_effects: ["Saturator"] };
  live.makeDevice = (name) => (name === "Drift" ? new FakeDevice("Drift", driftParams(o.display ?? true), "Drift") : name === "Saturator" ? saturator() : name === "Operator" ? operator() : new FakeDevice(name));
  return live;
}
const param = (d: FakeDevice, name: string) => d.params.find((p) => p.raw.name === name)!.value;
const values = (t: FakeTrack) => t.devices.map((d) => d.params.map((p) => p.value));
const neverPlayed = (live: FakeLive) => !live.calls.includes("startPlaying") && live.scenes.every((s) => s.fired === 0);
const near = (a: number, b: number, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

// ---- loader

test("loader: a fixture parses into the four value forms; every bad field throws naming the file and the field", () => {
  const text = fs.readFileSync(path.join(FIX, "test-drift-bass.yaml"), "utf8");
  const file = path.join(PATCHES, "test-drift-bass.yaml");
  const r = pt.parseRecipe(text, file);
  assert.deepEqual([r.id, r.device, r.role, r.play.part, r.fx, r.names_checked, r.remarks], ["test-drift-bass", "Drift", "bass", "bass", [{ device: "saturator", params: { Drive: "6.0 dB" } }], false, "test fixture"]);
  assert.deepEqual(Object.values(r.params).map(pt.classify), [{ kind: "text", text: "Saw" }, { kind: "text", text: "320 Hz" }, { kind: "pct", pct: 30 }, { kind: "number", value: 0.12 }]);
  assert.deepEqual(pt.classify("35 %"), { kind: "text", text: "35 %" }, '"35 %" with a space is a display string, not NN%');
  assert.deepEqual([pt.parseDisplay("1.20 kHz"), pt.parseDisplay("1.5 s"), pt.parseDisplay("-inf dB"), pt.parseDisplay("35 %"), pt.parseDisplay("Saw")], [{ n: 1200, unit: "hz" }, { n: 1500, unit: "ms" }, { n: -Infinity, unit: "db" }, { n: 35, unit: "%" }, null]);

  const where = /^catalog\/patches\/test-drift-bass\.yaml: /;
  const bad = (edit: (s: string) => string, re: RegExp, f = file) => assert.throws(() => pt.parseRecipe(edit(text), f), (e: Error) => where.test(e.message) && re.test(e.message), re.source);
  bad((s) => s + "paramz: {}\n", /paramz: unknown field/);
  bad((s) => s.replace(/^remarks:.*$/m, ""), /remarks: missing/);
  assert.throws(() => pt.parseRecipe(text, path.join(PATCHES, "other.yaml")), /catalog\/patches\/other\.yaml: id: "test-drift-bass" must match the file name \(other\)/);
  bad((s) => s.replace("device: Drift", "device: Serum"), /device: must be one of Drift \| Meld \| Operator \| Wavetable, got "Serum"/);
  bad((s) => s.replace("device: Drift", "device: drift"), /device: write it as Live names it: "Drift"/);
  bad((s) => s.replace('"Glide Time": 0.12', '"Glide Time": true'), /params\."Glide Time": true is not a value here/);
  bad((s) => s.replace('"30%"', '"150%"'), /params\."LP Reso": "150%" is outside 0-100%/);
  bad((s) => s.replace("sources: [test-claim-1]", "sources: []"), /sources: needs at least 1 entry/);
  bad((s) => s.replace("role: bass", "role: wobble"), /role: must be one of sub \| bass/);
  bad((s) => s.replace("  part: bass", "  part: lead"), /play\.part: must be one of drums/);
  bad((s) => s.replace('{ device: saturator, params: { "Drive": "6.0 dB" } }', "{ device: saturator, gain: 1 }"), /fx\[0\]\.gain: unknown field/);
  bad((s) => s.replace('{ device: saturator, params: { "Drive": "6.0 dB" } }', '{ params: { "Drive": 1 } }'), /fx\[0\]\.device: must be a non-empty string/);
  bad((s) => s.replace(/^names_checked: false/m, 'names_checked: "no"'), /names_checked: must be true or false/);
  bad((s) => s.replace(/^params:\n(  .*\n)+/m, "params: {}\n"), /params: needs at least 1 parameter/);
  bad(() => "id: [unclosed\n", /not valid YAML/);

  // a broken file does not hide the rest
  usePatches("test-drift-sub");
  fs.writeFileSync(path.join(PATCHES, "test-broken.yaml"), "id: test-broken\n");
  const all = pt.loadRecipes();
  assert.deepEqual(all.recipes.map((x) => x.id), ["test-drift-sub"]);
  assert.match(all.invalid[0].error, /^catalog\/patches\/test-broken\.yaml: name: missing/);
});

// ---- able patches

test("patches: lists and filters; --check names the 3 closest for a typo (exit 1), reports a device with no params file as unchecked, never needs Live", async () => {
  usePatches("test-operator-typo", "test-operator-pluck", "test-meld-pad", "test-drift-sub");
  const ctx = ctxFor(null);
  const list = await run(null, ["patches"], ctx);
  assert.equal(list.count, 4);
  assert.deepEqual(list.patches.map((x: any) => x.id), ["test-drift-sub", "test-meld-pad", "test-operator-pluck", "test-operator-typo"]);
  assert.deepEqual((await run(null, ["patches", "--device", "operator"])).patches.map((x: any) => x.id), ["test-operator-pluck", "test-operator-typo"]);
  assert.deepEqual((await run(null, ["patches", "--role", "pad"])).patches.map((x: any) => x.id), ["test-meld-pad"]);
  assert.equal((await run(null, ["patches", "--artist", "nobody"])).count, 0);

  await assert.rejects(run(null, ["patches", "--check"], ctx), (e: Error) => {
    assert.match(e.message, /^patches --check: 1 recipe\(s\) fail:/);
    const m = /test-operator-typo \(catalog\/patches\/test-operator-typo\.yaml\):\n\s+Operator: unknown param "Filtr Freq" \(closest: ([^,)]+), ([^,)]+), ([^,)]+)\)/.exec(e.message);
    assert.ok(m, e.message);
    assert.equal(m![1], "Filter Freq");
    assert.match(e.message, /unchecked \(no catalog\/params file\): test-drift-sub \[drift\], test-meld-pad \[meld\]/);
    return true;
  });

  usePatches("test-operator-pluck", "test-meld-pad", "test-drift-sub");
  assert.deepEqual(await run(null, ["patches", "--check"], ctx), {
    checked: 3, ok: ["test-operator-pluck"], unchecked: [{ id: "test-drift-sub", devices: ["drift"] }, { id: "test-meld-pad", devices: ["meld"] }],
  });
  assert.equal(ctx.liveCalls, 0);

  assert.ok(!house.mayWrite(["patches"], null) && !house.mayWrite(["patches", "--check"], null), "listing and --check are read-only");
  assert.ok(house.mayWrite(["patches", "--check-live"], null), "--check-live loads devices: journaled");
});

test("patches --check-live: lab tracks made once, params dumped, names_checked flipped on that one line only", async () => {
  usePatches("test-drift-bass", "test-drift-sub", "test-operator-typo");
  const before = Object.fromEntries(["test-drift-bass", "test-drift-sub", "test-operator-typo"].map((id) => [id, fs.readFileSync(path.join(PATCHES, `${id}.yaml`), "utf8")]));
  const live = patchLive();
  await assert.rejects(run(live, ["patches", "--check-live"]), /names_checked set on test-drift-bass, test-drift-sub\):\n[\s\S]*Operator: unknown param "Filtr Freq"/);
  assert.deepEqual(live.tracks.map((t) => [t.raw.name, t.midi, t.devices.map((d) => d.raw.name)]), [
    ["Patch Lab Drift", true, ["Drift"]], ["Patch Lab Saturator", false, ["Saturator"]], ["Patch Lab Operator", true, ["Operator"]],
  ]);
  const drift = JSON.parse(fs.readFileSync(sb.p("catalog", "params", "drift.json"), "utf8"));
  assert.deepEqual([drift.device, drift.class, drift.count], ["Drift", "Drift", 5]);
  assert.deepEqual(drift.params[1], { name: "Osc 1 Shape", min: 0, max: 3, quantized: true, items: ["Sine", "Triangle", "Saw", "Square"] });
  assert.deepEqual(drift.params[2], { name: "LP Freq", min: 0, max: 1, quantized: false });

  const after = (id: string) => fs.readFileSync(path.join(PATCHES, `${id}.yaml`), "utf8");
  assert.equal(after("test-drift-bass"), before["test-drift-bass"].replace("names_checked: false                   #", "names_checked: true                    #"), "one value changed, the comment keeps its column");
  assert.equal(after("test-drift-sub"), before["test-drift-sub"].replace("names_checked: false\n", "names_checked: true\n"));
  assert.equal(after("test-operator-typo"), before["test-operator-typo"], "a failing recipe is not touched");
  assert.equal(pt.loadRecipe(path.join(PATCHES, "test-drift-bass.yaml")).names_checked, true);

  // fixed, rerun: the lab tracks and devices are reused, nothing is loaded twice
  fs.writeFileSync(path.join(PATCHES, "test-operator-typo.yaml"), before["test-operator-typo"].replace("Filtr Freq", "Filter Freq"));
  const loads = live.loaded.length;
  const r = await run(live, ["patches", "--check-live"]);
  assert.deepEqual([r.ok, r.marked], [["test-drift-bass", "test-drift-sub", "test-operator-typo"], ["test-operator-typo"]]);
  assert.deepEqual([live.tracks.length, live.loaded.length], [3, loads]);
});

// ---- able patch

test("patch: all four value forms and the fx chain on a new \"Patch <id>\" track; a rerun loads nothing twice; never plays", async () => {
  usePatches("test-drift-bass");
  const live = patchLive();
  const r = await run(live, ["patch", "test-drift-bass"]);
  assert.deepEqual({ ...r, display: undefined }, {
    track: "Patch test-drift-bass", created: true, device: "Drift", set: 4, fx: [{ device: "saturator", name: "Saturator", set: 1 }], loaded: ["Drift", "Saturator"], display: undefined,
  });
  assert.deepEqual(r.display, [
    { device: "Drift", param: "LP Freq", asked: "320 Hz", shown: "320 Hz" },
    { device: "fx[0] saturator", param: "Drive", asked: "6.0 dB", shown: "6.0 dB" },
  ]);
  const [t] = live.tracks;
  const [drift, sat] = t.devices;
  assert.deepEqual(t.devices.map((d) => d.raw.name), ["Drift", "Saturator"], "fx after the synth");
  assert.equal(param(drift, "Osc 1 Shape"), 2, "item: Saw");
  near(param(drift, "LP Reso"), 0.375, 1e-12); // 30% of 0..1.25
  assert.equal(param(drift, "Glide Time"), 0.12, "raw number");
  near(param(drift, "LP Freq"), Math.log(16) / Math.log(1000)); // 20 * 1000^v = 320
  near(param(sat, "Drive"), 42 / 72);
  assert.ok(neverPlayed(live));

  drift.params.forEach((p) => (p.raw.value = 0));
  const again = await run(live, ["patch", "test-drift-bass"]);
  assert.equal(again.created, undefined);
  assert.equal(again.loaded, undefined);
  assert.deepEqual([live.tracks.length, t.devices.length, live.loaded.length], [1, 2, 2]);
  assert.equal(param(drift, "Osc 1 Shape"), 2, "re-applied");
});

test("patch: all-or-nothing - one bad item and one out-of-range display set NOTHING, both named", async () => {
  usePatches("test-drift-broken");
  const t = new FakeTrack("Patch test-drift-broken", [new FakeDevice("Drift", driftParams(), "Drift")]);
  const live = patchLive([t]);
  const was = values(t);
  await assert.rejects(run(live, ["patch", "test-drift-broken"]), (e: Error) => {
    assert.match(e.message, /^test-drift-broken: nothing set - /);
    assert.match(e.message, /Drift: "Osc 1 Shape" has no item "Sawtooth" \(closest: Saw, /);
    assert.match(e.message, /"LP Freq": "50 kHz" is outside what it shows \(20\.0 Hz \.\. 20\.00 kHz\)/);
    return true;
  });
  assert.deepEqual(values(t), was, '"LP Reso": "50%" was valid and still not set');
  assert.deepEqual(live.loaded, []);
});

test("patch: display values without str_for_value fail clearly and set nothing", async () => {
  usePatches("test-drift-bass");
  const t = new FakeTrack("Patch test-drift-bass", [new FakeDevice("Drift", driftParams(false), "Drift"), saturator()]);
  const live = patchLive([t]);
  const was = values(t);
  await assert.rejects(run(live, ["patch", "test-drift-bass"]), /Drift: "LP Freq": Live did not answer str_for_value \(Function call failed: str_for_value doesn't exist or isn't callable\)\. Display values need it - write "LP Freq" as NN% or a raw number instead/);
  assert.deepEqual(values(t), was);
});

test("patch: --force rules - a track the tools did not name, or a different instrument, refuses; an audio track always does", async () => {
  usePatches("test-drift-keys");
  const his = new FakeTrack("Bass", [new FakeDevice("Drift", driftParams(), "Drift")]);
  const other = new FakeTrack("Patch test-drift-keys", [new FakeDevice("Operator", [], "Operator")]);
  const vox = new FakeTrack("Vox", [], 0, false);
  const live = patchLive([his, other, vox]);

  await assert.rejects(run(live, ["patch", "test-drift-keys", "--track", "Bass"]), /track "Bass" was not made by these tools \(they name theirs "Patch <id>"\); --force applies test-drift-keys to it anyway/);
  assert.equal(param(his.devices[0], "Osc 1 Shape"), 0);
  const forced = await run(live, ["patch", "test-drift-keys", "--track", "Bass", "--force"]);
  assert.deepEqual([forced.track, forced.set, param(his.devices[0], "Osc 1 Shape")], ["Bass", 1, 3]);

  await assert.rejects(run(live, ["patch", "test-drift-keys"]), /track "Patch test-drift-keys" has Operator, not Drift; --force loads Drift onto it/);
  assert.deepEqual(live.loaded, []);
  await run(live, ["patch", "test-drift-keys", "--force"]);
  assert.deepEqual(live.loaded, ["Patch test-drift-keys <- Drift"]);
  assert.equal(param(other.devices[1], "Osc 1 Shape"), 3);

  await assert.rejects(run(live, ["patch", "test-drift-keys", "--track", "Vox", "--force"]), /track "Vox" is an audio track; Drift needs a MIDI track/);
  const fresh = await run(live, ["patch", "test-drift-keys", "--track", "Keys Idea"]);
  assert.deepEqual([fresh.track, fresh.created], ["Keys Idea", true], "a track that does not exist yet is made, no --force needed");
});

test("patch: a typo'd name against catalog/params fails offline - Live is never touched", async () => {
  usePatches("test-operator-typo");
  const ctx = ctxFor(patchLive());
  await assert.rejects(run(null, ["patch", "test-operator-typo"], ctx), /nothing touched - test-operator-typo: Operator: unknown param "Filtr Freq" \(closest: Filter Freq, /);
  assert.equal(ctx.liveCalls, 0);
  await assert.rejects(run(null, ["patch", "test-nope"]), /no recipe "test-nope" in catalog\/patches .*able patches lists them/);
});

// ---- able audition --vary patch

test("audition --vary patch: ONE set of notes on one track per patch, back to back, receipt carries patch, verdict A keep -> sound:<id>", async (t) => {
  t.mock.method(console, "error", () => {});
  usePatches("test-drift-bass", "test-drift-sub", "test-drift-keys");
  const live = patchLive();
  const r = await run(live, ["audition", "ukg", "--patches", "test-drift-bass,test-drift-sub", "--key", "F minor", "--bars", "2", "--seed", "5"]);
  assert.deepEqual(r.tracks, ["Audition A test-drift-bass", "Audition B test-drift-sub"]);
  assert.deepEqual(r.variants, ["A patch:test-drift-bass (bars 1-2)", "B patch:test-drift-sub (bars 4-5)"]);
  assert.equal(r.bars, "1-5");
  const [a, b] = live.tracks;
  assert.deepEqual([a.arrangement.map((c) => [c.raw.start_time, c.raw.end_time, c.raw.name]), b.arrangement.map((c) => [c.raw.start_time, c.raw.end_time, c.raw.name])], [
    [[0, 8, `A patch:test-drift-bass${OWN_MARK}`]], [[12, 20, `B patch:test-drift-sub${OWN_MARK}`]],
  ]);
  const strip = (c: FakeClip) => JSON.stringify(c.notes.map(({ muted, ...n }) => n));
  assert.equal(strip(a.arrangement[0]), strip(b.arrangement[0]), "the same notes on every patch");
  assert.equal(strip(a.arrangement[0]), JSON.stringify(writePart("ukg", "bass", { bars: 2, seed: 5, key: "F minor" }).notes), "from the writing engine, the recipes' play.part");
  assert.deepEqual([a.devices.map((d) => d.raw.name), b.devices.map((d) => d.raw.name)], [["Drift", "Saturator"], ["Drift"]]);
  assert.deepEqual([param(a.devices[0], "Osc 1 Shape"), param(b.devices[0], "Osc 1 Shape")], [2, 0], "each track got its own recipe");
  assert.ok(neverPlayed(live));

  const { receipt } = tc.latestAudition();
  assert.deepEqual([receipt.vary, receipt.part, receipt.patches], ["patch", "bass", ["test-drift-bass", "test-drift-sub"]]);
  assert.deepEqual(receipt.variants.map((v) => [v.letter, v.patch, v.track, v.bars]), [["A", "test-drift-bass", "Audition A test-drift-bass", [1, 2]], ["B", "test-drift-sub", "Audition B test-drift-sub", [4, 5]]]);
  const v = await run(null, ["verdict", "A", "keep", "that's the one"]);
  assert.deepEqual([v.subject, v.context], ["sound:test-drift-bass", "ukg bass"]);
  assert.equal((await run(null, ["verdict", "b", "bin"])).subject, "sound:test-drift-sub");

  // rerun at the same bar: our clips are replaced, the tracks and synths reused
  await run(live, ["audition", "ukg", "--vary", "patch", "--patches", "test-drift-bass,test-drift-sub", "--key", "F minor", "--bars", "2", "--seed", "5", "--bar", "1"]);
  assert.deepEqual([live.tracks.length, a.arrangement.length, b.arrangement.length, live.loaded.length], [2, 1, 1, 3]);
});

test("audition --vary patch: refusals happen before anything is written", async () => {
  usePatches("test-drift-bass", "test-drift-keys", "test-operator-typo");
  const live = patchLive();
  await assert.rejects(run(live, ["audition", "ukg", "--patches", "test-drift-bass,test-drift-keys", "--key", "F minor"]), /the patches play different parts \(test-drift-bass: bass, test-drift-keys: keys\); name one/);
  const named = await run(patchLive(), ["audition", "ukg", "keys", "--patches", "test-drift-bass,test-drift-keys", "--key", "F minor", "--bars", "1", "--seed", "2"]);
  assert.deepEqual(named.warnings, ["test-drift-bass is written to play bass; it plays keys here"]);
  await assert.rejects(run(live, ["audition", "ukg", "bass", "--vary", "patch", "--key", "F minor"]), /--vary patch needs --patches a,b,c/);
  await assert.rejects(run(live, ["audition", "ukg", "drums", "--patches", "test-drift-bass"]), /a patch plays a tonal part/);
  await assert.rejects(run(live, ["audition", "ukg", "bass", "--vary", "seed", "--patches", "test-drift-bass", "--key", "F minor"]), /--patches names the recipes for --vary patch/);
  await assert.rejects(run(live, ["audition", "ukg", "--patches", "test-drift-bass,test-drift-bass", "--key", "F minor"]), /lists a recipe twice/);
  const ctx = ctxFor(live);
  await assert.rejects(run(live, ["audition", "ukg", "--patches", "test-operator-typo", "--key", "F minor"], ctx), /nothing touched - test-operator-typo: Operator: unknown param "Filtr Freq"/);
  assert.equal(ctx.liveCalls, 0);

  // a foreign clip in B's range refuses it all: no track made, nothing loaded, no clip
  const theirs = new FakeTrack("Audition B test-drift-keys", [new FakeDevice("Drift", driftParams(), "Drift")]);
  theirs.arrangement.push(new FakeClip("his take", 24, 4)); // bar 7: inside B (bars 6-9)
  const busy = patchLive([theirs]);
  await assert.rejects(run(busy, ["audition", "ukg", "bass", "--patches", "test-drift-bass,test-drift-keys", "--key", "F minor", "--bars", "4", "--bar", "1"]), /nothing written: "his take" on "Audition B test-drift-keys"/);
  assert.deepEqual([busy.tracks.length, busy.loaded, theirs.arrangement.length], [1, [], 1]);
  assert.deepEqual(values(theirs), [driftParams().map((p) => p.value)], "no param set either");
});

test("patch validation rolls back an invalid recipe and rejects broken parameter files", () => {
  usePatches("test-drift-keys");
  const file = path.join(PATCHES, "test-drift-keys.yaml");
  const before = fs.readFileSync(file, "utf8") + "\nbroken: [\n";
  fs.writeFileSync(file, before);
  assert.throws(() => pt.markNamesChecked(file), /could not set names_checked.*|left as it was/);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  sb.write("catalog/params/drift.json", "bad JSON");
  assert.throws(() => pt.loadParams("drift"), /not valid JSON/);
  sb.write("catalog/params/drift.json", { params: [{ name: "Gain", min: 0 }] });
  assert.throws(() => pt.loadParams("drift"), /not a params file/);
});

test("planning reports every invalid control and rounds percentage values for discrete knobs", () => {
  const specs = ["Bad", "Gain", "Switch", "Shape"].map((name) =>
    ({ name, min: 1, max: 4, quantized: name === "Switch" || name === "Shape" }));
  const plan = pt.planValues("Synth", specs, { Bad: "101%", Gain: "loud", Switch: 1.5, Shape: "50%" });
  assert.equal(plan.errors.length, 3);
  assert.match(plan.errors[0], /Bad.*outside/);
  assert.match(plan.errors[1], /Gain.*continuous/);
  assert.match(plan.errors[2], /Switch.*whole step/);
  assert.deepEqual(plan.fixed, [{ name: "Shape", value: 3 }]);
  assert.deepEqual(plan.display, []);
});

test("display matching rejects wrong units and nonmonotonic controls without losing a valid result", async () => {
  const targets = ["Unit", "Fold", "Down"].map((key) =>
    ({ key, name: key, text: "1.5 dB", min: 0, max: 4, quantized: false }));
  const result = await pt.resolveDisplays(targets, async (asks) => asks.map(({ key, value }) =>
    key === "Unit" ? value + " Hz" : (key === "Fold" ? Math.abs(2 - value) : 4 - value) + " dB"),
  { points: 4 });
  assert.equal(result.errors.length, 2);
  assert.match(result.errors[0], /Unit.*not in those units/);
  assert.match(result.errors[1], /Fold.*does not move one way/);
  assert.deepEqual([...result.resolved], [["Down", { value: 2.5, shown: "1.5 dB" }]]);
});

test("a numeric patch target cannot create a track when the index is out of range", async () => {
  usePatches("test-drift-keys");
  const live = patchLive([new FakeTrack("Patch Keys")]);
  await assert.rejects(run(live, ["patch", "test-drift-keys", "--track", "1"]), /no track 1/);
  assert.deepEqual(live.calls, []);
  const result = await run(live, ["patch", "test-drift-keys", "--track", "0"]);
  assert.equal(result.track, "Patch Keys");
  assert.equal(live.tracks.length, 1);
  assert.equal(param(live.tracks[0].devices[0], "Osc 1 Shape"), 3);
});

test("a missing catalog path fails before patching and is reported during parameter discovery", async (t) => {
  usePatches("test-drift-keys");
  const file = sb.p("catalog", "instruments", "drift.yaml");
  const original = fs.readFileSync(file);
  t.after(() => fs.writeFileSync(file, original));
  fs.writeFileSync(file, YAML.stringify({ id: "drift", kind: "instrument", name: "Drift" }));
  const live = patchLive();
  const ctx = ctxFor(live);
  await assert.rejects(run(live, ["patch", "test-drift-keys"], ctx), /nothing touched.*no load path/);
  assert.equal(ctx.liveCalls, 0);
  const checked = await run(live, ["patches", "--check-live"]);
  assert.match(checked.skipped[0], /drift.*no load path/);
  assert.deepEqual(checked.marked, []);
  assert.deepEqual(live.tracks, []);
});

test("help reads: patch, patches", async () => {
  for (const c of ["patch", "patches"]) assert.match(await run(null, ["help", c]), new RegExp(`able ${c}`));
});
