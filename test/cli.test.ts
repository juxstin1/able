// The `able` commands (lib/cli/*), run the way the daemon runs them: run(args, ctx) with ctx.live()
// handing back a fake Live. Imported from a sandbox because gen/clips resolve drum kits, which reads
// the Ableton library and writes out/kits.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import { makeSandbox } from "./helpers/sandbox.js";
import { FakeLive, FakeTrack, FakeDevice, FakeParam, FakeSlot, FakeClip } from "./helpers/fake-live.js";
import { writeMidi } from "../lib/midi.js";

const sb = makeSandbox();
test.after(() => sb.cleanup());
// Garage Kit with its kick on pad 48, so `gen ukg drums` must route through padsFor, not the GM map.
sb.write(
  "_live/core/Drum Racks/Garage Kit.adg",
  zlib.gzipSync(
    [[48, "Kick"], [50, "Snare"], [51, "Clap"], [52, "Closed Hat"], [53, "Open Hat"], [54, "Rim"]]
      .map(([n, name]) => `<DrumBranchPreset><UserName Value="${name}" /><ReceivingNote Value="${128 - (n as number)}" /></DrumBranchPreset>`)
      .join(""),
  ),
);
const cli = await sb.import<typeof import("../lib/cli/index.js")>("lib/cli/index.ts");
const { OWN_MARK } = await sb.import<typeof import("../lib/midi.js")>("lib/midi.ts");

/** A daemon-shaped ctx; exec() dispatches like daemon.ts execOne so `batch` works. */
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
    async exec(argv: string[], s?: string | null) {
      const c = cli.lookup(argv[0]);
      if (!c) throw new Error(`unknown command "${argv[0]}"`);
      return c.run(argv.slice(1), { ...ctx, stdin: s ?? null });
    },
  };
  return ctx;
}
const run = (live: FakeLive | null, argv: string[], stdin: string | null = null): Promise<any> => {
  const c = cli.lookup(argv[0]);
  if (!c) throw new Error(`no command ${argv[0]}`);
  return c.run(argv.slice(1), ctxFor(live, stdin));
};
const quiet = (t: any) => t.mock.method(console, "error", () => {});

// ---- registry and help

test("lookup only finds real commands (no prototype keys)", () => {
  for (const c of ["status", "get", "set", "tune", "gen", "notes", "find", "tags", "batch", "raw", "help", "new-track", "levels"]) assert.ok(cli.lookup(c), c);
  for (const bad of ["constructor", "toString", "__proto__", "hasOwnProperty", "", undefined, "daemon"]) assert.equal(cli.lookup(bad as any), undefined, String(bad));
});

test("help: list, one command, the path grammar, unknown topic", async () => {
  const all: string = await run(null, ["help"]);
  assert.match(all, /^able - drive Ableton Live/);
  for (const c of ["new-track", "find", "batch"]) assert.match(all, new RegExp(`\\n  ${c} `));
  assert.match(await run(null, ["help", "notes"]), /able notes <track> \(--slot N \| --bar B\)/);
  assert.match(await run(null, ["help", "paths"]), /^Paths \(for get \/ set\)/);
  await assert.rejects(run(null, ["help", "constructor"]), /no command "constructor"/);
});

// ---- gen (offline)

