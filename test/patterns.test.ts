import { test } from "node:test";
import assert from "node:assert/strict";
import { DRUM, pitch, seed, type Note } from "../lib/midi.js";
import { SCALES } from "../lib/scales.js";
import { trapHats, straightHats, kickSnare, bassline, chords, legacyChords, ostinato, hatFill, drumFill, UKG_KICKS } from "../lib/patterns.js";
import { STYLES, LEGACY_STYLES, OP_808, OP_PULSE } from "../lib/styles.js";

test("legacy spread voicing doubles the root below and puts the third an octave higher", () => {
  seed(42);
  const notes = legacyChords({ bars: 1, progression: [0], key: "C3", minor: true, voicing: "spread" });
  assert.deepEqual(notes.map((n) => n.pitch).sort((a, b) => a - b), [48, 60, 67, 70, 75]);
});

/** Every note is something Live will accept, and it lands inside the clip (humanise may nudge a hair). */
function assertValid(notes: Note[], beats: number, what: string) {
  assert.ok(notes.length > 0, `${what}: no notes`);
  for (const n of notes) {
    assert.ok(Number.isInteger(n.pitch) && n.pitch >= 0 && n.pitch <= 127, `${what}: pitch ${n.pitch}`);
    assert.ok(Number.isInteger(n.velocity) && n.velocity >= 1 && n.velocity <= 127, `${what}: velocity ${n.velocity}`);
    assert.ok(Number.isFinite(n.time) && n.time >= 0 && n.time < beats + 0.05, `${what}: time ${n.time}`);
    assert.ok(Number.isFinite(n.duration) && n.duration > 0, `${what}: duration ${n.duration}`);
  }
}
const same = <T>(fn: () => T, s = 7) => {
  seed(s);
  const a = fn();
  seed(s);
  return [a, fn()];
};
const near = (a: number, b: number, eps = 0.02) => Math.abs(a - b) <= eps;
const of = (ns: Note[], p: number) => ns.filter((n) => n.pitch === p);

test("scales are 7 ascending degrees from 0", () => {
  for (const [name, s] of Object.entries(SCALES)) {
    assert.equal(s.length, 7, name);
    assert.equal(s[0], 0, name);
    for (let i = 1; i < 7; i++) assert.ok(s[i] > s[i - 1] && s[i] < 12, name);
  }
});

test("every generator is deterministic under seed() and emits valid notes", () => {
  const gens: [string, () => Note[], number][] = [
    ["trapHats", () => trapHats({ bars: 4 }), 16],
    ["straightHats", () => straightHats({ bars: 4, base: 16 }), 16],
    ["kickSnare trap", () => kickSnare({ bars: 4, style: "trap" }), 16],
    ["kickSnare boombap", () => kickSnare({ bars: 4, style: "boombap" }), 16],
    ["kickSnare house", () => kickSnare({ bars: 4, style: "house" }), 16],
    ["kickSnare ukg", () => kickSnare({ bars: 4, style: "ukg" }), 16],
    ["chords", () => chords({ bars: 4 }), 16],
    ["ostinato", () => ostinato({ bars: 2 }), 8],
    ...(["roll32", "triplet", "accelerando", "stutter-gate"] as const).map((style): [string, () => Note[], number] => [`hatFill ${style}`, () => hatFill({ bars: 2, fillBeats: 2, style }), 8.5]),
    ...(["snare-buildup", "perc-cascade", "kick-snare-stutter", "snare-roll-sim"] as const).map((style): [string, () => Note[], number] => [`drumFill ${style}`, () => drumFill({ bars: 2, fillBeats: 2, style }), 8]),
  ];
  for (const [name, fn, beats] of gens) {
    const [a, b] = same(fn);
    assert.deepEqual(a, b, `${name} differs under the same seed`);
    assertValid(a, beats, name);
  }
  seed(1);
  const x = trapHats();
  seed(2);
  assert.notDeepEqual(trapHats(), x, "different seeds, different hats");
});

test("style parts: deterministic under seed(), and the seed changes the phrase-engine parts", () => {
  // ukg/house bass, keys and drums are the phrase engine now (lib/phrase.ts): a seeded 2-bar cell, not a
  // fixed pattern, so `loop.ts --seed` gives a different bassline. trap/boombap bass is still bassline().
  for (const [name, st] of Object.entries(STYLES))
    for (const part of ["drums", "hats", "bass", "keys", "keysCalm"] as const) {
      const arg = part === "drums" || part === "hats" ? { ...DRUM } : "F1";
      const call = (s: number) => {
        seed(s);
        return (st[part] as (bars: number, a: unknown) => Note[])(8, arg);
      };
      assert.deepEqual(call(3), call(3), `${name} ${part}`);
      const distinct = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((s) => JSON.stringify(call(s)))).size;
      const fixed = (name === "trap" || name === "boombap") && part === "bass";
      if (fixed) assert.equal(distinct, 1, `${name} ${part} is still bassline(), a fixed pattern`);
      else assert.ok(distinct >= 6, `${name} ${part}: ${distinct}/10 distinct across seeds`);
    }
});

