import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as afterMicrotasks } from "node:timers/promises";
import type { Ableton } from "ableton-js";
import type { Track } from "ableton-js/ns/track";
import { track } from "../lib/live.js";
import { ensureScenes, getOrCreateTrack, nudgeVolume, runAutomation, setParams, showArrangement, type AutomationOpts } from "../lib/song.js";
import { FakeDevice, FakeLive, FakeParam, FakeTrack } from "./helpers/fake-live.js";

const asLive = (live: FakeLive) => live as unknown as Ableton;
const asTrack = (track: FakeTrack) => track as unknown as Track;

test("track lookup distinguishes the master, an exact name and a numeric index", async () => {
  const fake = new FakeLive({ tracks: [new FakeTrack("Bass"), new FakeTrack("0")] });
  const live = asLive(fake);
  assert.equal(await track(live, "master"), fake.master);
  assert.equal(await track(live, "0"), fake.tracks[1]);
  assert.equal(await track(live, 0), fake.tracks[0]);
  await assert.rejects(track(live, "bass"), /no track "bass"/);
  await assert.rejects(track(live, 2), /no track 2.*set has 2/);
});

test("a failed first load retries the empty track and never duplicates a populated track", async () => {
  const fake = new FakeLive();
  const live = asLive(fake);
  const failed = new Error("browser failed");
  await assert.rejects(getOrCreateTrack(live, "Keys", async () => { throw failed; }), failed);
  assert.equal(fake.tracks.length, 1);
  assert.equal(fake.tracks[0].raw.name, "Keys");
  let attempts = 0;
  const init = async (t: Track) => {
    attempts++;
    assert.equal(t, fake.tracks[0]);
    fake.tracks[0].devices.push(new FakeDevice("Drift"));
  };
  const retried = await getOrCreateTrack(live, "Keys", init);
  assert.equal(await getOrCreateTrack(live, "Keys", init, [retried]), retried);
  assert.equal(attempts, 1);
  assert.deepEqual(fake.calls, ["createMidiTrack"]);
});

test("a captured track list avoids another lookup even for a track without an initializer", async (t) => {
  const existing = new FakeTrack("Keys");
  const live = new FakeLive();
  const get = t.mock.method(live.song, "get");
  assert.equal(await getOrCreateTrack(asLive(live), "Keys", undefined, [asTrack(existing)]), existing);
  assert.equal(get.mock.callCount(), 0);
  assert.deepEqual(live.calls, []);
});

test("parameter updates report unknown and disabled knobs and continue in requested order", async (t) => {
  const low = new FakeParam(" Low ", 0, -3, 3);
  const off = new FakeParam("Disabled", 0.75, 0, 1, { disabled: true });
  const high = new FakeParam("High", 0, -6, 6);
  const target = asTrack(new FakeTrack("Keys", [new FakeDevice("EQ", [low, off, high])]));
  const log = t.mock.method(console, "error", () => {});
  const missed = await setParams(target, "EQ", { Low: -100, Typo: 0, Disabled: 1, High: 10 });
  assert.deepEqual(missed, ["Typo", "Disabled (disabled)"]);
  assert.deepEqual([low.value, off.value, high.value], [-3, 0.75, 6]);
  assert.equal(log.mock.callCount(), 1);
  await assert.rejects(setParams(target, "Missing", { High: 0 }), /no device "Missing"/);
  assert.equal(high.value, 6);
});

test("scene creation uses the original count even when subsequent reads would be stale", async (t) => {
  const fake = new FakeLive({ scenes: ["Intro"] });
  const stale = [...fake.scenes];
  const get = t.mock.method(fake.song, "get", async () => stale);
  const result = await ensureScenes(asLive(fake), 3);
  assert.deepEqual(result, fake.scenes);
  assert.deepEqual(fake.calls, ["createScene", "createScene"]);
  assert.equal(get.mock.callCount(), 1);
  await assert.rejects(ensureScenes(asLive(fake), 65), /refusing/);
  assert.equal(get.mock.callCount(), 1);
  assert.equal(fake.scenes.length, 3);
});

test("an active playhead is left alone and a missing view API is harmless", async (t) => {
  const fake = new FakeLive();
  fake.playing = true;
  fake.songTime = 32;
  const show = t.mock.method(fake.application.view, "showView", async () => { throw new Error("unsupported"); });
  assert.equal(await showArrangement(asLive(fake), 8), false);
  assert.equal(show.mock.callCount(), 0);
  fake.playing = false;
  assert.equal(await showArrangement(asLive(fake), 8), false);
  assert.equal(show.mock.callCount(), 1);
  assert.equal(fake.songTime, 32);
  assert.deepEqual(fake.calls, []);
});

test("fader nudges use the current value and clamp at both parameter limits", async () => {
  const volume = new FakeParam("Volume", 0.4, 0.1, 0.9);
  const target = { get: async (key: string) => {
    assert.equal(key, "mixer_device");
    return { get: async (name: string) => { assert.equal(name, "volume"); return volume; } };
  } } as unknown as Track;
  for (const [factor, expected] of [[1.5, 0.6], [2, 0.9], [0, 0.1]]) {
    const next = await nudgeVolume(target, factor);
    assert.ok(Math.abs(next - expected) < 1e-9);
    assert.equal(volume.value, next);
  }
});

const opts: AutomationOpts = {
  track: "Keys", device: "Synth", param: "Pan", points: [[0, 0], [1, 1], [2, 0.5]], bpm: 120, tickMs: 250,
};
for (const curve of ["linear", "exp"] as const) {
  test("beat automation reaches the last point with curve " + curve, async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
    const param = new FakeParam(" Pan ", 0, -12, 12);
    const writes = t.mock.method(param, "set");
    const fake = new FakeLive({ tracks: [new FakeTrack("Keys", [new FakeDevice("Synth", [param])])] });
    const running = runAutomation(asLive(fake), { ...opts, curve });
    await afterMicrotasks();
    for (let tick = 0; tick < 4; tick++) {
      t.mock.timers.tick(250);
      await afterMicrotasks();
    }
    await running;
    assert.deepEqual(writes.mock.calls.map((c) => c.arguments[1]),
      curve === "linear" ? [-12, 0, 12, 6, 0] : [-12, -6, 12, 9, 0]);
    assert.deepEqual(fake.calls, []);
  });
}

test("invalid automation targets fail before any value is written", async (t) => {
  const param = new FakeParam("Pan", 0, -1, 1);
  const set = t.mock.method(param, "set");
  const live = asLive(new FakeLive({ tracks: [new FakeTrack("Keys", [new FakeDevice("Synth", [param])])] }));
  await assert.rejects(runAutomation(live, { ...opts, points: [[0, 1]] }), /at least 2 points/);
  await assert.rejects(runAutomation(live, { ...opts, device: "Absent" }), /no device/);
  await assert.rejects(runAutomation(live, { ...opts, param: "Typo" }), /no param/);
  assert.equal(set.mock.callCount(), 0);
});
