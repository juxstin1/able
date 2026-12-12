// The `able get/set` path grammar, value parsing and resolution against a fake Live.
// Supersedes nothing: scripts/test-able-path.ts still runs standalone and covers the same ground.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePath, parseValue, getPath, setPath } from "../lib/cli/path.js";
import { parseNumeric, pick, resolveTrack, resolveDevice, closest, visible } from "../lib/cli/refs.js";
import { OWN_MARK } from "../lib/midi.js";
import { FakeLive, FakeTrack, FakeDevice, FakeParam, FakeClip, FakeSlot } from "./helpers/fake-live.js";

test("parsePath: names, refs, dots inside refs, escapes", () => {
  assert.deepEqual(parsePath("song.tempo"), [{ name: "song" }, { name: "tempo" }]);
  assert.deepEqual(parsePath("track[0].device[Operator].param[Filter Freq].value"), [
    { name: "track", ref: "0" },
    { name: "device", ref: "Operator" },
    { name: "param", ref: "Filter Freq" },
    { name: "value" },
  ]);
  assert.deepEqual(parsePath("track[Bass.1].mute"), [{ name: "track", ref: "Bass.1" }, { name: "mute" }]);
  assert.deepEqual(parsePath("track[a\\]b].name"), [{ name: "track", ref: "a]b" }, { name: "name" }]);
  assert.deepEqual(parsePath("track[a\\\\b].name")[0], { name: "track", ref: "a\\b" });
});

test("parsePath rejects malformed paths with the position", () => {
  for (const bad of ["", "  ", "track[", "track[]", "track[ ]", "track[0]x", "track..name", "track.", "1track", "track[0].", ".tempo", "tr ack"])
    assert.throws(() => parsePath(bad), /bad path/, `should reject ${JSON.stringify(bad)}`);
  assert.throws(() => parsePath("track[0]x"), /\(at 8\)/);
});

test("parseValue: JSON when it parses, else text; .name is always text", () => {
  assert.equal(parseValue("120", "tempo"), 120);
  assert.equal(parseValue("true", "mute"), true);
  assert.equal(parseValue("null", "x"), null);
  assert.equal(parseValue('"7"', "x"), "7");
  assert.equal(parseValue("808", "name"), "808");
  assert.equal(parseValue("Lead", "color_name"), "Lead");
});

test("parseNumeric: percentages map onto min..max", () => {
  assert.equal(parseNumeric("40%", 0, 10), 4);
  assert.equal(parseNumeric("50%", -1, 1), 0);
  assert.equal(parseNumeric(" 100% ", 20, 20000), 20000);
  assert.equal(parseNumeric("-12", -70, 6), -12);
  assert.equal(parseNumeric("0.5", 0, 1), 0.5);
  assert.throws(() => parseNumeric("loud", 0, 1), /not a number or a percentage/);
  // Number("") is 0: a blank value used to set the param to 0 (or clamp it to min) instead of failing.
  assert.throws(() => parseNumeric("", 0, 1), /not a number/);
  assert.throws(() => parseNumeric("   ", 0, 1), /not a number/);
});

test("pick: exact trimmed name wins over index, ambiguity and misses are explained", () => {
  const items = [{ n: "Drums" }, { n: " Bass " }, { n: "1" }, { n: "Dup" }, { n: "Dup" }];
  const nameOf = (x: { n: string }) => x.n;
  assert.equal(pick(items, "Bass", nameOf, "track").index, 1);
  assert.equal(pick(items, "1", nameOf, "track").index, 2, "a track literally named 1 beats index 1");
  assert.equal(pick(items, "0", nameOf, "track").index, 0);
  assert.throws(() => pick(items, "Dup", nameOf, "track"), /ambiguous \(indexes 3, 4\)/);
  assert.throws(() => pick(items, "9", nameOf, "track"), /no track 9 \(there are 5, indexes 0-4\)/);
  assert.throws(() => pick(items, "Nope", nameOf, "track"), /no track "Nope"\. Have: Drums \| Bass/);
  assert.equal(pick(items, "1", nameOf, "slot", true).index, 1, "indexOnly skips names");
  assert.throws(() => pick(items, "Bass", nameOf, "slot", true), /no slot "Bass"\.$/);
});