test("bassline() shapes: pure functions of their options", () => {
  for (const style of ["808", "walking", "pulse", "ukg", "rolling", "fullclip"] as const) {
    const a = bassline({ bars: 4, root: "F1", style });
    assert.deepEqual(bassline({ bars: 4, root: "F1", style }), a, style);
    assertValid(a, 16, `bassline ${style}`);
  }
  const r = pitch("F1");
  const pulse = bassline({ bars: 2, root: "F1", style: "pulse" });
  assert.equal(pulse.length, 16);
  assert.ok(pulse.every((n) => n.pitch === r));
  const walk = bassline({ bars: 1, root: "F1", style: "walking" });
  assert.deepEqual(walk.map((n) => n.pitch - r), [0, 3, 7, 10], "1-3-5-7 of the minor scale");
  const full = bassline({ bars: 4, root: "F1", style: "fullclip" });
  assert.deepEqual(full.map((n) => [n.time, n.pitch - r]), [[0, 0], [4, 0], [8, 7], [12, -2]]);
  assert.ok(full.every((n) => n.duration > 4), "held notes overlap into the next bar for the glide");
  const maj = bassline({ bars: 1, root: "C1", style: "walking", scale: [...SCALES.major] });
  assert.deepEqual(maj.map((n) => n.pitch - pitch("C1")), [0, 4, 7, 11]);
});

test("kickSnare: house is four on the floor with claps on 2 and 4", () => {
  seed(3);
  const ns = kickSnare({ bars: 2, style: "house" });
  const kicks = of(ns, DRUM.kick).map((n) => n.time);
  assert.equal(kicks.length, 8);
  kicks.forEach((t, i) => assert.ok(near(t, i), `kick ${i} at ${t}`));
  assert.deepEqual(of(ns, DRUM.clap).map((n) => Math.round(n.time)), [1, 3, 5, 7]);
});

test("kickSnare: ukg 2-step kicks on 1 and the and-of-2, pickup every other bar", () => {
  seed(3);
  const ns = kickSnare({ bars: 4, style: "ukg" });
  const kicks = of(ns, DRUM.kick);
  assert.equal(kicks.length, 4 * 2 + 2);
  assert.ok(near(kicks[0].time, 0) && near(kicks[1].time, 1.5));
  assert.equal(of(ns, DRUM.rim).length, 2, "rim fill only in bar 4");
});

test("kickSnare: the ukg kick option - and2 (default), classic, four", () => {
  assert.deepEqual(UKG_KICKS, { and2: [0, 1.5], classic: [0, 2.5], four: [0, 1, 2, 3] });
  for (const [kick, at] of Object.entries(UKG_KICKS)) {
    seed(3);
    const k = of(kickSnare({ bars: 1, style: "ukg", kick: kick as keyof typeof UKG_KICKS }), DRUM.kick).map((n) => n.time);
    assert.equal(k.length, at.length, kick);
    k.forEach((t, i) => assert.ok(near(t, at[i]), `${kick}: kick ${i} at ${t}`));
  }
  seed(3);
  const dflt = kickSnare({ bars: 4, style: "ukg" });
  seed(3);
  assert.deepEqual(kickSnare({ bars: 4, style: "ukg", kick: "and2" }), dflt, "and2 is the default, note for note");
});

test("kickSnare: trap snare on 3 of every bar", () => {
  seed(3);
  const sn = of(kickSnare({ bars: 4, style: "trap" }), DRUM.snare).filter((n) => near(n.time % 4, 2));
  assert.equal(sn.length, 4);
});

test("straightHats swings EVERY off-16th (swing runs before humanise)", () => {
  // Before the fix humanise ran first, knocked ~70% of offbeats off the grid, and swing() skipped them.
  seed(11);
  const bars = 4;
  const hats = straightHats({ bars, base: 16, swingAmt: 0.62, openOnAnd: false });
  const shift = (0.62 - 0.5) * 0.5; // 0.06 beats
  const swung = hats.filter((n) => {
    const off = n.time - Math.floor(n.time * 4 + 0.5 - shift * 4) / 4; // distance past the nearest earlier 16th
    return near(((n.time % 0.25) + 0.25) % 0.25, shift, 0.012) && off > 0;
  });
  assert.equal(swung.length, bars * 8, "all 8 off-16ths per bar carry the swing");
});

test("straightHats: open hat on the and of 2 and 4 only when the kit has a separate open hat", () => {
  seed(1);
  assert.equal(of(straightHats({ bars: 2, base: 8 }), DRUM.ohat).length, 4);
  seed(1);
  const pads = { ...DRUM, ohat: DRUM.chat };
  assert.equal(straightHats({ bars: 2, base: 8, pads }).length, 16, "same count, all closed");
});

