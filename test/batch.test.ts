// lib/batch.ts. node --test runs each file in its own process, so the module-level "patch missing"
// flag starts fresh here and the order of tests in this file matters: the fallback test goes last.
import { test } from "node:test";
import assert from "node:assert/strict";
import { batch, batchAvailable, deviceParams, getOp, getProps, results, setOp, type Op } from "../lib/batch.js";
import { FakeLive, FakeTrack, FakeDevice, FakeParam } from "./helpers/fake-live.js";

function rig() {
  const params = [new FakeParam("Filter Freq ", 5, 20, 20000), new FakeParam("Osc-A Wave", 0, 0, 7, { quantized: true }), new FakeParam("Dead", 0, 0, 1, { disabled: true })];
  const dev = new FakeDevice("Operator", params);
  const live = new FakeLive({ tracks: [new FakeTrack("Bass", [dev])], tempo: 124 });
  return { live, dev, params };
}

test("op builders", () => {
  assert.deepEqual(getOp("song", undefined, "tempo"), { ns: "song", nsid: undefined, name: "get_prop", args: { prop: "tempo" } });
  assert.deepEqual(setOp("device-parameter", "p1", "value", 3), { ns: "device-parameter", nsid: "p1", name: "set_prop", args: { prop: "value", value: 3 } });
});

test("empty batch makes no round trip", async () => {
  const { live } = rig();
  assert.deepEqual(await batch(live as any, []), []);
  assert.equal(live.batchCalls, 0);
});

test("one failing op does not fail the rest, results line up", async () => {
  const { live, params } = rig();
  const ops: Op[] = [setOp("device-parameter", params[2].raw.id, "value", 1), getOp("song", undefined, "tempo"), getOp("device-parameter", "nope", "min")];
  const res = await batch(live as any, ops);
  assert.equal(live.batchCalls, 1, "one round trip");
  assert.equal(res[0].ok, false);
  assert.deepEqual(res[1], { ok: true, result: 124 });
  assert.equal(res[2].ok, false);
});

test("results() throws on the first failure, naming the op and prop", () => {
  const ops = [getOp("song", undefined, "tempo"), getOp("device", "d9", "parameters")];
  assert.deepEqual(results(ops.slice(0, 1), [{ ok: true, result: 1 }]), [1]);
  assert.throws(() => results(ops, [{ ok: true, result: 1 }, { ok: false, error: "gone" }]), /device\.get_prop\(parameters\) failed: gone/);
});

test("getProps and deviceParams: trimmed names, min/max per param", async () => {
  const { live, dev } = rig();
  assert.deepEqual(await getProps(live as any, [{ ns: "song", prop: "tempo" }, { ns: "song", prop: "is_playing" }]), [124, false]);
  const p = await deviceParams(live as any, dev.raw.id);
  assert.deepEqual(
    p.map((x) => [x.name, x.value, x.min, x.max, x.is_quantized]),
    [["Filter Freq", 5, 20, 20000, false], ["Osc-A Wave", 0, 0, 7, true], ["Dead", 0, 0, 1, false]],
  );
  assert.equal(batchAvailable(), true);
});

test("a non-'no handler' error from the batch namespace propagates", async () => {
  const live = { sendCommand: async () => { throw new Error("Live exploded"); } };
  await assert.rejects(batch(live as any, [getOp("song", undefined, "tempo")]), /Live exploded/);
  assert.equal(batchAvailable(), true, "only the missing-namespace error flips the fallback");
});

test("without the Remote Script patch: falls back to single commands, then stops asking", async () => {
  const { live, dev } = rig();
  const viaBatch = await deviceParams(live as any, dev.raw.id);
  live.noBatch = true;
  let batchAsks = 0;
  const orig = live.sendCommand.bind(live);
  live.sendCommand = async (cmd: any) => {
    if (cmd.ns === "batch") batchAsks++;
    return orig(cmd);
  };
  assert.deepEqual(await deviceParams(live as any, dev.raw.id), viaBatch);
  assert.equal(batchAvailable(), false);
  const asksAfterFirst = batchAsks;
  // 40 ops: more than the 16 parallel workers, results still line up with ops
  const ops = Array.from({ length: 40 }, (_, i) => (i % 2 ? getOp("song", undefined, "tempo") : getOp("song", undefined, "nope")));
  const res = await batch(live as any, ops);
  res.forEach((r, i) => assert.equal(r.ok, i % 2 === 1, `op ${i}`));
  assert.equal(batchAsks, asksAfterFirst, "no more batch attempts once it is known missing");
});
