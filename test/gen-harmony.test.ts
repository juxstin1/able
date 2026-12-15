// Read before write (docs/specs/02), the CLI half: `able harmony` and the `gen` rewrite on the phrase
// engine (key required for tonal parts, --from-set, --root, --legacy, --report, hook). Live is the fake;
// the CLI comes from a sandbox because gen resolves drum kits (reads the library, writes out/kits.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { makeSandbox } from "./helpers/sandbox.js";
import { FakeLive, FakeTrack, FakeClip, type FakeNote } from "./helpers/fake-live.js";

const sb = makeSandbox();
test.after(() => sb.cleanup());
sb.write(
  "_live/core/Drum Racks/Garage Kit.adg",
  zlib.gzipSync([[48, "Kick"], [50, "Snare"], [51, "Clap"], [52, "Closed Hat"], [53, "Open Hat"], [54, "Rim"]].map(([n, name]) => `<DrumBranchPreset><UserName Value="${name}" /><ReceivingNote Value="${128 - (n as number)}" /></DrumBranchPreset>`).join("")),
);
const cli = await sb.import<typeof import("../lib/cli/index.js")>("lib/cli/index.ts");
const { LEGACY_STYLES } = await sb.import<typeof import("../lib/styles.js")>("lib/styles.ts");
const { seed } = await sb.import<typeof import("../lib/midi.js")>("lib/midi.ts");
const { writePart } = await sb.import<typeof import("../lib/phrase.js")>("lib/phrase.ts");
const { parseKey, scalePcs } = await sb.import<typeof import("../lib/harmony.js")>("lib/harmony.ts");