test("gen <style> <part>: offline, deterministic per seed, routed through the style's kit", async () => {
  const a = await run(null, ["gen", "ukg", "drums", "--seed", "3", "--bars", "2"]);
  const b = await run(null, ["gen", "ukg", "drums", "--seed", "3", "--bars", "2"]);
  assert.deepEqual(a, b);
  assert.deepEqual([a.style, a.part, a.bpm, a.bars, a.beats, a.seed, a.kit], ["ukg", "drums", 132, 2, 8, 3, "Garage Kit.adg"]);
  assert.ok(a.notes.some((n: any) => n.pitch === 48), "kick on the kit's own pad");
  assert.ok(!a.notes.some((n: any) => n.pitch === 36), "not the GM kick");
  assert.notDeepEqual((await run(null, ["gen", "ukg", "drums", "--seed", "4", "--bars", "2"])).notes, a.notes);
  for (const n of a.notes) assert.equal(n.time, Math.round(n.time * 1e4) / 1e4, "times rounded to 4 places");
  const bass = await run(null, ["gen", "house", "bass", "--root", "G1"]);
  assert.equal(bass.root, "G1");
  assert.equal(bass.kit, undefined);
  // house bass is the phrase engine now: it opens on the root and moves, it no longer drones one pitch
  assert.equal(bass.notes[0].pitch, 43);
  assert.ok(bass.notes.every((n: any) => n.pitch >= 28 && n.pitch <= 67), "stays in the bass register");
  assert.ok(new Set(bass.notes.map((n: any) => n.pitch)).size > 1, "not one pitch for every note");
});

test("gen <pattern> '<json>': raw generator with opts, seed and kit", async () => {
  const r = await run(null, ["gen", "ostinato", '{"bars":1,"root":"C3","cell":[0,7],"seed":5}']);
  assert.equal(r.fn, "ostinato");
  assert.equal(r.seed, 5);
  assert.equal(r.beats, 4);
  assert.deepEqual(r.notes.map((n: any) => n.pitch).slice(0, 2), [60, 67]);
  const k = await run(null, ["gen", "kickSnare", '{"bars":1,"style":"house","kit":"Garage Kit.adg"}']);
  assert.ok(k.notes.filter((n: any) => n.pitch === 48).length === 4);
  assert.ok((await run(null, ["gen", "trapHats"])).notes.length > 0, "opts are optional");
});

test("gen errors", async () => {
  await assert.rejects(run(null, ["gen"]), /able gen <style>/);
  await assert.rejects(run(null, ["gen", "ukg", "snares"]), /part must be one of drums, hats, bass, keys, keysCalm/);
  await assert.rejects(run(null, ["gen", "dubstep", "drums"]), /neither a style \(trap, boombap, ukg, house\) nor a pattern/);
  await assert.rejects(run(null, ["gen", "ukg", "drums", "--bars", "four"]), /--bars must be a number/);
  await assert.rejects(run(null, ["gen", "chords", "{not json"]));
});

// ---- notes

const bassLive = () => new FakeLive({ tracks: [new FakeTrack("Drums", [], 1), new FakeTrack("Bass", [], 1)], scenes: 1 });

test("notes: gen output piped into a Session slot, creating the scene it needs", async (t) => {
  quiet(t);
  const live = bassLive();
  const g = await run(null, ["gen", "ukg", "bass", "--seed", "3", "--key", "F minor"]);
  const r = await run(live, ["notes", "Bass", "--slot", "2", "--name", "Sub"], JSON.stringify(g));
  assert.deepEqual(r, { track: "Bass", where: "session slot 2 (scene 3)", notes: g.notes.length, beats: 16 });
  assert.equal(live.scenes.length, 3, "two scenes added, no more");
  assert.equal(live.calls.filter((c) => c === "createScene").length, 2);
  const clip = live.tracks[1].slots[2].clip!;
  assert.equal(clip.raw.name, "Sub" + OWN_MARK);
  assert.equal(clip.notes.length, g.notes.length);
});

test("notes: --scene is 1-based, length rounds up to whole bars, pitch names work", async () => {
  const live = bassLive();
  const r = await run(live, ["notes", "1", "--scene", "1"], JSON.stringify([{ pitch: "F1", time: 0 }, { pitch: 43, time: 4.5, duration: 1, velocity: 90 }]));
  assert.equal(r.where, "session slot 0 (scene 1)");
  assert.equal(r.beats, 8);
  assert.deepEqual(live.tracks[1].slots[0].clip!.notes.map((n) => [n.pitch, n.duration, n.velocity]), [[41, 0.25, 100], [43, 1, 90]]);
});

