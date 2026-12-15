// Real path resolution and real Python handlers on each side of an offline JSON pipe.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Ableton } from "ableton-js";
import { getPath, setPath } from "../lib/cli/path.js";
import { lookup } from "../lib/cli/index.js";
import type { Ctx } from "../lib/cli/types.js";
import { ROOT } from "../lib/paths.js";

function fixture(t: TestContext) {
  const child = spawn("python", ["-B", "test/helpers/inspection.py"], { cwd: ROOT, windowsHide: true });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const closed = new Promise((resolve) => child.on("close", resolve));
  t.after(async () => {
    child.stdin.end();
    assert.equal(await closed, 0, stderr);
  });
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return {
    async sendCommand(op: { name: string; ns: string }) {
      assert.ok(op.name === "get_prop" || (op.ns === "inspect" && op.name === "describe"));
      child.stdin.write(JSON.stringify(op) + "\n");
      const reply = await replies.next();
      if (reply.done) throw new Error("Fixture closed. " + stderr);
      const result = JSON.parse(reply.value);
      if (result.error) throw new Error(result.error);
      return result.value;
    },
  } as unknown as Ableton;
}

test("inspect reports with class-specific labels, partial failures and only read operations", { timeout: 15000 }, async (t) => {
  const live = fixture(t);
  const cmd = lookup("inspect")!;
  const ctx = { live: async () => live } as Ctx;
  const report = (...args: string[]) => cmd.run(args, ctx) as Promise<any>;
  const track = "track[Drums]";
  const drift = track + ".device[Keys]";
  const nested = track + ".device[Kit].chain[0].device[Layers].chain[0].device[Bass]";
  assert.deepEqual((await report()).values.scale_intervals, [0, 2, 4, 5, 7, 9, 11]);
  assert.deepEqual((await report("scene[0]", "time_signature_enabled", "time_signature_numerator")).values,
    { time_signature_enabled: true, time_signature_numerator: 3 });
  assert.equal((await report(track, "performance_impact")).values.performance_impact, 0.05);
  assert.equal((await report(track + ".arr[0]", "sample_rate")).values.sample_rate, 44100);
  assert.equal((await report(track + ".lane[B].arr[0]", "is_take_lane_clip")).values.is_take_lane_clip, true);
  assert.equal((await report(track + ".device[1].param[0]", "display_value")).values.display_value, -3.1);
  assert.equal((await report(track + ".device[1].sample", "texture_flux")).values.texture_flux, 0.4);
  assert.equal(await getPath(live, track + ".device[1].sample.beats_transient_loop_mode"), 1);
  assert.deepEqual((await report(track + ".device[1]", "voices", "retrigger")).values, { voices: 8, retrigger: false });
  const full = await report(drift);
  assert.equal(full.profile, "DriftDevice");
  assert.equal(full.values.voice_mode_index, 0);
  assert.equal(full.labels.voice_mode_index, "Poly");
  assert.equal(full.labels.mod_matrix_source_1_index, "LFO");
  assert.deepEqual(full.values.mod_matrix_target_1_list, []);
  assert.equal(full.labels.mod_matrix_target_1_index, null);
  assert.equal(full.values.voice_count_index, -1);
  assert.equal(full.labels.voice_count_index, null);
  assert.match(full.unavailable.pitch_bend_range, /RuntimeError: mode not available/);
  assert.ok(!("pitch_bend_range" in full.values));
  assert.deepEqual(await report(nested, "oscillator_1_wavetable_index", "oscillator_1_wavetable_category"), {
    profile: "WavetableDevice",
    values: { oscillator_1_wavetable_index: 1, oscillator_1_wavetable_category: 0 },
    labels: { oscillator_1_wavetable_index: "Saw", oscillator_1_wavetable_category: "Basic" },
    unavailable: {},
  });
  assert.deepEqual(await getPath(live, nested + ".oscillator_1_wavetables"), ["Sine", "Saw"]);
  assert.deepEqual((await report(track + ".device[Comp]", "available_input_routing_channels", "input_routing_type")).values,
    { available_input_routing_channels: [{ display_name: "Post FX", layout: 2 }], input_routing_type: { display_name: "Kit", category: 1 } });
  await assert.rejects(report(drift, "presets"), /Unsupported field for DriftDevice/);
  await assert.rejects(report(drift, "randomize_macros"), /Unsupported field/);
  await assert.rejects(report(drift, "name", "name"), /able inspect/);
  await assert.rejects(report(drift, "__class__"), /able inspect/);
  await assert.rejects(report(drift + ".name"), /object path/);
  await assert.rejects(report("song.groove[Swing]"), /Use able get for groove/);
  await assert.rejects(report(track + ".device[Empty].sample"), /is empty/);
});

