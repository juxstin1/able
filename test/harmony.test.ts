import { test } from "node:test";
import assert from "node:assert/strict";
import {
  QUALITIES, chordAt, chordTimeline, diatonicChord, estimateKey, formatChords, hz, keyVerdict, nameChord, noteName,
  parseChord, parseChords, parseKey, parseKeyArg, pcName, progressionChords, scalePcs,
} from "../lib/harmony.js";

const weights = (pcs: number[], w = 1) => {
  const a = new Array(12).fill(0);
  for (const pc of pcs) a[pc] += w;
  return a;
};

test("parseKey: minor, major, dorian and the short forms; garbage throws with the accepted forms", () => {
  assert.deepEqual(parseKey("E minor"), { tonic: 4, mode: "minor", name: "E minor" });
  assert.deepEqual(parseKey("Fm"), { tonic: 5, mode: "minor", name: "F minor" });
  assert.deepEqual(parseKey("F#maj"), { tonic: 6, mode: "major", name: "F# major" });
  assert.deepEqual(parseKey("Bb minor"), { tonic: 10, mode: "minor", name: "Bb minor" });
  assert.deepEqual(parseKey("A"), { tonic: 9, mode: "major", name: "A major" });
  assert.deepEqual(parseKey("e dorian"), { tonic: 4, mode: "dorian", name: "E dorian" });
  assert.equal(parseKey("G mixolydian").mode, "mixolydian");
  assert.equal(parseKey("C# phrygian").tonic, 1);
  for (const bad of ["", "H minor", "E minr", "E minor 2", "minor"]) assert.throws(() => parseKey(bad), /bad key .* use "F minor"/, bad);
});

test("parseKeyArg: the old --root F1 means F minor at octave 1; any key form passes through", () => {
  assert.deepEqual(parseKeyArg("F1"), { key: { tonic: 5, mode: "minor", name: "F minor" }, octave: 1 });
  assert.deepEqual(parseKeyArg("C#2"), { key: { tonic: 1, mode: "minor", name: "C# minor" }, octave: 2 });
  assert.deepEqual(parseKeyArg("A major"), { key: parseKey("A major") });
});

test("scale tones: A major, E minor, D dorian", () => {
  assert.deepEqual(scalePcs(parseKey("A major")), [9, 11, 1, 2, 4, 6, 8], "A B C# D E F# G#");
  assert.deepEqual(scalePcs(parseKey("E minor")), [4, 6, 7, 9, 11, 0, 2]);
  assert.deepEqual(scalePcs(parseKey("D dorian")), [2, 4, 5, 7, 9, 11, 0], "natural B");
  assert.equal(pcName(10, parseKey("F minor")), "Bb", "flat keys spell flats");
  assert.equal(pcName(10, parseKey("E minor")), "A#");
  assert.equal(noteName(40), "E1");
  assert.equal(noteName(28), "E0");
  assert.equal(hz(28), 41.2);
});

test("parseChord / parseChords round-trip every quality, aliases canonicalise, garbage throws", () => {
  for (const [q, ivs] of Object.entries(QUALITIES)) {
    const c = parseChord(`D${q}`, 2);
    assert.equal(c.symbol, `D${q}`);
    assert.equal(c.root, 2);
    assert.equal(c.quality, q);
    assert.deepEqual(c.pcs, [...new Set(ivs.map((i) => (2 + i) % 12))], q);
    assert.equal(formatChords(parseChords(formatChords([c]))), `D${q}:2`, `round trip ${q}`);
  }
  assert.equal(parseChord("Bbmin7").symbol, "Bbm7");
  assert.equal(parseChord("CM7").symbol, "Cmaj7");
  assert.equal(parseChord("Bø").quality, "m7b5");
  const slash = parseChord("C/E");
  assert.deepEqual([slash.symbol, slash.bass, slash.pcs], ["C/E", 4, [0, 4, 7]]);
  assert.deepEqual(parseChord("Am/G").pcs, [9, 0, 4, 7], "a bass outside the chord is appended");
  const p = parseChords("Em9:2, Cmaj9:2 | Am11 Bm7:0.5");
  assert.deepEqual(p.map((c) => [c.symbol, c.bars]), [["Em9", 2], ["Cmaj9", 2], ["Am11", 1], ["Bm7", 0.5]]);
  for (const bad of ["", "H7", "Cfoo", "Em:0", "Em:x", "Em:2:3"]) assert.throws(() => parseChords(bad), /chord|bars/, bad);
});

