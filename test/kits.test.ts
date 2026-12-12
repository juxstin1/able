// lib/kits.ts reads Drum Rack .adg files (gzipped XML) and caches a name -> path map in out/. The
// sandbox points LIVE_CORE / FACTORY_PACKS / USER_LIBRARY at its own folders, so these .adg fixtures
// are the whole world and the real kit cache is never touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import { makeSandbox } from "./helpers/sandbox.js";

/** A Drum Rack .adg: pads as [midi note, name]; Live stores ReceivingNote = 128 - note. */
function adg(pads: [number, string, ("UserName" | "Name")?][]): Buffer {
  const blocks = pads.map(([note, name, tag = "UserName"]) => `<DrumBranchPreset Id="0"><${tag} Value="${name}" /><ZoneSettings><ReceivingNote Value="${128 - note}" /></ZoneSettings></DrumBranchPreset>`);
  return zlib.gzipSync(`<?xml version="1.0"?><Ableton><GroupDevicePreset>${blocks.join("")}</GroupDevicePreset></Ableton>`);
}

const sb = makeSandbox();
test.after(() => sb.cleanup());
const garage = sb.write("_live/core/Drum Racks/Garage Kit.adg", adg([[36, "Kick Garage"], [37, "Rim Shot"], [38, "Snare 1"], [39, "Clap Wide"], [42, "Closed Hat"], [46, "Open Hat"], [49, "Crash"], [44, "Shaker"]]));
// The same kit name in a pack, laid out differently: the Core one must win, with a warning.
sb.write("_live/packs/Some Pack/Drum Racks/Garage Kit.adg", adg([[60, "Kick"], [62, "Snare"]]));
// No open hat, but a ride: the ride becomes the offbeat voice.
const rideKit = sb.write("_live/user/Presets/Instruments/Drum Rack/Ride Kit.adg", adg([[36, "BD 808"], [38, "SD"], [42, "HH"], [51, "Ride Bell"]]));
// A kit whose pads carry only <Name> (no UserName), with a short "C" name ignored as noise.
const named = sb.write("_live/core/Racks/Drum Racks/Named Kit.adg", adg([[40, "C", "Name"], [41, "Kick Deep", "Name"]]));
const kits = await sb.import<typeof import("../lib/kits.js")>("lib/kits.ts");

test("kitPads: notes from ReceivingNote, names from UserName or Name, sorted by note", () => {
  assert.deepEqual(kits.kitPads(garage).slice(0, 3), [{ note: 36, name: "Kick Garage" }, { note: 37, name: "Rim Shot" }, { note: 38, name: "Snare 1" }]);
  assert.deepEqual(kits.kitPads(named), [{ note: 40, name: "" }, { note: 41, name: "Kick Deep" }]);
});

test("padsFor maps roles by pad name", (t) => {
  t.mock.method(console, "error", () => {});
  const { pads, missing, file } = kits.padsFor(garage);
  assert.equal(file, garage);
  assert.deepEqual(
    { kick: pads.kick, rim: pads.rim, snare: pads.snare, clap: pads.clap, chat: pads.chat, ohat: pads.ohat, crash: pads.crash, perc: pads.perc },
    { kick: 36, rim: 37, snare: 38, clap: 39, chat: 42, ohat: 46, crash: 49, perc: 44 },
  );
  assert.deepEqual(missing.sort(), ["ride", "tom"]);
  assert.equal(pads.tom, 45, "missing roles fall back to the GM map");
});

test("padsFor: no open hat but a ride -> the ride plays the open hat's part", () => {
  const { pads, missing } = kits.padsFor(rideKit);
  assert.ok(missing.includes("ohat"));
  assert.equal(pads.ride, 51);
  assert.equal(pads.ohat, 51);
  assert.equal(pads.kick, 36, "BD / 808 is a kick");
});

test("padsFor by bare name scans the library once, Core wins, and a clashing layout warns", (t) => {
  const warn = t.mock.method(console, "error", () => {});
  const r = kits.padsFor("Garage Kit.adg");
  assert.equal(r.file, garage);
  assert.ok(fs.existsSync(sb.p("out", "kits.json")), "cache written in the sandbox");
  assert.deepEqual(Object.keys(kits.kitDupes()), ["Garage Kit.adg"]);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0].arguments[0]), /exists as 2 files with different pad layouts/);
  assert.equal(kits.padsFor("Ride Kit.adg").file, rideKit, "user presets are found too");
});

test("padsFor: unknown kit or missing path -> GM map, never a throw", () => {
  const r = kits.padsFor("No Such Kit.adg");
  assert.equal(r.file, undefined);
  assert.equal(r.pads.kick, 36);
  assert.deepEqual(r.missing, ["kit file not found; using GM map"]);
  assert.equal(kits.padsFor(sb.p("nope", "x.adg")).file, undefined);
});

test("out/kits.json maps every kit name found, including the Racks folder", () => {
  const cache = JSON.parse(fs.readFileSync(sb.p("out", "kits.json"), "utf8"));
  assert.equal(cache["Named Kit.adg"], named);
  assert.equal(kits.padsFor("Named Kit.adg").pads.kick, 41);
});
