// Offline check of the `able` path grammar, value parsing, and path resolution against a fake Live.
// No Live needed. usage: node_modules/.bin/tsx scripts/test-able-path.ts
import assert from "node:assert/strict";
import { parsePath, parseValue, getPath, setPath } from "../lib/cli/path.js";
import { parseNumeric } from "../lib/cli/refs.js";
import { deviceParams, batchAvailable } from "../lib/batch.js";

// ---- parse
assert.deepEqual(parsePath("song.tempo"), [{ name: "song" }, { name: "tempo" }]);
assert.deepEqual(parsePath("track[0].device[Operator].param[Filter Freq].value"), [
  { name: "track", ref: "0" }, { name: "device", ref: "Operator" }, { name: "param", ref: "Filter Freq" }, { name: "value" },
]);
assert.deepEqual(parsePath("track[Bass.1].mute"), [{ name: "track", ref: "Bass.1" }, { name: "mute" }]); // dots inside [] are part of the name
assert.deepEqual(parsePath("track[a\\]b].name"), [{ name: "track", ref: "a]b" }, { name: "name" }]); // escaped ]
assert.deepEqual(parsePath("master.device[Limiter].param[Gain].value").map((s) => s.name), ["master", "device", "param", "value"]);
for (const bad of ["", "track[", "track[]", "track[0]x", "track..name", "track.", "1track", "track[0].", ".tempo"]) assert.throws(() => parsePath(bad), /bad path/, `should reject ${JSON.stringify(bad)}`);

// ---- values
assert.equal(parseValue("120", "tempo"), 120);
assert.equal(parseValue("true", "mute"), true);
assert.equal(parseValue("808", "name"), "808"); // names stay text
assert.equal(parseValue("Lead", "color_name"), "Lead");
assert.equal(parseNumeric("40%", 0, 10), 4);
assert.equal(parseNumeric("-12", -70, 6), -12);
assert.equal(parseNumeric("50%", -1, 1), 0);
assert.throws(() => parseNumeric("loud", 0, 1));

// ---- resolve against a fake Live. Objects by id; ops answer get_prop/set_prop like the Remote Script.
const M: Record<string, Record<string, any>> = {
  song: { tempo: 124, tracks: [{ id: "t0", name: "Drums" }, { id: "t1", name: "Bass" }], scenes: [{ id: "s0", name: "Intro" }], master_track: { id: "tm", name: "Master" }, return_tracks: [] },
  t1: { mute: false, devices: [{ id: "d0", name: "Operator", class_name: "InstrumentVector" }], clip_slots: [{ id: "c0", has_clip: true }, { id: "c1", has_clip: false }], mixer_device: { id: "m1" } },
  d0: { parameters: [{ id: "p0", name: "Filter Freq ", value: 5, is_quantized: false }, { id: "p1", name: "Osc-A Wave", value: 0, is_quantized: true }] },
  p0: { min: 20, max: 20000, value: 5 }, p1: { min: 0, max: 7, value: 0 },
  c0: { clip: { id: "k0", name: "Hats" } }, c1: { clip: null }, s0: { name: "Intro" }, k0: { name: "Hats" }, m1: { volume: { id: "v1", name: "Volume", value: 0.85, is_quantized: false } }, v1: { min: 0, max: 1, value: 0.85 },
};
let noBatch = false;
const log: string[] = [];
const one = (op: any) => {
  const o = M[op.nsid ?? op.ns];
  if (!o) throw new Error("no such object " + op.nsid);
  if (op.name === "get_prop") return o[op.args.prop];
  if (op.name === "set_prop") return (o[op.args.prop] = op.args.value), (log.push(`${op.nsid ?? op.ns}.${op.args.prop}=${op.args.value}`), null);
  throw new Error("unsupported " + op.name);
};
const fake = {
  async sendCommand(cmd: any) {
    if (cmd.ns === "batch") {
      if (noBatch) throw new Error("No handler for namespace batch");
      return cmd.args.ops.map((op: any) => {
        try { return { ok: true, result: one(op) }; } catch (e) { return { ok: false, error: (e as Error).message }; }
      });
    }
    return one(cmd);
  },
} as any;

assert.equal(await getPath(fake, "song.tempo"), 124);
assert.equal(await getPath(fake, "tempo"), 124); // song root is optional
assert.equal(await getPath(fake, "track[Bass].mute"), false);
assert.equal(await getPath(fake, "track[1].mute"), false);
assert.equal(await getPath(fake, "track[Bass].device[Operator].param[Filter Freq].value"), 5); // padded name matches trimmed
assert.deepEqual(await getPath(fake, "track[1].device[0].param[Osc-A Wave]"), { name: "Osc-A Wave", value: 0, min: 0, max: 7, is_quantized: true });
assert.equal(await getPath(fake, "track[Bass].slot[0].clip.name"), "Hats");
assert.equal(await getPath(fake, "track[Bass].mixer.volume.value"), 0.85);
assert.equal((await getPath(fake, "master")) as any, M.song.master_track);
await assert.rejects(getPath(fake, "track[Nope].mute"), /no track "Nope"/);
await assert.rejects(getPath(fake, "track[9].mute"), /no track 9/);
await assert.rejects(getPath(fake, "track.mute"), /needs a \[ref\]/);
await assert.rejects(getPath(fake, "track[0].tempo.x"), /not a child/);
await assert.rejects(getPath(fake, "track[Bass].slot[1].clip.name"), /no clip|empty|no object/i);
await setPath(fake, "song.tempo", "128");
assert.equal(M.song.tempo, 128);
await setPath(fake, "track[Bass].device[Operator].param[Filter Freq].value", "50%");
assert.equal(M.p0.value, 10010);
await setPath(fake, "scene[0].name", "808");
await assert.rejects(setPath(fake, "track[Bass].device[Operator].param[Filter Freq].value", "99999"), /outside/);
await assert.rejects(setPath(fake, "song.tempo", "50%"), /percent/);
await assert.rejects(setPath(fake, "track[Bass]", "1"), /not a property/);

// ---- batch, with and without the Remote Script handler
const p = await deviceParams(fake, "d0");
assert.deepEqual(p.map((x) => [x.name, x.min, x.max, x.is_quantized]), [["Filter Freq", 20, 20000, false], ["Osc-A Wave", 0, 7, true]]);
assert.equal(batchAvailable(), true);
noBatch = true;
const p2 = await deviceParams(fake, "d0"); // falls back to single commands
assert.deepEqual(p2, p);
assert.equal(batchAvailable(), false);
console.log("able path/batch tests: ok");