test("tuning details and Max routing work on top-level and nested devices without setting routes", { timeout: 15000 }, async (t) => {
  const live = fixture(t);
  const read = (path: string) => getPath(live, path);
  const inspect = (path: string) => lookup("inspect")!.run([path], { live: async () => live } as Ctx) as Promise<any>;
  const top = "track[0].device[Router]";
  const nested = "track[0].device[Kit].returnChain[0].device[Router]";
  const tuning = await inspect("song.tuning");
  assert.deepEqual(tuning.unavailable, {});
  assert.deepEqual(tuning.values, {
    name: "Test scale", pseudo_octave_in_cents: 1200, number_of_notes_in_pseudo_octave: 3,
    lowest_note: { index_in_octave: 0, octave: -2 }, highest_note: { index_in_octave: 2, octave: 8 },
    reference_pitch: { index_in_octave: 1, octave: 4, frequency: 442 }, note_tunings: [0, 386.31, 701.96],
  });
  assert.deepEqual(await read("song.tuning.reference_pitch"), tuning.values.reference_pitch);
  const bus = await inspect(nested + ".audioInput[1]");
  const channel = { display_name: "Post FX", layout: 2 };
  const route = { display_name: "Bass", category: 4 };
  assert.deepEqual(bus.unavailable, {});
  assert.deepEqual(bus.values, {
    routing_type: route, routing_channel: channel, available_routing_channels: [channel],
    available_routing_types: [route], default_external_routing_channel_is_none: false,
  });
  const list = await read(top + ".audio_inputs") as any[];
  assert.equal(list.length, 2);
  assert.match(list[0].unavailable.routing_channel, /AttributeError/);
  assert.deepEqual(list[1].routing_type, route);
  assert.deepEqual(await read(top + ".audioOutput[0].routing_channel"), channel);
  assert.deepEqual(await read(nested + ".midi_inputs"), []);
  assert.equal(await read(top + ".midiOutput[0].routing_type"), null);
  await assert.rejects(read(top + ".audioInput[Bass]"), /no audioInput/);
  await assert.rejects(read(nested + ".midiInput[0]"), /no midiInput 0/);
  await assert.rejects(read(top + ".audioOutput[0].file_path"), /Unsupported inspection property/);
  for (const path of ["song.tuning.name", "song.tuning_system", top + ".audio_outputs",
    top + ".audioInput[1].routing_channel", nested + ".midiOutput[0].routing_type"]) {
    await assert.rejects(setPath(live, path, "1"), /read-only/);
  }
});

test("empty tuning systems do not produce invalid IDs", async () => {
  const live = { sendCommand: async () => null } as unknown as Ableton;
  assert.equal(await getPath(live, "song.tuning"), null);
  await assert.rejects(getPath(live, "song.tuning.name"), /no tuning \(empty\)/);
  await assert.rejects(lookup("inspect")!.run(["song.tuning"], { live: async () => live } as Ctx), /is empty/);
});

test("read-only rack, sample, groove and take lane paths against the staged bridge", { timeout: 15000 }, async (t) => {
  const live = fixture(t);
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