test("trapHats: one open-hat stab per bar on the and of 4", () => {
  seed(5);
  const o = of(trapHats({ bars: 4 }), DRUM.ohat);
  assert.equal(o.length, 4);
  o.forEach((n, i) => assert.ok(near(n.time, i * 4 + 3.5)));
  seed(5);
  assert.equal(of(trapHats({ bars: 4, openEvery: 0 }), DRUM.ohat).length, 0);
});

test("chords: diatonic voicings from the key", () => {
  seed(2);
  const pad = chords({ bars: 1, key: "F3", progression: [0], voicing: "triad", rhythm: "pad" });
  assert.deepEqual(pad.map((n) => n.pitch).sort((a, b) => a - b), [65, 68, 72], "F minor triad");
  assert.ok(pad.every((n) => near(n.duration, 4)));
  seed(2);
  assert.equal(chords({ bars: 1, key: "F3", progression: [0], voicing: "seventh" }).length, 4);
  seed(2);
  const spread = chords({ bars: 1, key: "F3", progression: [0], voicing: "spread" }).map((n) => n.pitch).sort((a, b) => a - b);
  assert.deepEqual(spread, [53, 65, 72, 75, 80], "root dropped an octave below, third lifted an octave");
  seed(2);
  const maj = chords({ bars: 1, key: "C3", progression: [4], minor: false, voicing: "triad" }).map((n) => n.pitch).sort((a, b) => a - b);
  assert.deepEqual(maj, [67, 71, 74], "V of C major is G-B-D");
  seed(2);
  const half = chords({ bars: 1, key: "F3", progression: [0, 3], voicing: "triad", rhythm: "stab" });
  assert.ok(half.every((n) => n.time < 4 + 0.05 && n.duration <= 2 + 1e-9), "two chords per bar never overrun their half bar");
  seed(2);
  assert.equal(chords({ bars: 1, progression: [0], voicing: "triad", rhythm: "skank" }).length, 12, "4 offbeat 8ths x 3 tones");
});

test("chords: a progression shorter than the bars fills every bar; legacyChords keeps the old silent bars", () => {
  // bug 4: chords() gave each chord bars/len bars but only played the rhythm in its first bar
  const perBar = (ns: Note[], bars: number) => Array.from({ length: bars }, (_, b) => ns.filter((n) => Math.floor((n.time + 0.03) / 4) === b).length);
  for (const rhythm of ["skank", "stab", "pad"] as const) {
    seed(4);
    const fixed = chords({ bars: 8, progression: [0, 0, 3, 4], rhythm });
    assert.ok(!perBar(fixed, 8).includes(0), `${rhythm}: ${perBar(fixed, 8)}`);
    assertValid(fixed, 32, rhythm);
  }
  seed(4);
  assert.deepEqual(perBar(legacyChords({ bars: 8, progression: [0, 0, 3, 4], rhythm: "skank" }), 8), [16, 0, 16, 0, 16, 0, 16, 0]);
  // the default is one chord a bar, so 8 bars play the 4-bar loop twice - the same harmonic rhythm as 4 bars
  seed(4);
  const pad = chords({ bars: 8, progression: [0, 5, 3, 4], voicing: "triad", rhythm: "pad" });
  seed(4);
  const four = chords({ bars: 4, progression: [0, 5, 3, 4], voicing: "triad", rhythm: "pad" });
  assert.deepEqual(pad.slice(0, four.length).map((n) => [n.pitch, Math.round(n.time)]), four.map((n) => [n.pitch, Math.round(n.time)]));
  assert.deepEqual(pad.slice(four.length).map((n) => [n.pitch, Math.round(n.time) - 16]), four.map((n) => [n.pitch, Math.round(n.time)]));
  // chordsPerBar 0.5 holds each chord 2 bars: a pad sustains, a skank repeats its bar
  seed(4);
  const held = chords({ bars: 8, progression: [0, 5, 3, 4], chordsPerBar: 0.5, voicing: "triad", rhythm: "pad" });
  assert.deepEqual([...new Set(held.map((n) => Math.round(n.time)))], [0, 8, 16, 24]);
  assert.ok(held.every((n) => near(n.duration, 8, 0.1)));
  seed(4);
  assert.deepEqual(perBar(chords({ bars: 8, progression: [0, 5, 3, 4], chordsPerBar: 0.5, rhythm: "skank" }), 8), [16, 16, 16, 16, 16, 16, 16, 16]);
  seed(4);
  assert.equal(chords({ bars: 2, progression: [0, 3], chordsPerBar: 2, voicing: "triad", rhythm: "pad" }).length, 12, "chordsPerBar: 2 a bar, cycling");
  for (const opts of [{ bars: 4 }, { bars: 2, progression: [0, 3, 4] }, { bars: 8, progression: [0, 0, 5, 3, 0, 0, 5, 4], rhythm: "stab" as const }, { bars: 1, progression: [0, 3] }]) {
    seed(6);
    const a = chords(opts);
    seed(6);
    assert.deepEqual(a, legacyChords(opts), `unchanged where the progression is at least as long as the bars: ${JSON.stringify(opts)}`);
  }
  seed(7);
  const legacyUkg = LEGACY_STYLES.ukg.keys(8, "F1");
  seed(7);
  assert.deepEqual(legacyUkg, legacyChords({ bars: 8, key: "F3", progression: [0, 0, 3, 4], minor: true, voicing: "seventh", rhythm: "skank" }));
});

