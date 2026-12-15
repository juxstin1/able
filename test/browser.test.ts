import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as afterMicrotasks } from "node:timers/promises";
import type { Ableton } from "ableton-js";
import type { Track } from "ableton-js/ns/track";
import { findByPath, loadAndConfirm, loadOnTrack, walkRoot } from "../lib/browser.js";
import { FakeBrowserItem, FakeDevice, FakeLive, FakeTrack } from "./helpers/fake-live.js";
import { makeSandbox } from "./helpers/sandbox.js";

function library(items: FakeBrowserItem[], target = new FakeTrack("Keys")) {
  const fake = new FakeLive({ tracks: [target] });
  fake.application.browser.get = async () => items;
  return { fake, live: fake as unknown as Ableton, track: target as unknown as Track };
}

test("browser walk expands device presets, skips leaf formats and respects the depth limit", async (t) => {
  const device = new FakeBrowserItem("Synth", false);
  const folder = new FakeBrowserItem("Bank", true);
  device.children = [folder];
  const bankRead = t.mock.method(folder, "get");
  const leaves = ["Hit.WAV", "Take.alc", "Groove.agr", "Scale.ascl", "Bass.adv"].map((n) => new FakeBrowserItem(n, false));
  const reads = leaves.map((leaf) => t.mock.method(leaf, "get"));
  const { live } = library([device, ...leaves]);
  const seen: string[] = [];
  const rows = await walkRoot(live, "sounds", 1, (row) => seen.push(row.path.join("/")));
  assert.deepEqual(seen, ["Synth", "Hit.WAV", "Take.alc", "Groove.agr", "Scale.ascl", "Bass.adv", "Synth/Bank"]);
  assert.deepEqual(rows.map((r) => r.path.join("/")), seen);
  assert.equal(rows[0].device, true);
  assert.equal(rows.at(-1)?.loadable, false);
  assert.equal(bankRead.mock.callCount(), 0);
  assert.ok(reads.every((r) => r.mock.callCount() === 0));
});

test("parallel browser reads stay bounded and preserve parent order even if the first response is last", async () => {
  let active = 0, peak = 0;
  const parents = Array.from({ length: 20 }, (_, i) => {
    const item = new FakeBrowserItem("Pack " + i, true);
    item.get = async () => {
      peak = Math.max(peak, ++active);
      if (i === 0) await afterMicrotasks();
      else await Promise.resolve();
      active--;
      return [new FakeBrowserItem(i + ".adg", false)];
    };
    return item;
  });
  const rows = await walkRoot(library(parents).live, "packs", 1);
  assert.equal(peak, 12);
  assert.equal(active, 0);
  assert.deepEqual(rows.slice(20).map((r) => r.path), parents.map((p, i) => [p.raw.name, i + ".adg"]));
});

test("browser lookup descends through repeated folder names and selects a duplicate leaf by URI", async () => {
  const wrong = new FakeBrowserItem("Bass", true);
  const right = new FakeBrowserItem("Bass", true);
  const nested = new FakeBrowserItem("Bass", true);
  right.children = [nested];
  const first = new FakeBrowserItem("Deep.adv", false);
  const second = new FakeBrowserItem("Deep.adv", false);
  second.raw.uri = "pack:second";
  nested.children = [first, second];
  const { live } = library([wrong, right]);
  const parts = ["Bass", "Bass", "Deep.adv"];
  assert.equal(await findByPath(live, "sounds", parts, "pack:second"), second);
  assert.equal(await findByPath(live, "sounds", parts), first);
  await assert.rejects(findByPath(live, "sounds", ["Bass", "Missing"]), /browser path not found/);
});

test("rejecting an unloadable item leaves the track selection and device list untouched", async () => {
  const { live, fake, track } = library([new FakeBrowserItem("Bank", true)]);
  fake.selectedTrack = "existing";
  await assert.rejects(loadOnTrack(live, track, "sounds", ["Bank"]), /not loadable/);
  assert.equal(fake.selectedTrack, "existing");
  assert.deepEqual(fake.loaded, []);
});

test("load confirmation checks device IDs when a load replaces an instrument in place", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = new FakeTrack("Keys", [new FakeDevice("Old")]);
  const { live, fake, track } = library([new FakeBrowserItem("Preset.adv", false)], keys);
  fake.application.browser.loadItem = async () => {
    setTimeout(() => { keys.devices[0] = new FakeDevice("Replacement"); }, 150);
  };
  const load = loadAndConfirm(live, track, "sounds", ["Preset.adv"]);
  await afterMicrotasks();
  assert.equal(keys.devices[0].raw.name, "Old");
  t.mock.timers.tick(150);
  assert.equal(await load, "Replacement");
  assert.equal(keys.devices.length, 1);
});

test("load confirmation times out without issuing another load request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { live, fake, track } = library([new FakeBrowserItem("Pad.adv", false)]);
  const send = t.mock.method(fake.application.browser, "loadItem", async () => {});
  const rejected = assert.rejects(loadAndConfirm(live, track, "sounds", ["Pad.adv"]), /no new device appeared/);
  for (let i = 0; i < 20; i++) {
    await afterMicrotasks();
    t.mock.timers.tick(150);
  }
  await rejected;
  assert.equal(send.mock.callCount(), 1);
});

test("browser cache reads a temporary file and propagates malformed JSON", async (t) => {
  const sb = makeSandbox();
  t.after(() => sb.cleanup());
  const { readCache } = await sb.import<typeof import("../lib/browser.js")>("lib/browser.ts");
  const rows = await walkRoot(library([new FakeBrowserItem("Bass.adv", false)]).live, "sounds", 0);
  sb.write("out/browser.json", rows);
  assert.deepEqual(readCache(), rows);
  sb.write("out/browser.json", "{");
  assert.throws(() => readCache(), SyntaxError);
});
