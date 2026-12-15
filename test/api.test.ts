import assert from "node:assert/strict";
import { test } from "node:test";
import { counts, coverage, members, patches, snapshot } from "../lib/api.js";
import { lookup } from "../lib/cli/index.js";
import { mayWrite } from "../lib/cli/house.js";
import { parsePath } from "../lib/cli/path.js";
import type { Ctx } from "../lib/cli/types.js";

const scan = snapshot();
const lom = members(scan, "lom");
const py = members(scan, "python");
const row = (key: string, rows = lom) => {
  const match = rows.find((r) => r.object + "." + r.name === key);
  assert.ok(match, key);
  return match;
};

test("each reference counts a member once, even for multiple access modes", () => {
  for (const rows of [lom, py]) {
    const { total, typed, direct, candidate, bridge, unknown } = counts(rows);
    assert.equal(total, typed + direct + candidate + bridge + unknown);
    assert.equal(new Set(rows.map((r) => r.object + "." + r.name)).size, total);
  }
  if (scan.reference.version === "12.4.5") {
    assert.equal(lom.length, 588);
    assert.equal(lom.filter((r) => r.kind === "function").length, 163);
    assert.equal(lom.filter((r) => r.kind === "child").length, 64);
  }
  assert.ok(py.every((r) => !r.name.endsWith("_listener")));
  assert.equal(row("Clip.create_automation_envelope", py).method, undefined, "ignore empty client stub");
  assert.equal(row("Browser.load_item", py).method, "loadItem");
  assert.ok(!lom.some((r) => r.object === "Browser"));
});

test("published and Python coverage each reconcile across member kinds", () => {
  for (const rows of [lom, py, []]) {
    const report = coverage(rows);
    assert.equal(report.matched + report.gaps, report.total);
    assert.equal(report.gaps, report.candidate + report.bridge + report.unknown);
    for (const key of ["total", "matched", "gaps", "typed", "direct"] as const) {
      assert.equal(report.byKind.reduce((sum, group) => sum + group[key], 0), report[key]);
    }
    assert.ok(report.inspectionReads <= report.direct);
  }
  assert.equal(coverage(py).byKind.some((r) => r.kind === "child"), false);
  const mix = coverage([row("Device.name"), row("DriftDevice.voice_mode_index"), row("DeviceParameter.str_for_value"),
    row("Sample.insert_slice"), row("Clip.playing_status")]);
  assert.equal(mix.matched, 3);
  assert.equal(mix.inspectionReads, 1);
  assert.equal(mix.gaps, 2);
});

test("offline kind filters combine with class selection and gap status", async () => {
  const cmd = lookup("api")!;
  const ctx = { live: () => assert.fail("no Live connection") } as unknown as Ctx;
  const run = (...args: string[]) => cmd.run(args, ctx) as Promise<any>;
  const summary = await run();
  assert.deepEqual(summary.byKind, coverage(lom).byKind);
  const calls = await run("--kind", "function", "--gaps");
  assert.equal(calls.total, summary.byKind.find((g: any) => g.kind === "function").gaps);
  assert.equal(calls.matched, 0);
  assert.ok(calls.members.every((r: any) => r.kind === "function"));
  const clips = await run("Clip", "--kind=function", "--gaps");
  assert.deepEqual(clips.members, calls.members.filter((r: any) => r.object === "Clip"));
  assert.ok(clips.members.some((r: any) => r.name === "get_notes_by_id"));
  const groups = await run("--classes", "--kind", "child");
  assert.equal(groups.classes.reduce((n: number, c: any) => n + c.total, 0), groups.total);
  assert.equal((await run("--python", "--kind", "child")).total, 0);
  await assert.rejects(run("--kind", "invalid"), /--kind/);
  await assert.rejects(run("--kind"), /needs a value/);
});

test("partial operations and observe-only events do not invent read or write support", () => {
  assert.deepEqual(row("Clip.notes").typed, ["observe"]);
  assert.equal(row("Clip.notes").path, undefined);
  assert.equal(row("Clip.notes").method, undefined);
  const altered = structuredClone(scan);
  altered.client.Track.set = [];
  altered.client.Track.observe = [];
  const mute = row("Track.mute", members(altered, "lom"));
  assert.deepEqual(mute.access, ["get", "set", "observe"]);
  assert.deepEqual(mute.typed, ["get"]);
  assert.equal(row("Song.View.select_device").method, "selectDevice");
  assert.equal(row("Application.get_major_version").getter, "major_version");
  altered.handlers.application = [];
  assert.equal(row("Application.get_major_version", members(altered, "lom")).status, "candidate");
  assert.equal(row("DeviceParameter.str_for_value").direct, "lib/cli/patch.ts");
});

