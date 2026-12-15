import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ableton } from "ableton-js";
import type { Clip } from "ableton-js/ns/clip";
import type { DeviceParameter } from "ableton-js/ns/device-parameter";
import { clearEnvelope, insertEnvelopeStep, writeEnvelope } from "../lib/envelope.js";
import { clipGroove, clipsOnTracks, findGroove, groovePool, setClipGroove, setGlobalGroove, setGrooveParams, type GrooveInfo } from "../lib/groove.js";
import { FakeClip, FakeLive, FakeTrack } from "./helpers/fake-live.js";

function automation(failAt?: number) {
  const reads: string[] = [];
  const sent: [string, unknown][] = [];
  const parameter = {
    raw: { id: "pan" },
    async get(key: string) {
      reads.push(key);
      if (key === "min") return -12;
      if (key === "max") return 12;
      throw new Error(key);
    },
  } as unknown as DeviceParameter;
  const clip = {
    async sendCommand(name: string, args: unknown) {
      sent.push([name, args]);
      if (sent.length === failAt) throw new Error("parameter disconnected");
      return true;
    },
  } as unknown as Clip;
  return { reads, sent, parameter, clip };
}

test("a Session step scales into signed units and clearing targets only the given parameter", async () => {
  const { reads, sent, clip, parameter } = automation();
  assert.equal(await insertEnvelopeStep(clip, parameter, 2.5, 0.25, 0.25), true);
  await clearEnvelope(clip, parameter);
  assert.deepEqual(reads, ["min", "max"]);
  assert.deepEqual(sent, [
    ["insert_envelope_step", { parameter_id: "pan", time: 2.5, length: 0.25, value: -6 }],
    ["clear_envelope_for_param", { parameter_id: "pan" }],
  ]);
});

test("an envelope clamps both ends and resolves the parameter range once for the sequence", async () => {
  const { reads, sent, clip, parameter } = automation();
  await writeEnvelope(clip, parameter, [[0, 1, -1], [1, 1, 0.5], [2, 1, 2]]);
  assert.deepEqual(reads, ["min", "max"]);
  assert.deepEqual(sent, [-12, 0, 12].map((value, time) =>
    ["insert_envelope_step", { parameter_id: "pan", time, length: 1, value }]));
});

test("a rejected step stops the sequence before later writes", async () => {
  const { sent, clip, parameter } = automation(2);
  await assert.rejects(writeEnvelope(clip, parameter, [[0, 1, 0], [1, 1, 0.5], [2, 1, 1]]), /disconnected/);
  assert.equal(sent.length, 2);
});

test("no step is sent if the parameter range cannot be read", async () => {
  const { sent, clip, parameter } = automation();
  const broken = { ...parameter, get: async () => { throw new Error("no range"); } } as unknown as DeviceParameter;
  await assert.rejects(insertEnvelopeStep(clip, broken, 0, 1, 0), /no range/);
  assert.deepEqual(sent, []);
});

function grooves(names?: string[]) {
  const pool = names?.map((name, i): GrooveInfo => ({
    id: "g" + i, name, base: "1/16", timing_amount: 1, random_amount: 0, velocity_amount: 0, quantization_amount: 0,
  }));
  const calls: unknown[][] = [];
  const live = {
    song: {
      async get(prop: string) { assert.equal(prop, "groove_pool"); return pool; },
      async set(...args: unknown[]) { calls.push(["song", ...args]); },
    },
    async setProp(...args: unknown[]) { calls.push(args); },
  } as unknown as Ableton;
  return { pool, calls, live };
}

test("groove lookup prioritizes an exact name over multiple partial matches", async () => {
  const { live, pool } = grooves(["Swing", "Swing 16", "Pocket"]);
  assert.equal(await findGroove(live, "Swing"), pool![0]);
  assert.equal(await findGroove(live, "poCK"), pool![2]);
  assert.equal(await findGroove(live, 0), pool![0]);
  assert.equal(await findGroove(live, 1), pool![1]);
  await assert.rejects(findGroove(live, "swing"), /ambiguous: Swing, Swing 16/);
  await assert.rejects(findGroove(live, "Funk"), /not in pool.*Pocket/);
  for (const bad of [-1, 3]) await assert.rejects(findGroove(live, bad), /pool has 3/);
});

test("an absent groove pool reads as empty and has an actionable lookup error", async () => {
  const { live } = grooves();
  assert.deepEqual(await groovePool(live), []);
  await assert.rejects(findGroove(live, "Pocket"), /empty/);
});

test("groove writes preserve zero and signed velocity while omitting unspecified amounts", async () => {
  const { live, pool, calls } = grooves(["First", "Second"]);
  await setGrooveParams(live, pool![1], { timing: 0, quantize: 0.2, velocity: -0.4 });
  await setGrooveParams(live, pool![0], { random: 0.5 });
  await setGrooveParams(live, pool![0], {});
  assert.deepEqual(calls, [
    ["groove", "g1", "timing_amount", 0],
    ["groove", "g1", "quantization_amount", 0.2],
    ["groove", "g1", "velocity_amount", -0.4],
    ["groove", "g0", "random_amount", 0.5],
  ]);
});

test("global groove amount clamps to 0–130 percent", async () => {
  const { live, calls } = grooves();
  for (const amount of [-1, 0.6, 1, 1.2, 2]) await setGlobalGroove(live, amount);
  assert.deepEqual(calls, [0, 0.6, 1, 1.2, 1.3].map((v) => ["song", "groove_amount", v]));
});

test("clip groove reads a summary and writes only the ID or null", async () => {
  const clip = new FakeClip("Verse", 0, 8);
  const target = clip as unknown as Clip;
  const groove = grooves(["Pocket"]).pool![0];
  assert.equal(await clipGroove(target), null);
  await clip.set("groove", groove);
  assert.deepEqual(await clipGroove(target), groove);
  await setClipGroove(target, groove);
  assert.equal(await clip.get("groove"), groove.id);
  await setClipGroove(target, null);
  assert.equal(await clip.get("groove"), null);
});

test("clip enumeration preserves track order and slot numbers and ignores unrelated tracks", async (t) => {
  const drums = new FakeTrack("Drums", [], 3);
  const other = new FakeTrack("Drums FX", [], 1);
  const bass = new FakeTrack("Bass", [], 2);
  drums.slots[0].clip = new FakeClip("Beat", 0, 4);
  drums.slots[2].clip = new FakeClip("Fill", 0, 4);
  bass.slots[1].clip = new FakeClip("Sub", 0, 4);
  const skipped = t.mock.method(other.slots[0], "get");
  const live = new FakeLive({ tracks: [drums, other, bass] });
  const rows = await clipsOnTracks(live as unknown as Ableton, ["Bass", "Drums", "Missing"]);
  assert.deepEqual(rows.map((r) => [r.track, r.slot, r.clip.raw.name]),
    [["Drums", 0, "Beat"], ["Drums", 2, "Fill"], ["Bass", 1, "Sub"]]);
  assert.equal(skipped.mock.callCount(), 0);
  assert.deepEqual(live.calls, []);
});