test("resolveTrack / resolveDevice against the object model", async () => {
  const live = new FakeLive({ tracks: [new FakeTrack("Drums"), new FakeTrack("Bass", [new FakeDevice("Operator"), new FakeDevice("EQ Eight")])] });
  const r = await resolveTrack(live as any, "Bass");
  assert.equal(r.index, 1);
  assert.equal(r.name, "Bass");
  const m = await resolveTrack(live as any, " master ");
  assert.equal(m.index, -1);
  assert.equal(m.track, live.master as any);
  const d = await resolveDevice(r.track, "1");
  assert.equal(d.name, "EQ Eight");
  await assert.rejects(resolveDevice(r.track, "Reverb"), /no device on "Bass" "Reverb"/);
});

// ---- getPath / setPath: one id-keyed object map that answers get_prop / set_prop like the Remote Script.
function pathLive() {
  const live = new FakeLive({
    tempo: 124,
    tracks: [
      new FakeTrack("Drums"),
      new FakeTrack("Bass", [new FakeDevice("Operator", [new FakeParam("Filter Freq ", 5, 20, 20000), new FakeParam("Osc-A Wave", 0, 0, 7, { quantized: true })])], 2),
    ],
    scenes: ["Intro"],
  });
  return live;
}

test("getPath reads properties, objects and params", async () => {
  const live = pathLive();
  assert.equal(await getPath(live as any, "song.tempo"), 124);
  assert.equal(await getPath(live as any, "tempo"), 124, "song root is optional");
  assert.equal(await getPath(live as any, "track[Bass].mute"), false);
  assert.equal(await getPath(live as any, "track[1].mute"), false);
  assert.equal(await getPath(live as any, "track[Bass].device[Operator].param[Filter Freq].value"), 5, "padded name matches trimmed");
  assert.deepEqual(await getPath(live as any, "track[1].device[0].param[Osc-A Wave]"), { name: "Osc-A Wave", value: 0, min: 0, max: 7, is_quantized: true });
  assert.equal(await getPath(live as any, "scene[Intro].name"), "Intro");
  assert.deepEqual(await getPath(live as any, "master"), { ...live.master.raw });
});

test("getPath errors say what was wrong", async () => {
  const live = pathLive();
  await assert.rejects(getPath(live as any, "track[Nope].mute"), /no track "Nope"/);
  await assert.rejects(getPath(live as any, "track[9].mute"), /no track 9/);
  await assert.rejects(getPath(live as any, "track.mute"), /needs a \[ref\]/);
  await assert.rejects(getPath(live as any, "master[0].name"), /takes no \[ref\]/);
  await assert.rejects(getPath(live as any, "track[0].tempo.x"), /not a child of track/);
  await assert.rejects(getPath(live as any, "track[0].mute[1]"), /takes no \[ref\]/);
  await assert.rejects(getPath(live as any, "track[Bass].slot[0].clip.name"), /no clip \(empty\)/);
  await assert.rejects(getPath(live as any, "track[Bass].slot[Bass].clip"), /no slot "Bass"/, "slots are index-only");
});

