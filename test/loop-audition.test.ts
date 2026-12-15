// `able loop` and `able audition` (docs/specs/01, 04): Arrangement by default, every range checked
// before anything is written, new tracks loaded through the (fake) browser, never played, and the
// audition receipt that `able verdict B keep` resolves through. Sandboxed: both write out/ and graph/.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import YAML from "yaml";
import { makeSandbox } from "./helpers/sandbox.js";
import { FakeLive, FakeTrack, FakeClip, FakeDevice, FakeParam, FakeSlot } from "./helpers/fake-live.js";

const sb = makeSandbox();
test.after(() => sb.cleanup());
const cli = await sb.import<typeof import("../lib/cli/index.js")>("lib/cli/index.ts");
const { OWN_MARK } = await sb.import<typeof import("../lib/midi.js")>("lib/midi.ts");
const { OP_808 } = await sb.import<typeof import("../lib/styles.js")>("lib/styles.ts");
const { writePart } = await sb.import<typeof import("../lib/phrase.js")>("lib/phrase.ts");
const tc = await sb.import<typeof import("../lib/cli/taste.js")>("lib/cli/taste.ts");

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
const quiet = (t: any) => t.mock.method(console, "error", () => {});
/** A Live whose browser hands out an Operator with the parameters OP_808 sets. */
function liveWith(tracks: FakeTrack[] = [], scenes = 0) {
  const live = new FakeLive({ tracks, scenes });
  live.makeDevice = (name) => (name === "Operator" ? new FakeDevice("Operator", Object.keys(OP_808).map((k) => new FakeParam(k, 0, 0, 127))) : new FakeDevice(name.replace(/\.adg$/, "")));
  return live;
}
const neverPlayed = (live: FakeLive) => !live.calls.includes("startPlaying") && live.scenes.every((s) => s.fired === 0);
const visible = (n: string) => n.replace(OWN_MARK, "");

// ---- loop

test("a missing instrument returns a warning and the next loop retries on the same track", async (t) => {
  quiet(t);
  const live = liveWith();
  live.browserItems.instruments = [];
  const argv = ["loop", "ukg", "--only", "bass", "--key", "F minor", "--bar", "1", "--seed", "4"];
  const first = await run(live, argv);
  assert.match(first.warnings[0], /UKG Bass.*Operator.*failed/);
  assert.equal(live.tracks[0].devices.length, 0);
  live.browserItems.instruments = ["Operator"];
  const second = await run(live, argv);
  assert.equal(second.warnings, undefined);
  assert.equal(live.tracks.length, 1);
  assert.equal(live.tracks[0].arrangement.length, 1);
  assert.deepEqual(live.loaded, ["UKG Bass <- Operator"]);
});

test("loop: three parts from one plan into the Arrangement at --bar auto; new tracks loaded, bass preset set", async (t) => {
  quiet(t);
  const other = new FakeTrack("Vocal");
  other.arrangement.push(new FakeClip("take 3", 0, 30)); // ends in bar 8: auto lands on bar 10
  const live = liveWith([other]);
  const r = await run(live, ["loop", "ukg", "--key", "F minor", "--seed", "4"]);
  const plan = writePart("ukg", "drums", { bars: 8, seed: 4 }).plan.join(" ");
  assert.deepEqual(r, { tracks: ["UKG Drums", "UKG Bass", "UKG Keys"], bars: "10-17", key: "F minor", seed: 4, plan, created: ["UKG Drums", "UKG Bass", "UKG Keys"], tempo: "the set is at 120; ukg is 132 (able tempo 132)" });
  const [, drums, bass, keys] = live.tracks;
  for (const [tr, part] of [[drums, "drums"], [bass, "bass"], [keys, "keys"]] as const) {
    assert.equal(tr.arrangement.length, 1);
    const c = tr.arrangement[0];
    assert.deepEqual([c.raw.start_time, c.raw.end_time, c.raw.name], [36, 68, `ukg-4 ${part}${OWN_MARK}`]);
    assert.ok(c.notes.length > 0);
  }
  assert.deepEqual(live.loaded, ["UKG Drums <- Garage Kit.adg", "UKG Bass <- Operator", "UKG Keys <- Electric"]);
  const op = bass.devices[0];
  for (const [k, v] of Object.entries(OP_808)) assert.equal(op.params.find((p) => p.raw.name === k)!.value, v, k);
  assert.deepEqual([live.view, live.songTime], ["Arranger", 36]);
  assert.ok(neverPlayed(live));
  assert.ok(fs.existsSync(sb.p("out", "ukg-4-bass.mid")));
  const rec = YAML.parse(fs.readFileSync(sb.p("graph", "loops.yaml"), "utf8")).loops.find((l: any) => l.id === "ukg-4");
  assert.deepEqual([rec.root, rec.parts.plan.join(" "), rec.parts.bar], ["F minor", plan, 10]);

  // a rerun at the same bar replaces our clips and loads nothing (tracks exist with devices)
  await run(live, ["loop", "ukg", "--key", "F minor", "--seed", "4", "--bar", "10"]);
  assert.deepEqual(live.tracks.slice(1).map((x) => x.arrangement.length), [1, 1, 1]);
  assert.equal(live.loaded.length, 3);
});

