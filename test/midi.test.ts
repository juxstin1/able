import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DRUM, pitch, seed, rand, humanise, swing, hit, writeMidi, readMidi, remapDrumNotes,
  OWN_MARK, FORCE, tagOwned, isOurClip, partitionOverlap, pushClip, clearArrangementRange, replaceArrangementClip, type Note,
} from "../lib/midi.js";
import { FakeTrack, FakeSlot, FakeClip, FakeLive } from "./helpers/fake-live.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "able-midi-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("pitch: Live's C3 = 60, sharps and flats, negative octaves", () => {
  assert.equal(pitch("C3"), 60);
  assert.equal(pitch("C-2"), 0);
  assert.equal(pitch("G8"), 127);
  assert.equal(pitch("F1"), 41);
  assert.equal(pitch("F#1"), 42);
  assert.equal(pitch("Gb1"), 42);
  assert.equal(pitch("Bb2"), pitch("A#2"));
  assert.equal(pitch("Cb3"), pitch("B2"), "Cb3 is B2, not B3");
  assert.equal(pitch("E#3"), pitch("F3"), "E# used to come back as indexOf -1, a B");
  assert.equal(pitch("B#2"), 60);
  assert.equal(pitch("Fb1"), pitch("E1"));
  for (let p = 0; p < 128; p++) {
    const name = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][p % 12] + (Math.floor(p / 12) - 2);
    assert.equal(pitch(name), p, name);
  }
  for (const bad of ["H1", "c3", "C", "C10", "F##1", ""]) assert.throws(() => pitch(bad), /bad note/, bad);
});

test("seed() really reseeds (the Object.assign no-op bug)", () => {
  seed(42);
  const a = [rand(), rand(), rand()];
  seed(42);
  assert.deepEqual([rand(), rand(), rand()], a);
  seed(43);
  assert.notDeepEqual([rand(), rand(), rand()], a);
  for (let i = 0; i < 1000; i++) {
    const r = rand();
    assert.ok(r >= 0 && r < 1);
  }
});

test("humanise keeps velocity in 1..127, time >= 0, and leaves t=0 on the grid", () => {
  seed(1);
  const notes = [hit(36, 0, 127), hit(36, 0.01, 1), hit(36, 1, 64)];
  for (let i = 0; i < 50; i++) {
    const out = humanise(notes, 30, 0.1);
    assert.equal(out[0].time, 0);
    for (const n of out) {
      assert.ok(n.velocity >= 1 && n.velocity <= 127 && Number.isInteger(n.velocity));
      assert.ok(n.time >= 0);
    }
  }
  assert.equal(notes[0].velocity, 127, "input not mutated");
});

test("swing delays only the off-16ths that sit on the grid", () => {
  const notes = [hit(42, 0), hit(42, 0.25), hit(42, 0.5), hit(42, 0.75), hit(42, 0.26)];
  const out = swing(notes, 0.6);
  assert.deepEqual(out.map((n) => n.time), [0, 0.3, 0.5, 0.8, 0.26]);
  assert.deepEqual(swing(notes, 0.5).map((n) => n.time), notes.map((n) => n.time), "0.5 is straight");
});

test("hit() defaults", () => {
  assert.deepEqual(hit(36, 1), { pitch: 36, time: 1, duration: 0.25, velocity: 100 });
});

test("writeMidi -> readMidi round trip (tempo, ppq, muted notes dropped)", () => {
  const notes: Note[] = [
    { pitch: 36, time: 0, duration: 0.25, velocity: 120 },
    { pitch: 42, time: 0.5, duration: 0.125, velocity: 70 },
    { pitch: 60, time: 1, duration: 2, velocity: 90 },
    { pitch: 61, time: 3, duration: 1, velocity: 90, muted: true },
  ];
  const f = writeMidi(path.join(tmp, "rt.mid"), notes, 132);
  assert.equal(f, path.join(tmp, "rt.mid"));
  const back = readMidi(f);
  assert.equal(back.ppq, 480);
  assert.ok(Math.abs(back.bpm! - 132) < 0.01);
  assert.deepEqual(back.notes, notes.slice(0, 3));
});

