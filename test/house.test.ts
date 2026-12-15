// Housekeeping commands (lib/cli/house.ts): clear, mute, log, and the journal rules the daemon uses.
// Imported from a sandbox because `log` reads out/able-journal.jsonl and these tests write one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { makeSandbox } from "./helpers/sandbox.js";
import { FakeLive, FakeTrack, FakeSlot, FakeClip } from "./helpers/fake-live.js";

const sb = makeSandbox();
test.after(() => sb.cleanup());
const cli = await sb.import<typeof import("../lib/cli/index.js")>("lib/cli/index.ts");
const house = await sb.import<typeof import("../lib/cli/house.js")>("lib/cli/house.ts");
const { OWN_MARK } = await sb.import<typeof import("../lib/midi.js")>("lib/midi.ts");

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
      throw new Error("not wired");
    },
  };
  return ctx;
}
const run = (live: FakeLive | null, argv: string[]): Promise<any> => cli.lookup(argv[0])!.run(argv.slice(1), ctxFor(live));

/** "Bass": own clips at bars 1-4 and 9-12, a foreign one at bars 5-8 and one overlapping bar 12-13; Session: own in slot 0, foreign in slot 1. */
function setLive() {
  const bass = new FakeTrack("Bass", [], 3);
  bass.arrangement = [
    new FakeClip("ukg-7 bass" + OWN_MARK, 0, 16),
    new FakeClip("my riff", 16, 16),
    new FakeClip("later" + OWN_MARK, 32, 16),
    new FakeClip("his edit", 44, 8),
  ];
  bass.slots[0] = new FakeSlot(new FakeClip("Sub" + OWN_MARK, 0, 8));
  bass.slots[1] = new FakeSlot(new FakeClip("hand played", 0, 8));
  return { live: new FakeLive({ tracks: [new FakeTrack("Drums", [], 3), bass, new FakeTrack("Keys"), new FakeTrack("Vox", [], 0, false)], scenes: 3 }), bass };
}
const names = (t: FakeTrack) => t.arrangement.map((c) => c.raw.name.replace(OWN_MARK, ""));

test("an undo step that fails to open never attempts a close", async (t) => {
  const live = new FakeLive();
  t.mock.method(live.song, "beginUndoStep", async () => { throw new Error("unavailable"); });
  assert.equal(await house.openUndoStep(ctxFor(live)), null);
  assert.deepEqual(live.undoSteps, []);
});

test("a hung undo closer logs the timeout without hiding the original error", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const live = new FakeLive();
  const ctx = ctxFor(live);
  const logs: string[] = [];
  ctx.log = (s: string) => logs.push(s);
  t.mock.method(live.song, "endUndoStep", () => new Promise<void>(() => {}));
  const close = await house.openUndoStep(ctx);
  assert.ok(close);
  const original = new Error("write failed");
  const finish = (async () => {
    try { throw original; } finally { await close(); }
  })();
  t.mock.timers.tick(3000);
  await assert.rejects(finish, original);
  assert.match(logs[0], /could not close.*no answer in 3s/);
});

// ---- clear

test("clear --bar: removes our clips overlapping the range, leaves foreign ones and lists them", async () => {
  const { live, bass } = setLive();
  const r = await run(live, ["clear", "Bass", "--bar", "1", "--bars", "8"]);
  assert.deepEqual(r.removed, [{ where: "arrangement", name: "ukg-7 bass", bar: 1, start: 0, end: 16 }]);
  assert.deepEqual(r.skipped_foreign, [{ where: "arrangement", name: "my riff", bar: 5, start: 16, end: 32 }]);
  assert.match(r.note, /--force/);
  assert.deepEqual(names(bass), ["my riff", "later", "his edit"]);
  assert.equal(bass.slots[0].clip?.raw.name, "Sub" + OWN_MARK, "--bar never touches Session");
});

test("clear --bar: a clip that only overlaps the range's edge counts (timeline span, not start)", async () => {
  const { live, bass } = setLive();
  const r = await run(live, ["clear", "Bass", "--bar", "12"]); // --bars defaults to 1: beats 44-48
  assert.deepEqual(r.removed.map((x: any) => x.name), ["later"], "starts at bar 9 but runs into bar 12");
  assert.deepEqual(r.skipped_foreign.map((x: any) => x.name), ["his edit"]);
  assert.deepEqual(names(bass), ["ukg-7 bass", "my riff", "his edit"]);
});