test("loop: a foreign clip in ONE part's range refuses up front - no clip, no track, nothing written", async () => {
  const drums = new FakeTrack("UKG Drums", [new FakeDevice("Garage Kit")]);
  const bass = new FakeTrack("UKG Bass", [new FakeDevice("Operator")]);
  const theirs = new FakeClip("my bassline", 12, 8); // bars 4-5
  bass.arrangement.push(theirs);
  const live = liveWith([drums, bass]); // no UKG Keys yet
  await assert.rejects(run(live, ["loop", "ukg", "--key", "F minor", "--bar", "1"]), /nothing written: "my bassline" on "UKG Bass" \(bars 4-5\) - not made by these tools/);
  assert.deepEqual([drums.arrangement.length, bass.arrangement.length, live.tracks.length], [0, 1, 2]);
  assert.equal(bass.arrangement[0], theirs);
  assert.ok(!live.calls.includes("createMidiTrack"), "UKG Keys was not created");
  assert.deepEqual(live.loaded, []);
  assert.equal(live.view, "Session");
  // --force replaces it
  await run(live, ["loop", "ukg", "--key", "F minor", "--bar", "1", "--force"]);
  assert.ok(!bass.arrangement.includes(theirs));
});

test("loop: drums-only needs no key; a tonal part without one exits 1 before Live is touched", async () => {
  const live = liveWith();
  const r = await run(live, ["loop", "house", "--only", "drums", "--bar", "1", "--bars", "4"]);
  assert.deepEqual([r.tracks, r.key, r.bars], [["House Drums"], null, "1-4"]);
  const ctx = ctxFor(live);
  await assert.rejects(run(live, ["loop", "house"], ctx), /house bass and keys needs a key: pass --key "E minor" or --from-set/);
  assert.equal(ctx.liveCalls, 0);
  await assert.rejects(run(live, ["loop", "house", "--only", "drums,snare"]), /--only takes drums,bass,keys/);
  await assert.rejects(run(live, ["loop", "house", "--only", "drums", "--bar", "1", "--scene", "2"]), /alternatives/);
});

test("loop --scene N: Session slots, a refused foreign slot writes nothing, and it never fires or plays", async (t) => {
  quiet(t);
  const live = liveWith([], 1);
  const r = await run(live, ["loop", "ukg", "--key", "E minor", "--scene", "3", "--bars", "4"]);
  assert.equal(r.scene, 3);
  assert.equal(live.scenes.length, 3);
  for (const tr of live.tracks) assert.equal(visible(tr.slots[2].clip!.raw.name).startsWith("ukg-7 "), true);
  assert.ok(neverPlayed(live));

  const keys = live.tracks.find((x) => x.raw.name === "UKG Keys")!;
  keys.slots[0] = new FakeSlot(new FakeClip("his chords", 0, 16));
  await assert.rejects(run(live, ["loop", "ukg", "--key", "E minor", "--scene", "1"]), /nothing written: "his chords" on "UKG Keys" \(scene 1\)/);
  assert.ok(live.tracks.every((tr) => tr === keys || !tr.slots[0].clip), "no slot 0 written on the other tracks");
});

// ---- audition

test("audition: 4 seeds on ONE track, back to back with one empty bar, distinct notes; receipt; verdict C keep", async (t) => {
  quiet(t);
  const live = liveWith();
  const r = await run(live, ["audition", "ukg", "bass", "--key", "F minor", "--seeds", "3,8,11,20", "--bars", "4"]);
  assert.equal(r.track, "Audition Bass");
  assert.equal(r.bars, "1-19");
  assert.deepEqual(r.variants, ["A s3 (bars 1-4)", "B s8 (bars 6-9)", "C s11 (bars 11-14)", "D s20 (bars 16-19)"]);
  assert.equal(live.tracks.length, 1, "one track");
  const clips = live.tracks[0].arrangement;
  assert.deepEqual(clips.map((c) => [c.raw.start_time, c.raw.end_time]), [[0, 16], [20, 36], [40, 56], [60, 76]], "one empty bar between");
  assert.deepEqual(clips.map((c) => visible(c.raw.name)), ["A s3", "B s8", "C s11", "D s20"]);
  assert.equal(new Set(clips.map((c) => JSON.stringify(c.notes))).size, 4, "distinct notes");
  assert.deepEqual(live.loaded, ["Audition Bass <- Operator"]);
  assert.ok(neverPlayed(live));

  // the receipt round-trips and names what each letter was
  assert.equal(r.receipt, `out/auditions/${tc.latestAudition().receipt.date}-ukg-bass-1.json`);
  const { receipt } = tc.latestAudition();
  assert.deepEqual([receipt.style, receipt.part, receipt.key, receipt.track, receipt.vary, receipt.barsEach], ["ukg", "bass", "F minor", "Audition Bass", "seed", 4]);
  assert.deepEqual(receipt.variants.map((v) => [v.letter, v.seed, v.bars]), [["A", 3, [1, 4]], ["B", 8, [6, 9]], ["C", 11, [11, 14]], ["D", 20, [16, 19]]]);
  assert.equal((receipt.variants[2].plan as string[]).length, 4);
  assert.equal(JSON.stringify(writePart("ukg", "bass", { bars: 4, seed: 11, key: "F minor" }).notes), JSON.stringify(clips[2].notes.map(({ muted, ...n }) => n)), "C rebuilds exactly from its receipt");

  const v = await run(null, ["verdict", "C", "keep", "that pocket"]);
  assert.equal(v.subject, `part:${receipt.id}/C-s11`);
  assert.equal(v.context, "ukg bass");
});