test("chordAt / chordTimeline: fractional bars, and the progression loops", () => {
  const cs = parseChords("Fm9 Dbmaj9:0.5 Bbm9:0.5 Cm7:2"); // 4 bars = 16 beats
  assert.equal(chordAt(cs, 0).symbol, "Fm9");
  assert.equal(chordAt(cs, 4).symbol, "Dbmaj9");
  assert.equal(chordAt(cs, 6).symbol, "Bbm9");
  assert.equal(chordAt(cs, 8).symbol, "Cm7");
  assert.equal(chordAt(cs, 15.99).symbol, "Cm7");
  assert.equal(chordAt(cs, 16).symbol, "Fm9", "loops");
  assert.equal(chordAt(cs, 22).symbol, "Bbm9");
  const tl = chordTimeline(cs, 32);
  assert.deepEqual(tl.map((s) => [s.chord.symbol, s.start, s.end]).slice(0, 5), [["Fm9", 0, 4], ["Dbmaj9", 4, 6], ["Bbm9", 6, 8], ["Cm7", 8, 16], ["Fm9", 16, 20]]);
  assert.equal(tl[tl.length - 1].end, 32);
});

test("nameChord: each quality from its exact pitch classes with the bass on the root", () => {
  for (const [q, ivs] of Object.entries(QUALITIES)) {
    const n = nameChord(weights(ivs.map((i) => (2 + i) % 12)), 2);
    assert.equal(n.symbol, `D${q === "" ? "" : q}`, q || "(major)");
    assert.equal(n.fit, 1, q);
  }
  // Without a bass, the inversion-ambiguous sets fall back to the commoner reading
  assert.equal(nameChord(weights([9, 0, 4, 7])).symbol, "Am7", "Am7 = C6");
  assert.equal(nameChord(weights([0, 4, 7, 9]), 0).symbol, "C6", "the bass decides");
  assert.equal(nameChord(weights([0, 4, 7]), 4).symbol, "C/E", "a non-root bass is a slash chord");
  assert.deepEqual(nameChord(new Array(12).fill(0)), { symbol: "N.C.", root: -1, quality: "", fit: 0 });
  const noisy = nameChord(weights([4, 7, 11, 2]).map((w, pc) => (pc === 5 ? 0.1 : w * 4)));
  assert.equal(noisy.symbol, "Em7", "a light passing note does not change the reading");
  assert.ok(noisy.fit > 0.9 && noisy.fit < 1);
  assert.throws(() => nameChord([1, 2, 3]), /12 entries/);
});

test("estimateKey: an E minor progression and a G major scale are the relative pair, and keyVerdict says so", () => {
  const w = new Array(12).fill(0);
  for (const c of parseChords("Em9:2 Cmaj9:2 Am11:2 Bm7:2")) {
    for (const pc of c.pcs) w[pc] += c.bars * 4;
    w[c.root] += c.bars * 4; // the bass plays the root
  }
  const top = estimateKey(w);
  assert.equal(top.length, 3);
  assert.deepEqual(new Set(top.slice(0, 2).map((k) => k.key)), new Set(["E minor", "G major"]));
  const v = keyVerdict(top);
  assert.equal(v.confident, false, "same notes: the margin is tiny");
  assert.match(v.ambiguity ?? "", /relatives/);

  const g = estimateKey(weights(scalePcs(parseKey("G major"))));
  assert.deepEqual(g.slice(0, 2).map((k) => k.key), ["G major", "E minor"]);
  assert.match(keyVerdict(g).ambiguity ?? "", /G major and E minor are relatives/);

  // a tonic that is actually stressed decides it
  const em = weights([4, 7, 11], 8);
  for (const pc of [9, 0, 4, 11, 2, 6]) em[pc] += 3;
  const t = estimateKey(em);
  assert.equal(t[0].key, "E minor");
  assert.equal(keyVerdict(t).confident, true);
  assert.match(estimateKey(weights([5, 8, 0], 8))[0].key, /^(F minor|Ab major)$/, "flat keys spell flats");
});

test("diatonicChord / progressionChords follow the key's mode", () => {
  const em = parseKey("E minor");
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((d) => diatonicChord(em, d, 3).symbol), ["Em", "F#dim", "G", "Am", "Bm", "C", "D"]);
  assert.deepEqual([0, 3, 4, 5].map((d) => diatonicChord(em, d, 4).symbol), ["Em7", "Am7", "Bm7", "Cmaj7"]);
  assert.equal(diatonicChord(em, 0, 5).symbol, "Em9");
  assert.equal(diatonicChord(em, 4, 5).symbol, "Bm7", "the b9 over the v is dropped, not spelled");
  const a = parseKey("A major");
  assert.deepEqual([0, 1, 3, 4].map((d) => diatonicChord(a, d, 5).symbol), ["Amaj9", "Bm9", "Dmaj9", "E9"]);
  assert.equal(diatonicChord(parseKey("C major"), 6, 4).symbol, "Bm7b5");
  assert.equal(diatonicChord(parseKey("D dorian"), 3, 4).symbol, "G7", "dorian IV is dominant");
  assert.equal(diatonicChord(em, -1, 3).symbol, "D", "negative degrees wrap");
  assert.equal(formatChords(progressionChords(em, [0, 0, 3, 4], { size: 5 })), "Em9:2 Am9:1 Bm7:1", "repeats merge");
  assert.equal(formatChords(progressionChords(parseKey("F minor"), [0, 5, 3, 4], { chordsPerBar: 2 })), "Fm7:0.5 Dbmaj7:0.5 Bbm7:0.5 Cm7:0.5");
});
