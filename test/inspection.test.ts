// Real path resolution and real Python handlers on each side of an offline JSON pipe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Ableton } from "ableton-js";
import { getPath, setPath } from "../lib/cli/path.js";
import { ROOT } from "../lib/paths.js";

test("read-only rack, sample, groove and take lane paths against the staged bridge", { timeout: 15000 }, async (t) => {
  const child = spawn("python", ["-B", "test/helpers/inspection.py"], { cwd: ROOT, windowsHide: true });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const closed = new Promise((resolve) => child.on("close", resolve));
  t.after(async () => {
    child.stdin.end();
    assert.equal(await closed, 0, stderr);
  });
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const live = {
    async sendCommand(op: { name: string }) {
      assert.equal(op.name, "get_prop");
      child.stdin.write(JSON.stringify(op) + "\n");
      const reply = await replies.next();
      if (reply.done) throw new Error("Fixture closed. " + stderr);
      const result = JSON.parse(reply.value);
      if (result.error) throw new Error(result.error);
      return result.value;
    },
  } as unknown as Ableton;
  const read = (path: string) => getPath(live, path);
  const track = "track[Drums]";
  const kit = track + ".device[Kit]";
  const nested = kit + ".pad[Kick].chain[0].device[Layers].chain[Layer].device[Simpler]";
  const pads = await read(kit + ".drum_pads") as { id: string; note: number; chain_count: number }[];
  assert.deepEqual(pads.map((p) => [p.note, p.chain_count]), [[36, 1], [39, 1], [40, 0], [41, 0]]);
  assert.equal(new Set(pads.map((p) => p.id)).size, 4);
  assert.equal(await read(kit + ".visiblePad[1].note"), 39);
  assert.equal(await read(kit + ".pad[0].chain[0].in_note"), 36);
  assert.deepEqual(await read(kit + ".pad[2].chains"), []);
  await assert.rejects(read(kit + ".pad[Clap]"), /ambiguous/);
  await assert.rejects(read(kit + ".pad[Ki]"), /no pad/);
  await assert.rejects(read(kit + ".pad[20]"), /no pad 20/);
  const a = await read(kit + ".pad[0].chain[0]") as { id: string };
  const b = await read(kit + ".pad[1].chain[0]") as { id: string };
  assert.notEqual(a.id, b.id);
  assert.equal(await read(kit + ".chain[0].mixer.send[0].value"), 0.7);
  assert.equal(await read(kit + ".selector.value"), 0.7);
  assert.equal(await read(kit + ".returnChain[0].mixer.activator.name"), "Gain");
  assert.equal(await read(nested + ".sample.file_path"), "Kick.wav");
  assert.deepEqual(await read(nested + ".sample.slices"), [5, 109, 2000]);
  assert.deepEqual(await read(nested + ".sample.warp_markers"), [{ beat_time: 1.5, sample_time: 22050 }]);
  assert.deepEqual(await read(nested + ".param[Gain]"), { name: "Gain", min: 0, max: 1, value: 0.7, is_quantized: false });
  assert.equal(await read(track + ".device[1].sample.sample_rate"), 44100);
  assert.equal(await read(track + ".device[Empty].sample"), null);
  await assert.rejects(read(track + ".device[Empty].sample.slices"), /no sample \(empty\)/);
  await assert.rejects(read(kit + ".sample"), /Cannot read device.sample/);
  assert.equal(await read(track + ".lane[B].arr[Take].file_path"), "Take.wav");
  assert.deepEqual(await read(track + ".lane[0].arrangement_clips"), []);
  assert.equal(await read("song.groove[Swing].timing_amount"), 0.6);
  for (const path of [kit + ".pad[0].mute", kit + ".drum_pads", nested + ".param[Gain].value",
    nested + ".sample.gain", track + ".lane[B].arr[0].name", "groove[0].timing_amount"]) {
    await assert.rejects(setPath(live, path, "1"), /read-only/);
  }
});

test("inspection errors keep their cause and invalid child IDs never reach the next hop", async () => {
  for (const broken of [null, [{}], "timeout"]) {
    const live = {
      async sendCommand({ args: { prop } }: {args: { prop: string }}) {
        if (prop === "tracks" || prop === "devices") return [{ id: "ok" }];
        if (prop !== "chains") throw new Error("Unexpected lookup");
        if (broken === "timeout") throw new Error("bridge timeout");
        return broken;
      },
    } as unknown as Ableton;
    await assert.rejects(getPath(live, "track[0].device[0].chain[0].name"), /did not return a list|no object ID|bridge timeout/);
  }
});