test("audition --vary kick / ending / mode: one seed held, one setting changes, named in the clip", async (t) => {
  quiet(t);
  const live = liveWith([new FakeTrack("Audition Drums", [new FakeDevice("Garage Kit")])]);
  const k = await run(live, ["audition", "ukg", "drums", "--vary", "kick", "--seed", "5", "--bars", "2", "--bar", "1"]);
  assert.deepEqual(k.variants.map((x: string) => x.replace(/ end:.*? \(/, " (")), ["A s5 kick:and2 (bars 1-2)", "B s5 kick:classic (bars 4-5)", "C s5 kick:four (bars 7-8)"]);
  assert.deepEqual(live.loaded, [], "an existing track keeps its instrument");

  const e = await run(live, ["audition", "ukg", "drums", "--vary", "ending", "--seed", "5", "--bars", "4", "--track", "Audition Drums"]);
  assert.equal(e.variants.length, 3);
  assert.match(e.variants[0], /^A s5 end:hatFill \S+ \(bars 10-13\)$/);
  assert.match(e.variants[2], /^C s5 end:gap \(bars 20-23\)$/);
  const seedRun = await run(live, ["audition", "ukg", "drums", "--seeds", "1,2", "--bars", "2"]);
  assert.match(seedRun.variants[0], /^A s1 end:\S/, "drums name their ending");

  const m = await run(liveWith(), ["audition", "house", "bass", "--key", "G minor", "--vary", "mode", "--seed", "2", "--bars", "2"]);
  assert.deepEqual(m.variants, ["A s2 mode:pocket (bars 1-2)", "B s2 mode:rolling (bars 4-5)", "C s2 mode:held (bars 7-8)"]);
  await assert.rejects(run(liveWith(), ["audition", "ukg", "keys", "--key", "E minor", "--vary", "mode"]), /keys has none/);
  await assert.rejects(run(liveWith(), ["audition", "ukg", "keys", "--key", "E minor", "--vary", "ending"]), /keys has one ending/);
  await assert.rejects(run(liveWith(), ["audition", "trap", "drums", "--vary", "kick"]), /legacy kick/);
  await assert.rejects(run(liveWith(), ["audition", "ukg", "bass", "--key", "E minor", "--vary", "kick", "--seeds", "1,2"]), /--seeds is for --vary seed/);
  await assert.rejects(run(liveWith(), ["audition", "ukg", "bass"]), /bass needs a key/);
});

test("audition: a foreign clip in one variant's range refuses it all; no track, no receipt", async () => {
  const before = fs.readFileSync(tc.LATEST_AUDITION, "utf8");
  const tr = new FakeTrack("Audition Keys", [new FakeDevice("Electric")]);
  const theirs = new FakeClip("his keys", 24, 4); // bar 7: inside variant B (bars 6-9)
  tr.arrangement.push(theirs);
  const live = liveWith([tr]);
  await assert.rejects(run(live, ["audition", "ukg", "keys", "--key", "E minor", "--seeds", "1,2,3", "--bars", "4", "--bar", "1"]), /nothing written: "his keys" on "Audition Keys"/);
  assert.deepEqual(tr.arrangement, [theirs]);
  assert.equal(fs.readFileSync(tc.LATEST_AUDITION, "utf8"), before, "no receipt");
});

test("audition --scene N: Session scenes N.., receipt carries the scene, never fires", async (t) => {
  quiet(t);
  const live = liveWith([], 2);
  const r = await run(live, ["audition", "ukg", "hook", "--key", "E minor", "--chords", "Em9:2 Cmaj9:2 Am11:2 Bm7:2", "--seeds", "4,9", "--scene", "2"]);
  assert.deepEqual([r.scenes, r.variants], ["2-3", ["A s4 (scene 2)", "B s9 (scene 3)"]]);
  const t0 = live.tracks[0];
  assert.deepEqual([t0.raw.name, visible(t0.slots[1].clip!.raw.name), visible(t0.slots[2].clip!.raw.name)], ["Audition Hook", "A s4", "B s9"]);
  assert.deepEqual(tc.latestAudition().receipt.variants.map((v) => v.scene), [2, 3]);
  assert.ok(neverPlayed(live));
  assert.equal((await run(null, ["verdict", "B", "bin"])).subject, `part:${tc.latestAudition().receipt.id}/B-s9`);
});

test("help reads: gen, harmony, loop, audition", async () => {
  for (const c of ["gen", "harmony", "loop", "audition"]) assert.match(await run(null, ["help", c]), new RegExp(`able ${c}`));
});
