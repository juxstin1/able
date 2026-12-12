// Arrangement first (docs/specs/01): `able notes --bar` tiling and --bar auto, `able arrange`
// (lib/arrange.ts) and the "show what was made" view/playhead move. Live is the fake; the CLI is
// imported from a sandbox like test/cli.test.ts, so nothing here reads or writes the real repo caches.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeSandbox } from "./helpers/sandbox.js";
import { FakeLive, FakeTrack, FakeSlot, FakeClip, type FakeNote } from "./helpers/fake-live.js";

const sb = makeSandbox();
test.after(() => sb.cleanup());
const cli = await sb.import<typeof import("../lib/cli/index.js")>("lib/cli/index.ts");
const { OWN_MARK, tileNotes } = await sb.import<typeof import("../lib/midi.js")>("lib/midi.ts");
const { nextFreeBar, parseSong } = await sb.import<typeof import("../lib/arrange.js")>("lib/arrange.ts");

function ctxFor(live: FakeLive | null, stdin: string | null = null) {
  const ctx: any = {
    cwd: sb.dir,
    stdin,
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
const run = (live: FakeLive | null, argv: string[], stdin: string | null = null, ctx = ctxFor(live, stdin)): Promise<any> => cli.lookup(argv[0])!.run(argv.slice(1), ctx);
const quiet = (t: any) => t.mock.method(console, "error", () => {});
const shape = (n: FakeNote) => [n.pitch, n.duration, n.velocity, !!n.muted];

// Off-grid times and odd velocities: what a humanised 2-bar loop looks like.
const LOOP = { beats: 8, notes: [
  { pitch: 41, time: 0, duration: 0.5, velocity: 97 },
  { pitch: 43, time: 1.513, duration: 0.25, velocity: 88 },
  { pitch: 44, time: 6.987, duration: 0.9, velocity: 101 },
] };

// ---- tileNotes (lib/midi.ts)

test("tileNotes: exact shifted copies, cut at the loop end; one copy is the input untouched", () => {
  const ns = [{ pitch: 36, time: 0, duration: 0.25, velocity: 100 }, { pitch: 38, time: 3.5, duration: 1, velocity: 90 }, { pitch: 42, time: 4.2, duration: 0.25, velocity: 80 }];
  assert.deepEqual(tileNotes(ns, 4, 1), ns, "one copy: as given, even past the loop end");
  const t = tileNotes(ns, 4, 3);
  assert.equal(t.length, 6, "the note starting past the loop end is dropped from every copy");
  assert.deepEqual(t.map((n) => [n.pitch, n.time, n.duration]), [[36, 0, 0.25], [38, 3.5, 0.5], [36, 4, 0.25], [38, 7.5, 0.5], [36, 8, 0.25], [38, 11.5, 0.5]]);
  assert.throws(() => tileNotes(ns, 0, 2), /loop length must be > 0/);
  assert.throws(() => tileNotes(ns, 4, 1.5), /copies must be a whole number/);
});

// ---- notes --bar: tiling

test("notes --repeat 4: ONE clip of 4L bars; copy k is copy 1 shifted by k*L*4 beats, no re-humanise", async () => {
  const live = new FakeLive({ tracks: [new FakeTrack("Bass")] });
  const r = await run(live, ["notes", "Bass", "--bar", "5", "--repeat", "4", "--name", "Sub"], JSON.stringify(LOOP));
  assert.deepEqual({ track: r.track, bar: r.bar, bars: r.bars, clip: r.clip, copies: r.copies, notes: r.notes }, { track: "Bass", bar: 5, bars: 8, clip: "Sub", copies: 4, notes: 12 });
  const clips = live.tracks[0].arrangement;
  assert.equal(clips.length, 1, "one clip, not four");
  const c = clips[0];
  assert.deepEqual([c.raw.start_time, c.raw.end_time], [16, 48]);
  assert.equal(c.raw.name, "Sub" + OWN_MARK, "carries OWN_MARK");
  const L = 8;
  const copy = (k: number) => c.notes.filter((n) => n.time >= k * L && n.time < (k + 1) * L);
  assert.deepEqual(copy(0), LOOP.notes.map((n) => ({ ...n, muted: false })), "copy 1 is the input, untouched");
  for (let k = 1; k < 4; k++) {
    assert.equal(copy(k).length, 3);
    assert.deepEqual(copy(k).map(shape), copy(0).map(shape), `copy ${k + 1}: same pitches, lengths, velocities`);
    assert.deepEqual(copy(k).map((n) => n.time), copy(0).map((n) => n.time + k * L), `copy ${k + 1}: shifted by ${k * L} beats`);
  }
});

test("notes: an object with a notes field (round-2 gen shape) works; --bars sets the loop", async () => {
  const live = new FakeLive({ tracks: [new FakeTrack("Keys")] });
  const g = { key: "F minor", chords: ["Fm", "Db"], seed: 3, plan: [{ bar: 1 }], notes: [{ pitch: "F3", time: 0, duration: 2 }] };
  const r = await run(live, ["notes", "Keys", "--bar", "1", "--bars", "1", "--repeat", "3"], JSON.stringify(g));
  assert.deepEqual([r.bars, r.copies, r.notes], [3, 3, 3]);
  assert.deepEqual(live.tracks[0].arrangement[0].notes.map((n) => n.time), [0, 4, 8]);
  // `bars` on the input (no beats) is the loop length when no flag says otherwise
  const live2 = new FakeLive({ tracks: [new FakeTrack("Keys")] });
  const r2 = await run(live2, ["notes", "Keys", "--bar", "1", "--repeat", "2"], JSON.stringify({ bars: 2, notes: g.notes }));
  assert.deepEqual([r2.bars, live2.tracks[0].arrangement[0].raw.end_time], [4, 16]);
});

test("notes --to-bar E: repeats up to bar E (exclusive); refuses a span that is not whole loops", async () => {
  const live = new FakeLive({ tracks: [new FakeTrack("Bass")] });
  const one = JSON.stringify([{ pitch: 41, time: 0 }]);
  const r = await run(live, ["notes", "Bass", "--bar", "3", "--bars", "1", "--to-bar", "7"], one);
  assert.deepEqual([r.bar, r.bars, r.copies], [3, 4, 4]);
  assert.deepEqual([live.tracks[0].arrangement[0].raw.start_time, live.tracks[0].arrangement[0].raw.end_time], [8, 24]);
  await assert.rejects(run(live, ["notes", "Bass", "--bar", "9", "--bars", "2", "--to-bar", "12"], one), /3 bars, not a whole number of 2-bar loops; try --to-bar 11 or 13/);
  await assert.rejects(run(live, ["notes", "Bass", "--bar", "9", "--to-bar", "9"], one), /must be after the start bar 9/);
  assert.equal(live.tracks[0].arrangement.length, 1, "the refused writes left nothing");
});

test("notes: flag errors are caught before Live is touched", async () => {
  const one = JSON.stringify([{ pitch: 41, time: 0 }]);
  for (const [argv, re] of [
    [["--slot", "0", "--repeat", "2"], /--repeat \/ --to-bar need --bar/],
    [["--bar", "1", "--repeat", "2", "--to-bar", "5"], /alternatives; give one/],
    [["--bar", "1", "--repeat", "0"], /--repeat must be a whole number >= 1/],
    [["--bar", "1", "--bars", "2", "--len", "8"], /--bars and --len both/],
    [["--bar", "soon"], /--bar must be a bar number or "auto"/],
    [["--bar", "0"], /--bar is 1-based/],
  ] as [string[], RegExp][]) {
    const ctx = ctxFor(null, one);
    await assert.rejects(run(null, ["notes", "Bass", ...argv], one, ctx), re, argv.join(" "));
    assert.equal(ctx.liveCalls, 0, argv.join(" "));
  }
  await assert.rejects(run(null, ["notes", "Bass", "--bar", "1"], JSON.stringify({ notes: "x" })), /an object with a "notes" array/);
});

// ---- notes --bar auto

test("--bar auto: one empty bar after the latest clip end on ANY track, foreign clips included", async () => {
  const drums = new FakeTrack("Drums");
  drums.arrangement.push(new FakeClip("ukg-7 drums" + OWN_MARK, 0, 32));
  const keys = new FakeTrack("Keys");
  const theirs = new FakeClip("my keys", 16, 21); // ends at beat 37: a quarter into bar 10
  keys.arrangement.push(theirs);
  const live = new FakeLive({ tracks: [drums, keys, new FakeTrack("Bass")] });
  const r = await run(live, ["notes", "Bass", "--bar", "auto", "--repeat", "2"], JSON.stringify([{ pitch: 41, time: 0 }]));
  assert.equal(r.bar, 12, "bar 10 holds the clip end, bar 11 is the first whole bar after it, bar 12 leaves one empty");
  const c = live.tracks[2].arrangement[0];
  assert.deepEqual([c.raw.start_time, c.raw.end_time], [44, 52]);
  assert.deepEqual([theirs.raw.name, theirs.raw.start_time, theirs.raw.end_time, keys.arrangement.length], ["my keys", 16, 37, 1], "foreign clip untouched");
  assert.equal(r.where, "arrangement bar 12");
});

test("nextFreeBar: bar 1 in an empty Arrangement; a clip ending on a bar line leaves exactly one bar", async () => {
  assert.equal(await nextFreeBar(new FakeLive({ tracks: [new FakeTrack("A")] }) as any), 1);
  const t = new FakeTrack("A");
  t.arrangement.push(new FakeClip("x", 0, 32)); // bars 1-8
  assert.equal(await nextFreeBar(new FakeLive({ tracks: [t] }) as any), 10);
  assert.equal(await nextFreeBar(new FakeLive({ tracks: [t] }) as any, 0), 9);
});

// ---- ownership

test("notes --bar: a foreign clip in range is refused and left exactly as it was; --force replaces it", async (t) => {
  quiet(t);
  const bass = new FakeTrack("Bass");
  const theirs = new FakeClip("hand-played", 8, 8);
  theirs.notes = [{ pitch: 40, time: 0, duration: 1, velocity: 64 }];
  bass.arrangement.push(theirs);
  const live = new FakeLive({ tracks: [bass] });
  const one = JSON.stringify([{ pitch: 41, time: 0 }]);
  await assert.rejects(run(live, ["notes", "Bass", "--bar", "2", "--repeat", "2"], one), /refusing to delete "hand-played" \(beats 8-16\)/);
  assert.deepEqual(bass.arrangement, [theirs]);
  assert.deepEqual([theirs.raw.name, theirs.raw.start_time, theirs.raw.end_time, theirs.notes.length], ["hand-played", 8, 16, 1]);
  assert.deepEqual(bass.deleted, []);
  assert.equal(live.view, "Session", "a refused write shows nothing");

  // our own clip in the range is replaced without --force (a rerun is idempotent)
  await run(live, ["notes", "Bass", "--bar", "1", "--repeat", "2"], one);
  await run(live, ["notes", "Bass", "--bar", "1", "--repeat", "2"], one);
  assert.equal(bass.arrangement.filter((c) => c.raw.start_time === 0).length, 1);

  await run(live, ["notes", "Bass", "--bar", "3", "--force"], one);
  assert.ok(!bass.arrangement.includes(theirs), "--force replaced it");
  assert.equal(bass.arrangement.find((c) => c.raw.start_time === 8)!.raw.name, OWN_MARK);
});

// ---- show what was made

test("an Arrangement write shows the Arranger at the first written bar - only while stopped, never plays", async () => {
  const one = JSON.stringify([{ pitch: 41, time: 0 }]);
  const live = new FakeLive({ tracks: [new FakeTrack("Bass")] });
  await run(live, ["notes", "Bass", "--bar", "9"], one);
  assert.deepEqual([live.view, live.songTime], ["Arranger", 32]);

  const playing = new FakeLive({ tracks: [new FakeTrack("Bass")] });
  playing.playing = true;
  playing.songTime = 100;
  await run(playing, ["notes", "Bass", "--bar", "9"], one);
  assert.deepEqual([playing.view, playing.songTime], ["Session", 100], "a moving playhead is left alone");
  assert.equal(playing.tracks[0].arrangement.length, 1, "the write still happened");

  const noView = new FakeLive({ tracks: [new FakeTrack("Bass")] });
  delete (noView as any).application;
  const r = await run(noView, ["notes", "Bass", "--bar", "2"], one);
  assert.equal(r.bar, 2, "no view API: skipped silently");

  for (const l of [live, playing, noView]) assert.ok(!l.calls.includes("startPlaying"));
});

// ---- able arrange

function arrangeSet() {
  const drumLoop = new FakeClip("ukg-7 drums" + OWN_MARK, 0, 4); // 1 bar, ours
  drumLoop.notes = [{ pitch: 36, time: 0, duration: 0.25, velocity: 100 }];
  const drums = new FakeTrack("Drums", [], 2);
  drums.slots[0] = new FakeSlot(drumLoop);
  const bass = new FakeTrack("Bass", [], 2);
  bass.slots[0] = new FakeSlot(new FakeClip("hand bass", 0, 8)); // 2 bars, hand-made in Session
  const keys = new FakeTrack("Keys", [], 2);
  keys.slots[1] = new FakeSlot(new FakeClip("pads", 0, 16)); // 4 bars
  return new FakeLive({ tracks: [drums, bass, keys], scenes: 2 });
}
const SONG = "sections:\n  - name: Intro\n    scene: 1\n    bars: 4\n  - name: Drop\n    scene: 2\n    bars: 4\n";
const nothingWritten = (live: FakeLive) => live.tracks.every((t) => t.arrangement.length === 0 && t.deleted.length === 0) && live.view === "Session";

test("arrange --dry-run: the plan (section, bars, which clip goes where) and nothing written", async () => {
  sb.write("songs/t.yaml", SONG);
  const live = arrangeSet();
  const r = await run(live, ["arrange", "songs/t.yaml", "--dry-run"]);
  assert.equal(r.dryRun, true);
  assert.deepEqual(r.placed, [
    { section: "Intro", track: "Drums", clip: "ukg-7 drums", bar: 1, bars: 4, copies: 4 },
    { section: "Intro", track: "Bass", clip: "hand bass", bar: 1, bars: 4, copies: 2 },
    { section: "Drop", track: "Keys", clip: "pads", bar: 5, bars: 4, copies: 1 },
  ]);
  assert.deepEqual(r.skipped, [{ section: "Intro", tracks: ["Keys"] }, { section: "Drop", tracks: ["Drums", "Bass"] }]);
  assert.deepEqual([r.replaced, r.endBar], [0, 9]);
  assert.ok(nothingWritten(live));
});

test("arrange: tiles each scene clip into the Arrangement, tags it ours, shows it; a rerun replaces only ours", async () => {
  sb.write("songs/t.yaml", SONG);
  const live = arrangeSet();
  const r = await run(live, ["arrange", "songs/t.yaml", "--start", "3"]);
  const [drums, bass, keys] = live.tracks;
  assert.deepEqual(drums.arrangement.map((c) => c.raw.start_time), [8, 12, 16, 20]);
  assert.ok(drums.arrangement.every((c) => c.raw.name === "ukg-7 drums" + OWN_MARK && c.notes.length === 1));
  assert.deepEqual(bass.arrangement.map((c) => [c.raw.start_time, c.raw.name]), [[8, "hand bass" + OWN_MARK], [16, "hand bass" + OWN_MARK]], "hand-made Session clip is tagged ours once placed");
  assert.deepEqual(keys.arrangement.map((c) => [c.raw.start_time, c.raw.end_time]), [[24, 40]]);
  assert.deepEqual([r.endBar, r.replaced, r.placed[0].bar], [11, 0, 3]);
  assert.deepEqual([live.view, live.songTime], ["Arranger", 8]);

  const again = await run(live, ["arrange", "songs/t.yaml", "--start", "3"]);
  assert.equal(again.replaced, 7);
  assert.deepEqual(live.tracks.map((t) => t.arrangement.length), [4, 2, 1], "idempotent");
});

test("arrange: a bad yaml fails before Live is touched; a bad plan fails before any write", async (t) => {
  quiet(t);
  const bad: [string, RegExp][] = [
    ["sections:\n  - name: Intro\n    scene: 1\n    bars: 0\n", /section 1 \("Intro"\): bars must be a positive number/],
    ["sections:\n  - name: Intro\n    scene: 0\n    bars: 4\n", /scene must be a whole number >= 1/],
    ["sections: []\n", /no sections/],
    ["sections: [\n", /not valid YAML/],
  ];
  for (const [text, re] of bad) {
    sb.write("songs/bad.yaml", text);
    const live = arrangeSet();
    const ctx = ctxFor(live);
    await assert.rejects(run(live, ["arrange", "songs/bad.yaml"], null, ctx), re);
    assert.equal(ctx.liveCalls, 0, `${re}: Live untouched`);
  }
  await assert.rejects(run(arrangeSet(), ["arrange", "songs/nope.yaml"]), /songs\/nope.yaml: no such file/);
  await assert.rejects(run(arrangeSet(), ["arrange", "songs/t.yaml", "--start", "0"]), /--start must be a whole bar number >= 1/);

  // valid yaml, but the set cannot honour it: nothing is written, and our old clips are not deleted
  const live = arrangeSet();
  live.tracks[0].arrangement.push(new FakeClip("old" + OWN_MARK, 0, 4));
  sb.write("songs/missing-scene.yaml", "sections:\n  - name: Intro\n    scene: 9\n    bars: 4\n");
  await assert.rejects(run(live, ["arrange", "songs/missing-scene.yaml"]), /scene 9 does not exist \(the set has 2\)/);
  sb.write("songs/too-short.yaml", "sections:\n  - name: Intro\n    scene: 1\n    bars: 1\n");
  await assert.rejects(run(live, ["arrange", "songs/too-short.yaml"]), /nothing written\. 1 problem\(s\):\n {2}"Intro" \/ "Bass": clip is 8 beats, section is 4 beats .* longer than the section/);
  assert.deepEqual(live.tracks.map((t) => [t.arrangement.length, t.deleted.length]), [[1, 0], [0, 0], [0, 0]]);
  assert.equal(live.view, "Session");
});

test("arrange: a foreign Arrangement clip in the way aborts the whole build; --force replaces it", async () => {
  sb.write("songs/t.yaml", SONG);
  const live = arrangeSet();
  const theirs = new FakeClip("his keys", 20, 4);
  live.tracks[2].arrangement.push(theirs);
  await assert.rejects(run(live, ["arrange", "songs/t.yaml"]), /"Drop" \/ "Keys": would overlap "his keys" \(beats 20-24\), not made by these tools/);
  assert.deepEqual(live.tracks.map((t) => t.arrangement.length), [0, 0, 1]);
  assert.equal(live.tracks[2].arrangement[0], theirs);
  const r = await run(live, ["arrange", "songs/t.yaml", "--force"]);
  assert.equal(r.replaced, 1);
  assert.ok(!live.tracks[2].arrangement.includes(theirs));
});

test("parseSong: names default, numbers kept", () => {
  assert.deepEqual(parseSong("sections:\n  - scene: 2\n    bars: 8\n"), [{ name: "section 1", scene: 2, bars: 8 }]);
});

test("help reads: notes, arrange", async () => {
  const n: string = await run(null, ["help", "notes"]);
  assert.match(n, /--bar auto = the first whole bar after the last Arrangement clip/);
  assert.match(n, /--repeat K \| --to-bar E/);
  assert.match(await run(null, ["help", "arrange"]), /able arrange <song\.yaml> \[--start 1\] \[--dry-run\]/);
});