test("setPath writes, scales percentages, guards ranges", async () => {
  const live = pathLive();
  const ff = live.tracks[1].devices[0].params[0];
  assert.deepEqual(await setPath(live as any, "song.tempo", "128"), { set: "song.tempo", value: 128 });
  assert.equal(live.tempo, 128);
  await setPath(live as any, "track[Bass].device[Operator].param[Filter Freq].value", "50%");
  assert.equal(ff.value, 10010);
  await setPath(live as any, "scene[0].name", "808");
  assert.equal(live.scenes[0].raw.name, "808", "names stay text, not the number 808");
  await setPath(live as any, "track[Drums].mute", "true");
  assert.equal(live.tracks[0].raw.mute, true);
  await assert.rejects(setPath(live as any, "track[Bass].device[Operator].param[Filter Freq].value", "99999"), /outside Filter Freq's range 20\.\.20000/);
  assert.equal(ff.value, 10010, "a refused write changes nothing");
  await assert.rejects(setPath(live as any, "song.tempo", "50%"), /percent values only apply/);
  await assert.rejects(setPath(live as any, "track[Bass]", "1"), /ends on a track, not a property/);
});

// ---- owned clips: every tool-made clip name ends in OWN_MARK (U+200B), which .trim() does not strip

test("pick: an owned name is addressed by its visible name; the mark is ignored on both sides", () => {
  const items = [{ n: "theirs" }, { n: "ukg-7 drums" + OWN_MARK }, { n: " Sub " + OWN_MARK }];
  const nameOf = (x: { n: string }) => x.n;
  assert.equal(pick(items, "ukg-7 drums", nameOf, "arr").index, 1);
  assert.equal(pick(items, "ukg-7 drums" + OWN_MARK, nameOf, "arr").index, 1, "a pasted name that kept the mark still matches");
  assert.equal(pick(items, "Sub", nameOf, "arr").index, 2);
  assert.throws(() => pick([{ n: "x" + OWN_MARK }, { n: "x" }], "x", nameOf, "arr"), /ambiguous \(indexes 0, 1\)/);
  assert.throws(() => pick(items, "nope", nameOf, "arr"), (e: Error) => !e.message.includes(OWN_MARK), "the Have: list shows visible names");
  assert.equal(visible(" a" + OWN_MARK + " "), "a");
});

test("closest: nearest names first, case-insensitive, at most n", () => {
  const names = ["Filter Freq", "Filter Res", "Filter Type", "Ae Decay", "Osc-A Wave"];
  assert.deepEqual(closest("Filtr Freq", names), ["Filter Freq", "Filter Res", "Filter Type"]);
  assert.deepEqual(closest("ae decy", names, 1), ["Ae Decay"]);
  assert.equal(closest("x", ["a", "b"], 3).length, 2);
});

function clipLive() {
  const bass = new FakeTrack("Bass", [], 2);
  bass.arrangement = [new FakeClip("ukg-7 drums" + OWN_MARK, 0, 16), new FakeClip("my take", 16, 8)];
  bass.slots[1] = new FakeSlot(new FakeClip("Sub" + OWN_MARK, 0, 8));
  return { live: new FakeLive({ tracks: [bass] }), bass };
}

test("get addresses an owned clip by its visible name (Arrangement and Session)", async () => {
  const { live } = clipLive();
  assert.equal(await getPath(live as any, "track[Bass].arr[ukg-7 drums].start_time"), 0);
  assert.equal(await getPath(live as any, "track[Bass].arr[my take].start_time"), 16);
  assert.equal(await getPath(live as any, "track[Bass].slot[1].clip.name"), "Sub" + OWN_MARK);
});

test("set ...clip.name keeps the mark on an owned clip, and never adds one to a foreign clip", async () => {
  const { live, bass } = clipLive();
  const r = await setPath(live as any, "track[Bass].arr[ukg-7 drums].name", "verse drums");
  assert.deepEqual(r, { set: "track[Bass].arr[ukg-7 drums].name", value: "verse drums", ours: true });
  assert.equal(bass.arrangement[0].raw.name, "verse drums" + OWN_MARK, "renaming did not disown it");
  assert.equal(await getPath(live as any, "track[Bass].arr[verse drums].start_time"), 0, "and the new name addresses it");
  await setPath(live as any, "track[Bass].arr[verse drums].name", "again" + OWN_MARK);
  assert.equal(bass.arrangement[0].raw.name, "again" + OWN_MARK, "a mark in the value is not doubled");
  await setPath(live as any, "track[Bass].slot[1].clip.name", "Sub 2");
  assert.equal(bass.slots[1].clip!.raw.name, "Sub 2" + OWN_MARK, "Session clips too");
  assert.deepEqual(await setPath(live as any, "track[Bass].arr[my take].name", "your take"), { set: "track[Bass].arr[my take].name", value: "your take" });
  assert.equal(bass.arrangement[1].raw.name, "your take", "a foreign clip stays foreign");
  // Legacy-named clips (made before the mark existed) count as ours, so a rename marks them.
  bass.arrangement[1].raw.name = "ukg-3 bass";
  await setPath(live as any, "track[Bass].arr[ukg-3 bass].name", "old bass");
  assert.equal(bass.arrangement[1].raw.name, "old bass" + OWN_MARK);
});