test("writeMidi: zero-length notes still get a 1-tick note, long deltas use multi-byte VLQ", () => {
  const f = writeMidi(path.join(tmp, "vlq.mid"), [{ pitch: 40, time: 100, duration: 0, velocity: 100 }]);
  const back = readMidi(f).notes;
  assert.equal(back.length, 1);
  assert.equal(back[0].time, 100); // 48000 ticks: a 3-byte delta
  assert.equal(back[0].duration, 1 / 480);
});

test("readMidi: overlapping hits on one pitch are both kept (FIFO per pitch)", () => {
  // note-on 42 @0, note-on 42 @240 (retrigger before the first off), off @480, off @720
  const f = path.join(tmp, "overlap.mid");
  fs.writeFileSync(f, smf(0, 480, [trk([[0, 0x90, 42, 100], [240, 0x90, 42, 80], [240, 0x80, 42, 0], [240, 0x80, 42, 0]])]));
  const n = readMidi(f).notes;
  assert.deepEqual(n.map((x) => [x.time, x.duration, x.velocity]), [[0, 1, 100], [0.5, 1, 80]]);
});

test("readMidi: format 1 with several tracks, running status and note-on velocity 0 as off", () => {
  const f = path.join(tmp, "fmt1.mid");
  const conductor = trkRaw([0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, 0x00, 0xff, 0x2f, 0x00]); // 120 bpm
  // track 2: running status (second note-on has no status byte), off as note-on vel 0, a CC and program change
  const t2 = trkRaw([0x00, 0xb0, 0x07, 0x64, 0x00, 0xc0, 0x05, 0x00, 0x90, 0x24, 0x64, 0x60, 0x26, 0x50, 0x60, 0x24, 0x00, 0x00, 0x26, 0x00, 0x00, 0xff, 0x2f, 0x00]);
  const t3 = trk([[0, 0x90, 60, 90], [192, 0x80, 60, 0]]);
  fs.writeFileSync(f, smf(1, 96, [conductor, t2, t3]));
  const r = readMidi(f);
  assert.equal(r.ppq, 96);
  assert.equal(r.bpm, 120);
  assert.deepEqual(r.notes.map((n) => [n.pitch, n.time, n.duration, n.velocity]).sort((a, b) => a[0] - b[0]), [[36, 0, 2, 100], [38, 1, 1, 80], [60, 0, 2, 90]]);
});

for (const [status, length] of [[0xf0, 3], [0xf7, 128]]) {
  test("readMidi preserves notes and delta times after a " + length + "-byte SysEx event", () => {
    const file = path.join(tmp, "sysex-" + length + ".mid");
    const body = [
      0, 0x90, 60, 100,
      24, status, ...vlq(length), ...Array(length - 1).fill(0x01), 0xf7,
      72, 0x80, 60, 0,
      0, 0x90, 64, 80,
      48, 0x80, 64, 0,
      0, 0xff, 0x2f, 0,
    ];
    fs.writeFileSync(file, smf(0, 96, [trkRaw(body)]));
    assert.deepEqual(readMidi(file).notes, [
      { pitch: 60, time: 0, duration: 1, velocity: 100 },
      { pitch: 64, time: 1, duration: 0.5, velocity: 80 },
    ]);
  });
}

test("readMidi rejects a SysEx payload that would cross into the next track", () => {
  const file = path.join(tmp, "short-sysex.mid");
  fs.writeFileSync(file, smf(1, 96, [trkRaw([0, 0xf0, 6, 0x01]), trk([])]));
  assert.throws(() => readMidi(file), /truncated SysEx/);
});