test("ostinato repeats the cell and never runs past the end", () => {
  seed(1);
  const o = ostinato({ bars: 1, root: "C3", cell: [0, 3, 7], stepBeats: 1 });
  assert.deepEqual(o.map((n) => n.pitch - 60), [0, 3, 7, 0]);
  assert.ok(o.every((n) => n.time < 4.01));
});

test("hatFill: the fill sits in the last beats and lands on an open hat at the next downbeat", () => {
  seed(9);
  const bars = 2;
  const ns = hatFill({ bars, fillBeats: 1, style: "roll32" });
  const fillStart = bars * 4 - 1;
  const fillHats = ns.filter((n) => n.pitch === DRUM.chat && n.time >= fillStart - 0.01);
  assert.equal(fillHats.length, 8, "a 32nd roll over one beat, the groove's hats in that beat removed");
  const vels = fillHats.map((n) => n.velocity);
  assert.ok(vels[vels.length - 1] > vels[0], "velocity ramps up");
  assert.ok(of(ns, DRUM.ohat).some((n) => near(n.time, bars * 4, 0.005)));
  seed(9);
  assertValid(hatFill({ bars: 2, fillBeats: 0.125, style: "roll32" }), 8.5, "one-note roll (ramp with n=1)");
});

test("fills: no groove hit leaks onto the fill's first beat, whatever the seed", () => {
  // The groove is humanised before the cut, so a hit on the fill's first beat could sit a few ms early
  // and survive a plain time < start check: a doubled hat or a stray clap, depending on the seed.
  for (let s = 1; s <= 40; s++) {
    seed(s);
    const d = drumFill({ bars: 2, fillBeats: 1, style: "snare-buildup" }).filter((n) => n.time >= 6.9);
    assert.ok(d.every((n) => n.pitch === DRUM.snare), `drumFill seed ${s}: ${d.filter((n) => n.pitch !== DRUM.snare).map((n) => n.pitch)}`);
    seed(s);
    const h = hatFill({ bars: 2, fillBeats: 1, style: "roll32" }).filter((n) => n.pitch === DRUM.chat && n.time >= 6.9);
    assert.equal(h.length, 8, `hatFill seed ${s}`);
  }
});

test("drumFill: replaces the whole kit in the fill beats", () => {
  seed(4);
  const ns = drumFill({ bars: 2, fillBeats: 1, style: "snare-buildup" });
  const inFill = ns.filter((n) => n.time >= 7 - 0.01);
  assert.ok(inFill.length >= 8);
  assert.ok(inFill.every((n) => n.pitch === DRUM.snare), "no groove hits under the fill");
  seed(4);
  const cascade = drumFill({ bars: 2, fillBeats: 1, style: "perc-cascade" }).filter((n) => n.time >= 7 - 0.01);
  assert.ok(!cascade.some((n) => n.pitch === DRUM.kick), "ends on toms, not a kick into the next downbeat");
});

test("every style part produces valid notes for its bars", () => {
  for (const [name, st] of Object.entries(STYLES)) {
    assert.ok(st.bpm >= 60 && st.bpm <= 200, name);
    assert.match(st.kit, /\.adg$/, name);
    for (const part of ["drums", "hats"] as const) {
      seed(7);
      assertValid(st[part](4, { ...DRUM }), 16, `${name} ${part}`);
    }
    for (const part of ["bass", "keys", "keysCalm"] as const) {
      seed(7);
      assertValid(st[part](4, "F1"), 16, `${name} ${part}`);
    }
    seed(7);
    const keys = st.keys(4, "F1");
    assert.ok(keys.every((n) => n.pitch >= pitch("F2")), `${name}: keys move the root up to octave 3`);
  }
});

test("bass instrument presets: OP_PULSE is OP_808 with the decay and pitch envelope changed", () => {
  assert.equal(OP_PULSE["Pe On"], 0);
  assert.equal(OP_808["Pe On"], 1);
  assert.deepEqual(Object.keys(OP_PULSE).sort(), Object.keys(OP_808).sort());
});