test("device members stay on the declaring class and require a real parent route", () => {
  assert.equal(row("Device.name").path, "song.track[0].device[0].name");
  assert.ok(!py.some((r) => r.object === "RackDevice" && r.name === "name"));
  assert.equal(row("RackDevice.chains").status, "direct");
  assert.equal(row("RackDevice.chains").path, "song.track[0].device[0].chain[0]");
  assert.equal(row("RackDevice.randomize_macros").status, "candidate");
  assert.equal(row("Sample.insert_slice").status, "bridge");
  assert.equal(row("Sample.slices").path, "song.track[0].device[0].sample.slices");
  assert.equal(row("TakeLane.arrangement_clips").path, "song.track[0].lane[0].arr[0]");
  assert.equal(row("DrumPad.chains").path, "song.track[0].device[0].pad[0].chain[0]");
  assert.equal(row("ChainMixerDevice.volume").path, "song.track[0].device[0].chain[0].mixer.volume");
  assert.equal(row("Envelope.insert_step", py).handler, "insert_envelope_step");
  const unpatched = structuredClone(scan);
  delete unpatched.handlers.inspect;
  const base = members(unpatched, "lom");
  assert.equal(row("RackDevice.chains", base).status, "bridge");
  assert.equal(row("RackDevice.chains", base).path, undefined);
  assert.equal(row("Sample.slices", base).status, "bridge");
  const altered = structuredClone(scan);
  altered.handlers.track = altered.handlers.track.filter((m) => m !== "get_devices");
  const noDevices = members(altered, "lom");
  assert.equal(row("RackDevice.randomize_macros", noDevices).status, "bridge");
  assert.equal(row("DeviceParameter.value", noDevices).path, "song.track[0].mixer.volume.value", "mixer still exposes params");
  assert.equal(row("DrumPad.name", noDevices).path, undefined);
  assert.equal(row("Track.name", noDevices).status, "typed");
  altered.handlers.track = altered.handlers.track.filter((m) => m !== "get_mixer_device");
  assert.equal(row("DeviceParameter.value", members(altered, "lom")).path, undefined);
  for (const r of lom) if (r.path) assert.ok(parsePath(r.path).length);
});

test("tuning and Max bus fields require working read-only child paths", () => {
  assert.equal(row("Song.tuning_system").path, "song.tuning");
  assert.equal(row("TuningSystem.reference_pitch").path, "song.tuning.reference_pitch");
  assert.equal(row("MaxDevice.midi_outputs").path, "song.track[0].device[0].midiOutput[0]");
  assert.equal(row("DeviceIO.routing_type").path, "song.track[0].device[0].audioInput[0].routing_type");
  assert.equal(row("DeviceIO.available_routing_types", py).handler, "get_prop");
  const altered = structuredClone(scan);
  const children = altered.inspection.children!;
  delete children.song.tuning_system;
  for (const name of ["audio_inputs", "audio_outputs", "midi_inputs", "midi_outputs"]) delete children.device[name];
  const rows = members(altered, "lom");
  for (const key of ["Song.tuning_system", "TuningSystem.name", "MaxDevice.audio_outputs", "DeviceIO.routing_channel"]) {
    assert.equal(row(key, rows).status, "bridge");
    assert.equal(row(key, rows).path, undefined);
  }
});

test("reports require the exact profile, a reachable object and both ends of the describe command", () => {
  const key = "DriftDevice.voice_mode_index";
  const voice = row(key);
  assert.equal(voice.status, "direct");
  assert.equal(voice.handler, "describe");
  assert.equal(voice.namespace, "inspect");
  assert.equal(voice.command, 'able inspect "song.track[0].device[0]" voice_mode_index');
  assert.equal(voice.path, undefined);
  assert.deepEqual(voice.typed, []);
  assert.equal(row(key, py).command, voice.command);
  assert.equal(row("Device.name").status, "typed");
  assert.equal(row("PluginDevice.is_editor_open").status, "unknown");
  assert.equal(row("Clip.playing_status").command, undefined);
  assert.equal(row("Sample.tones_grain_size").handler, "get_prop");
  assert.equal(row("DeviceParameter.display_value").command, 'able inspect "song.track[0].device[0].param[0]" display_value');
  for (const r of lom.filter((r) => r.command)) {
    assert.equal(r.kind, "property");
    assert.ok(r.access.includes("get"));
    assert.ok(parsePath(r.command!.split('"')[1]).length);
  }
  for (const remove of ["handler", "client", "profile", "route"]) {
    const data = structuredClone(scan);
    if (remove === "handler") data.handlers.inspect = ["get_prop"];
    if (remove === "client") delete data.direct["inspect.describe"];
    if (remove === "profile") delete data.inspection.devices!.DriftDevice;
    if (remove === "route") data.handlers.track = data.handlers.track.filter((op) => op !== "get_devices");
    const orphan = row(key, members(data, "lom"));
    assert.equal(orphan.status, remove === "route" ? "bridge" : "candidate");
    assert.equal(orphan.command, undefined);
  }
});

test("patch checks reject partial installation and inspection requests never open an undo step", async () => {
  const altered = structuredClone(scan);
  altered.handlers.clip = ["insert_envelope_step"];
  assert.equal(patches(altered).sessionEnvelope, false);
  altered.handlers.clip.push("clear_envelope_for_param");
  assert.equal(patches(altered).sessionEnvelope, true);
  assert.equal(mayWrite(["batch"], '[["api","Track","--gaps"]]'), false);
  assert.equal(mayWrite(["batch"], '[["inspect","track[0].device[0]"]]'), false);
  const cmd = lookup("api")!;
  const run = (...args: string[]) => cmd.run(args, { live: () => assert.fail("no Live connection") } as unknown as Ctx) as Promise<any>;
  assert.equal((await run()).total, lom.length);
  const gaps = await run("Track", "--gaps");
  assert.ok(gaps.members.every((m: any) => m.object === "Track" && !["typed", "direct"].includes(m.status)));
  assert.ok(gaps.members.some((m: any) => m.name === "create_take_lane"));
  assert.ok(!gaps.members.some((m: any) => m.name === "take_lanes"));
  assert.equal((await run("Song.View.select_device")).total, 1);
  assert.equal((await run("Envelope.insert_step", "--python")).total, 1);
  assert.equal((await run("--classes")).classes.length, new Set(lom.map((r) => r.object)).size);
  await assert.rejects(run("--unknown"), /able api/);
});