test("notes: refuses to overwrite a clip it did not make unless --force", async (t) => {
  quiet(t);
  const live = bassLive();
  live.tracks[1].slots[0] = new FakeSlot(new FakeClip("my bassline", 0, 4));
  const notes = JSON.stringify([{ pitch: 41, time: 0 }]);
  await assert.rejects(run(live, ["notes", "Bass", "--slot", "0"], notes), /refusing to overwrite "my bassline"/);
  assert.equal(live.tracks[1].slots[0].clip!.raw.name, "my bassline");
  await run(live, ["notes", "Bass", "--slot", "0", "--force"], notes);
  assert.equal(live.tracks[1].slots[0].clip!.raw.name, OWN_MARK);
});

test("notes: --bar writes into the Arrangement", async () => {
  const live = bassLive();
  const r = await run(live, ["notes", "Bass", "--bar", "3", "--len", "8"], JSON.stringify({ notes: [{ pitch: 41, time: 0 }], beats: 4 }));
  assert.equal(r.where, "arrangement bar 3");
  assert.equal(r.beats, 8, "--len beats the file's beats");
  const c = live.tracks[1].arrangement[0];
  assert.deepEqual([c.raw.start_time, c.raw.end_time], [8, 16]);
  await assert.rejects(run(live, ["notes", "Bass", "--bar", "0"], "[{\"pitch\":41,\"time\":0}]"), /--bar is 1-based/);
});

test("notes: reads .json and .mid files relative to the client's cwd", async () => {
  const live = bassLive();
  sb.write("parts/riff.json", { notes: [{ pitch: 50, time: 1 }] });
  await run(live, ["notes", "Bass", "--slot", "0", "parts/riff.json"]);
  assert.equal(live.tracks[1].slots[0].clip!.notes[0].pitch, 50);
  writeMidi(sb.p("parts", "riff.mid"), [{ pitch: 52, time: 0, duration: 1, velocity: 99 }]);
  await run(live, ["notes", "Drums", "--slot", "0", "parts/riff.mid"]);
  assert.deepEqual(live.tracks[0].slots[0].clip!.notes.map((n) => [n.pitch, n.velocity]), [[52, 99]]);
});

test("notes: validates before it touches Live", async () => {
  const live = bassLive();
  const bad = async (argv: string[], stdin: string | null, re: RegExp) => {
    const ctx = ctxFor(live, stdin);
    await assert.rejects(cli.lookup("notes")!.run(argv, ctx), re);
    assert.equal(ctx.liveCalls, 0, `${re} should fail before connecting`);
  };
  await bad(["Bass"], "[]", /able notes <track>/);
  await bad(["Bass", "--slot", "0", "--bar", "1"], "[]", /able notes <track>/);
  await bad(["Bass", "--slot", "0"], null, /no notes: pass a \.json\/\.mid file/);
  await bad(["Bass", "--slot", "0"], "[]", /no notes to write/);
  await bad(["Bass", "--slot", "0"], '{"x":1}', /must be an array of notes/);
  for (const n of [{ pitch: 128, time: 0 }, { pitch: 40, time: -1 }, { pitch: 40, time: 0, duration: 0 }, { pitch: 40, time: 0, velocity: 0 }, { pitch: 40 }])
    await bad(["Bass", "--slot", "0"], JSON.stringify([n]), /note 0 is out of range/);
  await bad(["Bass", "--slot", "0"], '[{"pitch":"H9","time":0}]', /bad note "H9"/);
});

// ---- tune / get / set / raw

const opLive = () =>
  new FakeLive({
    tracks: [
      new FakeTrack("Bass", [
        new FakeDevice("Operator", [new FakeParam("Filter Freq", 100, 20, 20000), new FakeParam("Ae Decay ", 0.5, 0, 1), new FakeParam("Tremolo Shape", 0, 0, 1, { disabled: true })], "OriginalSimpler"),
      ], 2),
    ],
    tempo: 124,
  });