test("clear --force removes foreign clips too", async () => {
  const { live, bass } = setLive();
  const r = await run(live, ["clear", "Bass", "--bar", "1", "--bars", "8", "--force"]);
  assert.deepEqual(r.removed.map((x: any) => x.name), ["ukg-7 bass", "my riff"]);
  assert.deepEqual(r.skipped_foreign, []);
  assert.deepEqual(names(bass), ["later", "his edit"]);
  const s = await run(live, ["clear", "Bass", "--slot", "1", "--force"]);
  assert.deepEqual(s.removed, [{ where: "session", slot: 1, scene: 2, name: "hand played" }]);
  assert.equal(bass.slots[1].clip, null);
});

test("clear --slot: our Session clip goes, a foreign one stays; an empty slot is a no-op", async () => {
  const { live, bass } = setLive();
  assert.deepEqual((await run(live, ["clear", "Bass", "--slot", "0"])).removed, [{ where: "session", slot: 0, scene: 1, name: "Sub" }]);
  assert.equal(bass.slots[0].clip, null);
  const f = await run(live, ["clear", "Bass", "--slot", "1"]);
  assert.deepEqual(f.removed, []);
  assert.deepEqual(f.skipped_foreign, [{ where: "session", slot: 1, scene: 2, name: "hand played" }]);
  assert.equal(bass.slots[1].clip?.raw.name, "hand played");
  assert.deepEqual(await run(live, ["clear", "Bass", "--slot", "2"]), { track: "Bass", removed: [], skipped_foreign: [] });
  await assert.rejects(run(live, ["clear", "Bass", "--slot", "3"]), /no slot 3 \(there are 3/);
  assert.equal(bass.arrangement.length, 4, "--slot never touches the Arrangement");
});

test("clear --all-own: every own clip, Arrangement and Session; nothing foreign", async () => {
  const { live, bass } = setLive();
  const r = await run(live, ["clear", "1", "--all-own"]);
  assert.equal(r.track, "Bass");
  assert.deepEqual(r.removed.map((x: any) => `${x.where}:${x.name}`), ["arrangement:ukg-7 bass", "arrangement:later", "session:Sub"]);
  assert.deepEqual(r.skipped_foreign.map((x: any) => `${x.where}:${x.name}`), ["arrangement:my riff", "arrangement:his edit", "session:hand played"]);
  assert.deepEqual(names(bass), ["my riff", "his edit"]);
  assert.equal(bass.slots[0].clip, null);
  assert.equal(bass.slots[1].clip?.raw.name, "hand played");
});

test("clear: bad arguments fail before Live is touched", async () => {
  for (const [argv, re] of [
    [["Bass"], /able clear <track>/],
    [["Bass", "--bar", "1", "--slot", "0"], /able clear <track>/],
    [["Bass", "--bars", "2"], /able clear <track>/],
    [["Bass", "Drums", "--all-own"], /able clear <track>/],
    [["Bass", "--all-own", "--force"], /--force does not apply/],
    [["Bass", "--bar", "0"], /--bar is 1-based/],
    [["Bass", "--bar", "1", "--bars", "0"], /--bars must be > 0/],
    [["Bass", "--slot", "-1"], /--slot is a 0-based index/],
  ] as [string[], RegExp][]) {
    const ctx = ctxFor(new FakeLive());
    await assert.rejects(cli.lookup("clear")!.run(argv, ctx), re, argv.join(" "));
    assert.equal(ctx.liveCalls, 0, argv.join(" "));
  }
  await assert.rejects(run(setLive().live, ["clear", "master", "--all-own"]), /master track has no clips/);
});

// ---- mute

test("mute: the named tracks, with before/after", async () => {
  const { live } = setLive();
  live.tracks[2].raw.mute = true;
  const r = await run(live, ["mute", "Bass", "2"]);
  assert.deepEqual(r, {
    mute: true,
    changed: 1,
    tracks: [
      { i: 1, name: "Bass", before: false, after: true },
      { i: 2, name: "Keys", before: true, after: true },
    ],
  });
  assert.deepEqual(live.tracks.map((t) => t.raw.mute), [false, true, true, false]);
});

test("mute --except mutes every track NOT named; --off unmutes", async () => {
  const { live } = setLive();
  const r = await run(live, ["mute", "Bass", "--except"]);
  assert.deepEqual(r.tracks.map((t: any) => t.name), ["Drums", "Keys", "Vox"]);
  assert.deepEqual(live.tracks.map((t) => t.raw.mute), [true, false, true, true]);
  const off = await run(live, ["mute", "Drums", "Vox", "--off"]);
  assert.deepEqual(off.tracks, [
    { i: 0, name: "Drums", before: true, after: false },
    { i: 3, name: "Vox", before: true, after: false },
  ]);
  assert.deepEqual(live.tracks.map((t) => t.raw.mute), [false, false, true, false]);
  await run(live, ["mute", "Bass", "--except", "--off"]);
  assert.deepEqual(live.tracks.map((t) => t.raw.mute), [false, false, false, false]);
});

test("mute: one bad ref fails before anything is muted", async () => {
  const { live } = setLive();
  await assert.rejects(run(live, ["mute", "Bass", "Nope"]), /no track "Nope"/);
  await assert.rejects(run(live, ["mute", "master"]), /master track has no mute/);
  await assert.rejects(run(live, ["mute"]), /able mute <ref>/);
  assert.ok(live.tracks.every((t) => !t.raw.mute));
});

// ---- journal rules + log

test("mayWrite: a read-only allowlist; anything else (including future commands) is journaled", () => {
  for (const c of ["status", "track", "params", "find", "tags", "get", "clips", "help", "gen", "levels", "liked", "harmony", "log", "daemon"]) assert.equal(house.mayWrite([c], null), false, c);
  for (const c of ["set", "tune", "notes", "new-track", "load", "fire", "tempo", "clear", "mute", "raw", "some-future-command"]) assert.equal(house.mayWrite([c], null), true, c);
  assert.equal(house.mayWrite(["batch"], JSON.stringify([["get", "song.tempo"], { argv: ["status"] }])), false, "an all-read batch");
  assert.equal(house.mayWrite(["batch"], JSON.stringify([["get", "song.tempo"], { argv: ["notes", "Bass", "--slot", "0"], stdin: [{ pitch: 41, time: 0 }] }])), true);
  assert.equal(house.mayWrite(["batch"], "{not json"), true, "unparseable counts as writing");
});

test("journalEntry: time, argv, ok, a short result or the error, batch steps", () => {
  const e = house.journalEntry(["set", "song.tempo", "130"], null, { ok: true, result: { set: "song.tempo", value: 130 } }, 12);
  assert.deepEqual({ ...e, t: "T" }, { t: "T", argv: ["set", "song.tempo", "130"], ok: true, ms: 12, result: '{"set":"song.tempo","value":130}' });
  assert.ok(!Number.isNaN(Date.parse(e.t)));
  const long = house.journalEntry(["notes", "Bass"], null, { ok: true, result: { x: "y".repeat(500) } }, 1);
  assert.equal(long.result!.length, 200);
  assert.ok(long.result!.endsWith("..."));
  const b = house.journalEntry(["batch"], JSON.stringify([["tempo", "124"], { argv: ["notes", "Bass", "--slot", "0"], stdin: [] }]), { ok: false, error: "step 1 failed" }, 3);
  assert.deepEqual(b.steps, [["tempo", "124"], ["notes", "Bass", "--slot", "0"]]);
  assert.equal(b.error, "step 1 failed");
  assert.equal(b.result, undefined);
});

test("log: the last N journal lines, oldest first; empty before anything was written", async () => {
  assert.equal(house.JOURNAL, sb.p("out", "able-journal.jsonl"), "the sandbox's journal, never the real one");
  assert.deepEqual(await run(null, ["log"]), []);
  for (let i = 0; i < 12; i++) house.appendJournal(house.journalEntry(["tempo", String(100 + i)], null, { ok: true, result: { tempo: 100 + i } }, 1));
  const all = await run(null, ["log"]);
  assert.equal(all.length, 10, "default --last 10");
  assert.deepEqual(all[0].argv, ["tempo", "102"]);
  assert.deepEqual(all.at(-1).argv, ["tempo", "111"]);
  assert.deepEqual((await run(null, ["log", "--last", "2"])).map((e: any) => e.argv[1]), ["110", "111"]);
  fs.appendFileSync(house.JOURNAL, "garbage\n");
  assert.deepEqual((await run(null, ["log", "--last", "1"]))[0], { unreadable: "garbage" });
  await assert.rejects(run(null, ["log", "--last", "0"]), /--last must be a whole number/);
  await assert.rejects(run(null, ["log", "extra"]), /able log/);
});