test("readMidi reports an unsupported event instead of parsing the remaining bytes as notes", () => {
  const file = path.join(tmp, "bad-status.mid");
  fs.writeFileSync(file, smf(0, 96, [trkRaw([0, 0xf4, 0, 0xff, 0x2f, 0])]));
  assert.throws(() => readMidi(file), /unhandled status byte 0xf4/);
});

test("readMidi rejects files that are not MIDI or use SMPTE time", () => {
  const a = path.join(tmp, "not.mid");
  fs.writeFileSync(a, "RIFF....");
  assert.throws(() => readMidi(a), /not a MIDI file/);
  const b = path.join(tmp, "smpte.mid");
  fs.writeFileSync(b, smf(0, 0xe250, [trk([])]));
  assert.throws(() => readMidi(b), /SMPTE/);
});

test("remapDrumNotes moves GM roles onto a kit's pads and leaves other notes alone", () => {
  const pads = { ...DRUM, kick: 48, chat: 50 };
  const out = remapDrumNotes([hit(36, 0), hit(42, 0.5), hit(77, 1)], pads);
  assert.deepEqual(out.map((n) => n.pitch), [48, 50, 77]);
});

// ---- ownership

test("ownership marks: ours, legacy names, foreign", () => {
  assert.equal(OWN_MARK, "​");
  assert.equal(FORCE, false, "tests never run with --force");
  assert.equal(tagOwned("Hats"), "Hats​");
  assert.equal(tagOwned(), "​");
  assert.ok(isOurClip(tagOwned("anything")));
  for (const legacy of ["trap-7", "ukg-drums", "house-1", "boombap-x", "four to the floor", "chop"]) assert.ok(isOurClip(legacy), legacy);
  for (const theirs of ["My Vocal", "trap", "chops", "Four to the floor", "ukg"]) assert.ok(!isOurClip(theirs), theirs);
});

test("partitionOverlap: half-open ranges, ours vs foreign", () => {
  const clips = [
    { id: "a", name: tagOwned("A"), start_time: 0, end_time: 4 },
    { id: "b", name: "Vocal", start_time: 4, end_time: 8 },
    { id: "c", name: tagOwned("C"), start_time: 8, end_time: 12 },
    { id: "d", name: "Pad", start_time: 2, end_time: 10 },
  ];
  const r = partitionOverlap(clips, 4, 8);
  assert.deepEqual(r.ours.map((c) => c.id), [], "a ends at 4 and c starts at 8: neither overlaps [4,8)");
  assert.deepEqual(r.foreign.map((c) => c.id), ["b", "d"]);
  assert.deepEqual(partitionOverlap(clips, 0, 12).ours.map((c) => c.id), ["a", "c"]);
});

test("pushClip writes a new clip, tags it, and replaces only our own clips", async (t) => {
  t.mock.method(console, "error", () => {});
  const tr = new FakeTrack("Drums", [], 3);
  const live = new FakeLive({ tracks: [tr] });
  const notes = [hit(36, 0, 120), { ...hit(42, 1), muted: true }];
  await pushClip(live as any, tr as any, 1, notes, 8, "Beat");
  const c = tr.slots[1].clip!;
  assert.equal(c.raw.name, "Beat​");
  assert.equal(c.raw.end_time - c.raw.start_time, 8);
  assert.deepEqual(c.notes, [{ pitch: 36, time: 0, duration: 0.25, velocity: 120, muted: false }, { pitch: 42, time: 1, duration: 0.25, velocity: 100, muted: true }]);

  await pushClip(live as any, tr as any, 1, [hit(38, 0)], 4, "Beat 2");
  assert.equal(tr.slots[1].clip!.raw.name, "Beat 2​", "our clip regenerated in place");

  tr.slots[2] = new FakeSlot(new FakeClip("Justin's take", 0, 4));
  await assert.rejects(pushClip(live as any, tr as any, 2, [hit(38, 0)], 4), /refusing to overwrite "Justin's take" in slot 2 \(scene 3\) on "Drums"/);
  assert.equal(tr.slots[2].clip!.raw.name, "Justin's take", "foreign clip untouched");
  await pushClip(live as any, tr as any, 2, [hit(38, 0)], 4, "x", { force: true });
  assert.equal(tr.slots[2].clip!.raw.name, "x​");
});