function ctxFor(live: FakeLive | null) {
  const ctx: any = {
    cwd: sb.dir,
    stdin: null,
    logs: [] as string[],
    log: (m: string) => ctx.logs.push(m),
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

// ---- a set in E minor: Em:2 Am:2 B7:2 Em:2 as held chords, bass roots under them, plus things to skip
const chordBars = [[64, 67, 71], [64, 67, 71], [69, 72, 76], [69, 72, 76], [71, 75, 78, 81], [71, 75, 78, 81], [64, 67, 71], [64, 67, 71]];
const rootBars = [40, 40, 45, 45, 47, 47, 40, 40];
const clipOf = (name: string, start: number, notes: FakeNote[], len: number) => Object.assign(new FakeClip(name, start, len), { notes });
function emSet() {
  const keys = new FakeTrack("Keys");
  keys.arrangement.push(clipOf("keys", 0, chordBars.flatMap((ps, b) => ps.map((p) => ({ pitch: p, time: b * 4, duration: 4, velocity: 90 }))), 32));
  const bass = new FakeTrack("Bass");
  // two 4-bar clips: the second starts at bar 5, so clip positions must be added in
  bass.arrangement.push(clipOf("b1", 0, rootBars.slice(0, 4).map((p, b) => ({ pitch: p, time: b * 4, duration: 4, velocity: 100 })), 16));
  bass.arrangement.push(clipOf("b2", 16, rootBars.slice(4).map((p, b) => ({ pitch: p, time: b * 4, duration: 4, velocity: 100 })), 16));
  const audio = new FakeTrack("Audio 1", [], 0, false);
  audio.arrangement.push(new FakeClip("vocal", 0, 32, false));
  const pad = new FakeTrack("Pad");
  pad.raw.mute = true;
  pad.arrangement.push(clipOf("pad", 0, [{ pitch: 61, time: 0, duration: 32, velocity: 80 }], 32)); // C#: would skew the key
  const empty = new FakeTrack("Empty");
  return new FakeLive({ tracks: [keys, bass, audio, pad, empty] });
}

// ---- able harmony

test("harmony keeps empty bars visible and fills the chord timeline across silence", async () => {
  const keys = new FakeTrack("Keys");
  const notes = (pitches: number[], time: number) =>
    pitches.map((pitch) => ({ pitch, time, duration: 4, velocity: 100 }));
  keys.arrangement.push(clipOf("sparse", 0, [...notes([52, 55, 59], 4), ...notes([57, 60, 64], 12)], 16));
  const result = await run(new FakeLive({ tracks: [keys] }), ["harmony", "--bars", "1-4"]);
  assert.deepEqual(result.bars.map((b: any) => b.chord), ["N.C.", "Em", "N.C.", "Am"]);
  assert.deepEqual(result.bars[2], { bar: 3, chord: "N.C.", fit: 0, lowest: null });
  assert.equal(result.chords, "Em:3 Am:1");
});

test("harmony: key, merged chord timeline, per-bar rows; audio and muted tracks named in skipped", async () => {
  const live = emSet();
  const r = await run(live, ["harmony"]);
  assert.equal(r.key.best, "E minor");
  assert.equal(r.key.confident, true);
  assert.equal(r.key.alternatives.length, 2);
  assert.equal(r.chords, "Em:2 Am:2 B7:2 Em:2", "consecutive bars with the same chord merge");
  assert.equal(r.range, "1-8");
  assert.deepEqual(r.bars[0], { bar: 1, chord: "Em", fit: 1, lowest: "E1" });
  assert.deepEqual(r.bars.map((b: any) => b.lowest), ["E1", "E1", "A1", "A1", "B1", "B1", "E1", "E1"]);
  assert.deepEqual(r.read, ["Keys", "Bass"]);
  assert.deepEqual(r.skipped, ["Audio 1 (audio: not readable)", "Pad (muted)"]);
  assert.ok(!live.calls.includes("startPlaying"), "never plays");
});

test("harmony: --bars, --track, --skip; nothing MIDI to read exits 1 with the spec's message", async () => {
  const live = emSet();
  const r = await run(live, ["harmony", "--bars", "3-6"]);
  assert.deepEqual([r.range, r.chords], ["3-6", "Am:2 B7:2"]);
  assert.deepEqual((await run(live, ["harmony", "--track", "Bass"])).read, ["Bass"]);
  const s = await run(live, ["harmony", "--skip", "Bass"]);
  assert.ok(s.skipped.includes("Bass (--skip)"));
  await assert.rejects(run(live, ["harmony", "--skip", "Keys,Bass"]), /^Error: nothing to read - pass --key and --chords$/);
  await assert.rejects(run(new FakeLive({ tracks: [new FakeTrack("Audio", [], 0, false)] }), ["harmony"]), /nothing to read - pass --key and --chords/);
  await assert.rejects(run(live, ["harmony", "--bars", "6-3"]), /want 1 <= A <= B/);
  await assert.rejects(run(live, ["harmony", "--bars", "9-12"]), /nothing to read/);
});

// ---- gen: key required for tonal parts

test("gen: a tonal part with no key exits 1 (no silent F); drums and hats need none; Live untouched", async () => {
  for (const part of ["bass", "keys", "keysCalm", "hook"]) {
    const ctx = ctxFor(null);
    await assert.rejects(run(null, ["gen", "ukg", part], ctx), /needs a key: pass --key "E minor" or --from-set \(reads the open set\)/, part);
    assert.equal(ctx.liveCalls, 0);
  }
  for (const part of ["drums", "hats"]) {
    const r = await run(null, ["gen", "ukg", part, "--bars", "2"]);
    assert.deepEqual([r.key, r.chords, r.harmony], [null, null, "none"]);
  }
  await assert.rejects(run(null, ["gen", "ukg", "hook", "--key", "E minor"]), /hook needs --chords or --from-set/);
  await assert.rejects(run(null, ["gen", "ukg", "bass", "--key", "H minor"]), /bad key "H minor"/);
  await assert.rejects(run(null, ["gen", "ukg", "bass", "--key", "E minor", "--root", "E1"]), /give one/);
  await assert.rejects(run(null, ["gen", "ukg", "keys", "--key", "E minor", "--chords", "Ezz9"]), /bad chord "Ezz9"/);
  await assert.rejects(run(null, ["gen", "ukg", "bass", "--key", "E minor", "--mode", "bouncy"]), /--mode must be one of pocket, rolling, held/);
  await assert.rejects(run(null, ["gen", "trap", "drums", "--kick", "four"]), /ukg\/house skeleton/);
});

test('gen --key "A major": only A major scale tones on strong beats (bass and keys)', async () => {
  const sc = new Set(scalePcs(parseKey("A major")));
  for (const part of ["bass", "keys"]) {
    let strongSeen = 0;
    for (const s of [1, 2, 3, 4, 5]) {
      const r = await run(null, ["gen", "ukg", part, "--key", "A major", "--bars", "8", "--seed", String(s)]);
      assert.equal(r.key, "A major");
      // a keys seed may stab only offbeats, so strong-beat notes are counted across seeds
      const strong = r.notes.filter((n: any) => Math.abs(n.time - Math.round(n.time)) < 0.03);
      strongSeen += strong.length;
      for (const n of strong) assert.ok(sc.has(n.pitch % 12), `${part} seed ${s}: pitch ${n.pitch} at ${n.time} is off the A major scale`);
      if (part === "keys") for (const n of r.notes) assert.ok(sc.has(n.pitch % 12), `keys seed ${s}: ${n.pitch} is not diatonic`);
    }
    assert.ok(strongSeen > 0, `${part}: some notes land on beats`);
  }
});

test("gen: the header, harmony given vs assumed, --report, and the old --root form with its stderr note", async () => {
  const g = await run(null, ["gen", "ukg", "keys", "--key", "E minor", "--chords", "Em9:2 Cmaj9:2 Am11:2 Bm7:2", "--bars", "8", "--seed", "3", "--report"]);
  assert.deepEqual(Object.keys(g), ["style", "part", "key", "chords", "harmony", "seed", "plan", "bars", "beats", "bpm", "notes", "report"]);
  assert.deepEqual([g.style, g.part, g.key, g.chords, g.harmony, g.seed, g.bars, g.beats, g.bpm], ["ukg", "keys", "E minor", "Em9:2 Cmaj9:2 Am11:2 Bm7:2", "given", 3, 8, 32, 132]);
  assert.equal(g.plan.length, 8);
  assert.equal(g.report.part, "keys");
  assert.deepEqual(g.notes, writePart("ukg", "keys", { bars: 8, seed: 3, key: "E minor", chords: "Em9:2 Cmaj9:2 Am11:2 Bm7:2" }).notes.map((n) => ({ ...n, time: Math.round(n.time * 1e4) / 1e4, duration: Math.round(n.duration * 1e4) / 1e4 })));
  const a = await run(null, ["gen", "ukg", "bass", "--key", "E minor"]);
  assert.equal(a.harmony, "assumed", "no --chords: the style's progression, and the output says so");
  assert.equal(a.report, undefined, "report only with --report");

  const ctx = ctxFor(null);
  const r = await run(null, ["gen", "ukg", "bass", "--root", "F1"], ctx);
  assert.deepEqual([r.key, r.root], ["F minor", "F1"]);
  assert.match(ctx.logs.join("\n"), /--root F1 means F minor, octave 1/);
  const hook = await run(null, ["gen", "ukg", "hook", "--key", "E minor", "--chords", "Em9:2 Cmaj9:2 Am11:2 Bm7:2", "--interplay", "hocket", "--bars", "8"]);
  assert.ok(hook.notes.length > 0 && hook.notes.every((n: any) => n.pitch >= 60));
});

test("gen --legacy reproduces the old generators exactly", async () => {
  const r = await run(null, ["gen", "ukg", "bass", "--legacy", "--root", "F1", "--seed", "5"]);
  seed(5);
  const want = LEGACY_STYLES.ukg.bass(4, "F1");
  assert.deepEqual(r.notes.map((n: any) => [n.pitch, n.time]), want.map((n) => [n.pitch, Math.round(n.time * 1e4) / 1e4]));
  assert.equal(r.legacy, true);
  assert.equal((await run(null, ["gen", "ukg", "keys", "--legacy", "--key", "G minor"])).root, "G1");
  await assert.rejects(run(null, ["gen", "ukg", "keys", "--legacy", "--key", "G major"]), /minor only/);
  await assert.rejects(run(null, ["gen", "ukg", "hook", "--legacy", "--root", "F1"]), /no hook/);
});

// ---- gen --from-set

test("gen --from-set: a confident read supplies key and chords; an unclear one exits 1 with the alternatives", async () => {
  const live = emSet();
  const r = await run(live, ["gen", "ukg", "bass", "--from-set", "--bars", "8"]);
  assert.deepEqual([r.key, r.chords, r.harmony], ["E minor", "Em:2 Am:2 B7:2 Em:2", "given"]);
  assert.deepEqual(r.fromSet, { range: "1-8", read: ["Keys", "Bass"] });
  assert.equal(r.notes[0].pitch % 12, 4, "opens on the read E");
  const hook = await run(live, ["gen", "ukg", "hook", "--from-set", "--bars", "8"]);
  assert.equal(hook.harmony, "given", "hook takes the read's chords");

  // white notes only: C major and A minor tie on the notes - a person picks
  const t = new FakeTrack("Keys");
  t.arrangement.push(clipOf("w", 0, [60, 62, 64, 65, 67, 69, 71].map((p, i) => ({ pitch: p, time: i * 4, duration: 4, velocity: 90 })), 28));
  await assert.rejects(
    run(new FakeLive({ tracks: [t] }), ["gen", "ukg", "bass", "--from-set"]),
    /the set's key is not clear .*C major \(best\), A minor \(0\.712\), G major .*relatives.*Pick one and pass --key/,
  );
  await assert.rejects(run(live, ["gen", "ukg", "bass", "--from-set", "--key", "E minor"]), /drop --key/);
});