test("tune: several params in one batch, clamped values applied and reported, disabled reported", async () => {
  const live = opLive();
  const [ff, decay, trem] = live.tracks[0].devices[0].params;
  const r = await run(live, ["tune", "Bass", "Operator", "Filter Freq=50%", "Ae Decay=7", "Tremolo Shape=1"]);
  assert.deepEqual(r.set, { "Filter Freq": 10010, "Ae Decay": 1 });
  assert.deepEqual(r.clamped, [{ name: "Ae Decay", asked: 7, set: 1 }]);
  assert.equal(r.unknown, undefined);
  assert.equal(r.disabled.length, 1);
  assert.match(r.disabled[0], /^Tremolo Shape \(/);
  assert.equal(ff.value, 10010);
  assert.equal(decay.value, 1, "7 clamps to max");
  assert.equal(trem.value, 0);
  await assert.rejects(run(live, ["tune", "Bass", "Operator", "FilterFreq"]), /is not Name=value/);
  await assert.rejects(run(live, ["tune", "Bass", "Operator", "Filter Freq="]), /is not a number/, "a blank value is an error, not 0");
  await assert.rejects(run(live, ["tune", "Bass"]), /able tune/);
  assert.equal((await run(live, ["tune", "Bass", "Operator", "Filter Freq=20%"])).clamped, undefined, "nothing clamped, no key");
});

test("tune: a typo'd param name exits with an error, lists the closest names, and changes NO param", async () => {
  const live = opLive();
  const [ff, decay] = live.tracks[0].devices[0].params;
  const batches = live.batchCalls;
  await assert.rejects(run(live, ["tune", "Bass", "Operator", "Filter Freq=50%", "Ae Decy=0.2", "Nope=1"]), (e: Error) => {
    assert.match(e.message, /unknown params on "Operator": "Ae Decy" \(closest: Ae Decay, /);
    assert.match(e.message, /"Nope" \(closest: [^)]+\)/);
    assert.match(e.message, /Nothing was set\.$/);
    return true;
  });
  assert.equal(ff.value, 100, "the valid pair before the typo was not applied");
  assert.equal(decay.value, 0.5);
  // Reads (the param list) only: no set_prop batch was sent.
  assert.ok(live.batchCalls - batches <= 2);
});

test("get / set go through the path grammar", async () => {
  const live = opLive();
  assert.equal(await run(live, ["get", "song.tempo"]), 124);
  assert.deepEqual(await run(live, ["set", "track[Bass].device[0].param[Ae Decay].value", "25%"]), { set: "track[Bass].device[0].param[Ae Decay].value", value: 0.25 });
  await assert.rejects(run(live, ["get"]), /able get <path>/);
  await assert.rejects(run(live, ["set", "song.tempo"]), /able set <path> <value>/);
});

test("raw: ops array from argv or stdin", async () => {
  const live = opLive();
  const r = await run(live, ["raw", '[{"ns":"song","name":"get_prop","args":{"prop":"tempo"}}]']);
  assert.deepEqual(r, [{ ok: true, result: 124 }]);
  assert.deepEqual(await run(live, ["raw"], '[{"ns":"song","name":"get_prop","args":{"prop":"nope"}}]'), [{ ok: false, error: "fake song has no nope" }]);
  await assert.rejects(run(live, ["raw", '{"ns":"song"}']), /ops must be a JSON array/);
  await assert.rejects(run(live, ["raw"]), /able raw/);
});

// ---- read-only views

test("status: tempo, transport, tracks with their devices", async () => {
  const live = opLive();
  live.tracks.push(new FakeTrack("Vox", [], 0, false));
  const s = await run(live, ["status"]);
  assert.equal(s.tempo, 124);
  assert.equal(s.playing, false);
  assert.deepEqual(s.tracks.map((t: any) => [t.i, t.name, t.type, t.devices]), [[0, "Bass", "midi", ["Operator"]], [1, "Vox", "audio", []]]);
  assert.deepEqual(s.returns, []);
});

test("track: session and arrangement clips, ownership shown, mark stripped from names", async () => {
  const live = opLive();
  const t = live.tracks[0];
  t.slots[1] = new FakeSlot(new FakeClip("Sub" + OWN_MARK, 0, 8));
  t.arrangement = [new FakeClip("theirs", 16, 4)];
  const r = await run(live, ["track", "Bass"]);
  assert.deepEqual(r.devices, [{ name: "Operator", class: "OriginalSimpler" }]);
  assert.deepEqual(r.session, [{ slot: 1, name: "Sub", length: 8, ours: true }]);
  assert.deepEqual(r.arrangement, [{ start: 16, end: 20, bar: 5, name: "theirs", ours: false }]);
});

test("params: every parameter with range, --filter narrows", async () => {
  const live = opLive();
  const r = await run(live, ["params", "Bass", "Operator", "--filter", "DECAY"]);
  assert.equal(r.count, 3);
  assert.deepEqual(r.params, [{ i: 1, name: "Ae Decay", value: 0.5, min: 0, max: 1 }]);
});

test("clips --grid draws a 16th grid per sound, by kit role", async () => {
  const live = opLive();
  const c = new FakeClip("beat", 0, 4);
  c.notes = [
    { pitch: 48, time: 0, duration: 0.25, velocity: 120 },
    { pitch: 48, time: 2, duration: 0.25, velocity: 80 },
    { pitch: 52, time: 1, duration: 0.25, velocity: 40 },
    { pitch: 60, time: 3.1, duration: 0.25, velocity: 100 },
  ];
  live.tracks[0].slots[0] = new FakeSlot(c);
  live.tracks[0].arrangement = [new FakeClip("audio", 0, 8, false)];
  const r = await run(live, ["clips", "Bass", "--kit", "Garage Kit.adg", "--grid"]);
  assert.deepEqual(r.clips[0], { where: "arrangement", name: "audio", kind: "audio", startBeat: 0, lengthBeats: 8 });
  const s = r.clips[1];
  assert.equal(s.where, "session scene 1");
  assert.equal(s.grid.kick, "X.......x.......|");
  assert.equal(s.grid.chat, "....o...........|");
  assert.equal(s.grid.C3, "............~...|", "an unmapped note shows by name; off-grid hits are ~");
  const rows = await run(live, ["clips", "Bass"]);
  assert.equal(rows.clips[1].rows[0].pitch, "C2", "no kit: note names, Live's octaves (48 = C2)");
});

// ---- transport

test("fire: by number (1-based) or scene name; stops everything first", async () => {
  const live = new FakeLive({ scenes: ["Intro", "Drop"] });
  assert.deepEqual(await run(live, ["fire", "2"]), { fired: 2, name: "Drop" });
  assert.deepEqual(live.calls, ["stopAllClips", "startPlaying"]);
  assert.equal(live.scenes[1].fired, 1);
  assert.deepEqual(await run(live, ["fire", "Intro"]), { fired: 1, name: "Intro" });
  await assert.rejects(run(live, ["fire", "3"]), /no scene 3 \(the set has 2\)/);
  await assert.rejects(run(live, ["fire", "0"]), /no scene 0/);
  await assert.rejects(run(live, ["fire", "Outro"]), /no scene "Outro"/);
});

test("tempo reads and sets within 20-999; play / stop drive the transport", async () => {
  const live = new FakeLive({ tempo: 124 });
  assert.deepEqual(await run(live, ["tempo"]), { tempo: 124 });
  assert.deepEqual(await run(live, ["tempo", "128.5"]), { tempo: 128.5 });
  for (const bad of ["fast", "19", "1000", ""]) await assert.rejects(run(live, ["tempo", bad]), /tempo must be 20-999/, bad);
  assert.equal(live.tempo, 128.5);
  await run(live, ["play"]);
  assert.equal(live.playing, true);
  await run(live, ["stop"]);
  assert.equal(live.playing, false);
  assert.deepEqual(live.calls, ["startPlaying", "stopAllClips", "stopPlaying"]);
});

test("levels: peaks per track and master, flags hot tracks, always stops the transport", async () => {
  const live = new FakeLive({ tracks: [new FakeTrack("Kick"), new FakeTrack("Silent")], scenes: 1 });
  (live.tracks[0].raw as any).output_meter_level = 1;
  (live.master.raw as any).output_meter_level = 0.5;
  const r = await run(live, ["levels", "--scene", "1", "--ms", "30"]);
  assert.deepEqual(r, [
    { track: "Kick", peak: 1, db: 0, flag: "CLIPPING" },
    { track: "Silent", peak: 0, db: null, flag: undefined },
    { track: "Master", peak: 0.5, db: -6, flag: undefined },
  ]);
  assert.equal(live.playing, false);
  assert.equal(live.calls.at(-1), "stopPlaying");
  const broken = new FakeLive({ scenes: 0 });
  await assert.rejects(run(broken, ["levels", "--scene", "4"]), /no scene 3/);
  assert.equal(broken.calls.at(-1), "stopPlaying", "stopped even when firing failed");
});

// ---- new-track

test("new-track: creates once, then finds it; a bad --load fails before any track exists", async () => {
  const live = new FakeLive({ tracks: [new FakeTrack("Drums")] });
  assert.deepEqual(await run(live, ["new-track", "Pad"]), { track: "Pad", index: 1, created: true, type: "midi" });
  assert.deepEqual(await run(live, ["new-track", "Pad"]), { track: "Pad", index: 1, created: false, type: "midi" });
  assert.equal(live.tracks.length, 2);
  assert.equal((await run(live, ["new-track", "Vox", "--audio"])).type, "audio");
  assert.equal(live.tracks[2].midi, false);
  await assert.rejects(run(live, ["new-track", "Lead", "--load", "nowhere:Synth/x"]), /unknown root "nowhere"/);
  assert.equal(live.tracks.length, 3, "no half-made track");
  live.tracks[0].devices.push(new FakeDevice("Drum Rack"));
  const r = await run(live, ["new-track", "Drums", "--load", "sounds:Bass/x.adv"]);
  assert.match(r.note, /already has devices/);
  await assert.rejects(run(live, ["new-track"]), /able new-track <name>/);
  await assert.rejects(run(live, ["load", "sounds:Bass/x.adv"]), /able load/);
});

test("new-track retries a failed load on the empty track and load appends to the requested track", async () => {
  const live = new FakeLive({ tracks: [new FakeTrack("Drums")] });
  const create = ["new-track", "Keys", "--load", "instruments:Analog"];
  await assert.rejects(run(live, create), /browser path not found/);
  assert.equal(live.tracks.length, 2);
  live.browserItems.instruments.push("Analog");
  assert.deepEqual(await run(live, create), {
    track: "Keys", index: 1, type: "midi", created: false, loaded: "Analog", devices: ["Analog"],
  });
  live.browserItems.audio_effects = ["Delay"];
  assert.deepEqual(await run(live, ["load", "audio_effects:Delay", "--track", "1"]), {
    track: "Keys", loaded: "Delay", devices: ["Analog", "Delay"],
  });
  assert.deepEqual(live.loaded, ["Keys <- Analog", "Keys <- Delay"]);
  assert.deepEqual(live.tracks[0].devices, []);
  assert.deepEqual(live.calls, ["createMidiTrack"]);
});

test("new-track: an existing track of the other kind is an error, not a silent wrong answer", async () => {
  const live = new FakeLive({ tracks: [new FakeTrack("Keys"), new FakeTrack("Vox", [], 0, false)] });
  await assert.rejects(run(live, ["new-track", "Keys", "--audio"]), /track "Keys" exists and is MIDI/);
  await assert.rejects(run(live, ["new-track", "Vox"]), /track "Vox" exists and is audio/);
  assert.equal(live.tracks.length, 2, "nothing created");
  assert.equal((await run(live, ["new-track", "Vox", "--audio"])).type, "audio");
});

// ---- batch

test("batch: many commands in one request, results in order, stdin passed through", async () => {
  const live = new FakeLive({ tracks: [new FakeTrack("Bass", [], 1)], tempo: 124 });
  const notes = { argv: ["notes", "Bass", "--slot", "0"], stdin: [{ pitch: 41, time: 0 }] };
  const r = await run(live, ["batch"], JSON.stringify([["tempo", "130"], ["get", "song.tempo"], notes]));
  assert.deepEqual(r.slice(0, 2), [{ tempo: 130 }, 130]);
  assert.equal(r[2].notes, 1);
  assert.equal(live.tracks[0].slots[0].clip!.notes[0].pitch, 41);
});

test("batch: stops at the first failure with the partial results attached; --keep-going does not", async () => {
  const live = new FakeLive({ tempo: 124 });
  const steps = JSON.stringify([["tempo"], ["tempo", "nope"], ["tempo", "100"]]);
  await assert.rejects(run(live, ["batch"], steps), (e: any) => {
    assert.match(e.message, /^step 1 \("tempo nope"\) failed: tempo must be 20-999/);
    assert.deepEqual(e.partial, [{ tempo: 124 }, { error: 'tempo must be 20-999, got "nope"' }]);
    return true;
  });
  assert.equal(live.tempo, 124, "step 2 never ran");
  const r = await run(live, ["batch", "--keep-going"], steps);
  assert.deepEqual(r, [{ tempo: 124 }, { error: 'tempo must be 20-999, got "nope"' }, { tempo: 100 }]);
  await assert.rejects(run(live, ["batch"], "   "), /able batch/);
  await assert.rejects(run(live, ["batch"], '{"a":1}'), /batch input must be a JSON array/);
});

test("batch: one undo step around the whole batch, closed even when a step fails", async () => {
  const live = new FakeLive({ tracks: [new FakeTrack("Bass", [], 1)], tempo: 124 });
  await run(live, ["batch"], JSON.stringify([["tempo", "130"], ["set", "track[Bass].mute", "true"]]));
  assert.deepEqual(live.undoSteps, ["begin", "end"]);
  await assert.rejects(run(live, ["batch"], JSON.stringify([["tempo", "131"], ["tempo", "nope"]])), /step 1/);
  assert.deepEqual(live.undoSteps, ["begin", "end", "begin", "end"], "finally closes the step");
  await run(live, ["batch"], JSON.stringify([["get", "song.tempo"], ["status"]]));
  assert.deepEqual(live.undoSteps.length, 4, "a read-only batch opens no undo step");
});

test("batch: no undo step API means no undo step, silently; a gen/help batch never needs Live", async () => {
  const live = new FakeLive({ tempo: 124 });
  (live.song as any).beginUndoStep = undefined;
  assert.deepEqual(await run(live, ["batch"], JSON.stringify([["tempo", "128"]])), [{ tempo: 128 }]);
  assert.deepEqual(live.undoSteps, []);
  const ctx = ctxFor(null, JSON.stringify([["gen", "ukg", "bass", "--bars", "1", "--key", "F minor"], ["help", "paths"]]));
  const r = (await cli.lookup("batch")!.run([], ctx)) as unknown[];
  assert.equal(r.length, 2);
  assert.equal(ctx.liveCalls, 0);
});