test("pushClip waits briefly for a lagging clip slot", async () => {
  const tr = new FakeTrack("Drums", [], 1);
  setTimeout(() => tr.slots.push(new FakeSlot()), 100);
  await pushClip(new FakeLive() as any, tr as any, 1, [hit(36, 0)], 4);
  assert.ok(tr.slots[1].clip);
});

test("clearArrangementRange: foreign clips stop everything, skipForeign leaves them, force takes them", async () => {
  const mk = () => {
    const tr = new FakeTrack("Bass");
    tr.arrangement = [new FakeClip(tagOwned("ours"), 0, 8), new FakeClip("theirs", 4, 4), new FakeClip(tagOwned("later"), 16, 4)];
    return tr;
  };
  let tr = mk();
  await assert.rejects(clearArrangementRange(tr as any, 0, 8), /refusing to delete "theirs" \(beats 4-8\) on "Bass"/);
  assert.deepEqual(tr.deleted, [], "nothing deleted before the refusal");

  tr = mk();
  assert.equal(await clearArrangementRange(tr as any, 0, 8, { skipForeign: true }), 1);
  assert.deepEqual(tr.arrangement.map((c) => c.raw.name), ["theirs", tagOwned("later")]);

  tr = mk();
  assert.equal(await clearArrangementRange(tr as any, 0, 8, { force: true }), 2);
  assert.deepEqual(tr.arrangement.map((c) => c.raw.name), [tagOwned("later")]);
});

test("clearArrangementRange uses timeline start/end, not loop length", async () => {
  const tr = new FakeTrack("Bass");
  const looped = new FakeClip(tagOwned("loop"), 0, 16); // a 4-beat loop extended to 16 beats on the timeline
  tr.arrangement = [looped];
  assert.equal(await clearArrangementRange(tr as any, 12, 4), 1);
});

test("replaceArrangementClip clears our overlap, then writes a tagged clip", async () => {
  const tr = new FakeTrack("Keys");
  tr.arrangement = [new FakeClip(tagOwned("old"), 0, 4)];
  const c = (await replaceArrangementClip(tr as any, 0, 8, [hit(60, 0)], "new")) as unknown as FakeClip;
  assert.deepEqual(tr.arrangement.map((x) => x.raw.name), ["new​"]);
  assert.equal(c.notes.length, 1);
});

// ---- tiny SMF builders for reader tests
function vlq(n: number): number[] {
  const b = [n & 0x7f];
  while ((n >>= 7) > 0) b.unshift((n & 0x7f) | 0x80);
  return b;
}
function trk(events: [number, number, number, number][]): Buffer {
  const body: number[] = [];
  for (const [d, s, a, b] of events) body.push(...vlq(d), s, a, b);
  body.push(0x00, 0xff, 0x2f, 0x00);
  return trkRaw(body);
}
function trkRaw(body: number[]): Buffer {
  const h = Buffer.alloc(8);
  h.write("MTrk", 0, "ascii");
  h.writeUInt32BE(body.length, 4);
  return Buffer.concat([h, Buffer.from(body)]);
}
function smf(format: number, division: number, tracks: Buffer[]): Buffer {
  const h = Buffer.alloc(14);
  h.write("MThd", 0, "ascii");
  h.writeUInt32BE(6, 4);
  h.writeUInt16BE(format, 8);
  h.writeUInt16BE(tracks.length, 10);
  h.writeUInt16BE(division, 12);
  return Buffer.concat([h, ...tracks]);
}
