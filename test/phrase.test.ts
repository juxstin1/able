// The spec-03 offline checks (docs/specs/03-phrase-writing.md, "Offline checks"): seeds 1-10, 8 bars,
// quantised to 16ths. Every check runs twice - once through checkPart's report, and the ones that matter
// most again straight from the notes here, so a bug in checkPart cannot pass its own generator. The hook is
// held to the melody bank (learn/melodies) instead of spec 03's fixed numbers, and the bank side is
// measured here from the yaml too, not taken from the envelope the writer uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DRUM, rand, seed, type Note } from "../lib/midi.js";
import { bassline } from "../lib/patterns.js";
import { PLAN_TEMPLATES, checkPart, hookEnvelope, phraseStyle, plan, planFrom, writePart, type Part, type WriteOpts } from "../lib/phrase.js";
import { STYLE_GENRES, loadMelodies, melodyStats, type MelChord, type Melody } from "../lib/melodies.js";
import { LEGACY_STYLES, STYLES } from "../lib/styles.js";
import { chordAt, parseChords, parseKey, scalePcs } from "../lib/harmony.js";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const EM = { key: "E minor", chords: "Em9:2 Cmaj9:2 Am11:2 Bm7:2" };
const AMAJ = { key: "A major", chords: "Amaj9:2 F#m9:2 Dmaj9:2 E9:2" };
const FM = { key: "F minor", chords: "Fm9 Dbmaj9:0.5 Bbm9:0.5 Cm7:2" };
const q16 = (t: number) => Math.round(t * 4);
const quantised = (ns: Note[]) => JSON.stringify(ns.map((n) => [n.pitch, q16(n.time), Math.max(1, Math.round(n.duration * 4))]));
const barOf = (n: Note) => Math.floor((n.time + 0.03) / 4);
const write = (style: string, part: Part, s: number, o: Partial<WriteOpts> = {}) => writePart(style, part, { bars: 8, seed: s, ...o });

type Case = [style: string, part: Part, opts: Partial<WriteOpts>, required: string[]];
const FORM = ["form: bars 1 and 5 share the motif", "form: bar 4 differs from bar 1", "form: bar 8 differs from bar 4", "form: distinct bars in 8"];
const DRUMS = [...FORM, "drums: kick and snare unswung", "drums: bar 4 within 3 hits of bar 1", "drums: fill/gap in the last 1-2 beats"];
const HATS = [...FORM, "drums: bar 4 within 3 hits of bar 1", "drums: fill/gap in the last 1-2 beats"];
const BASS = [...FORM, "bass: distinct bar rhythms", "bass: pitch classes per 2-bar cell", "bass: first onset of each bar is the chord root", "bass: lowest note", "bass: velocity range"];
const KEYS = [...FORM, "keys: every bar has an onset", "keys: movement per voice", "keys: top voice below the hook register"];
// the bank checks; a hocket's entry and density are the bass's call, so only overlap checks the entry
const HOCKET = [...FORM, "hook: pitch repeat ratio", "hook: pitch classes", "hook: span (semitones)", "hook: onsets on 8ths", "hook: onsets per bar", "hook: held notes are chord tones", "hook: chord-tone share of held notes", "hook: last-bar landing is a chord tone", "hook: hocket shares no onset"];
const HOOK = [...HOCKET.filter((x) => !x.startsWith("hook: hocket")), "hook: entry beat"];
const CASES: Case[] = [
  ["ukg", "drums", {}, DRUMS],
  ["ukg", "drums", { kick: "classic" }, DRUMS],
  ["ukg", "drums", { kick: "four" }, DRUMS],
  ["ukg", "hats", {}, HATS],
  ["ukg", "bass", EM, [...BASS, "bass: onsets on kicks (pocket)"]],
  ["ukg", "bass", { key: "F1" }, [...BASS, "bass: onsets on kicks (pocket)"]],
  ["ukg", "bass", { ...EM, mode: "rolling" }, BASS],
  ["ukg", "bass", { ...EM, mode: "held" }, BASS],
  ["ukg", "bass", AMAJ, [...BASS, "bass: onsets on kicks (pocket)"]],
  ["ukg", "keys", EM, KEYS],
  ["ukg", "keys", { key: "A major" }, KEYS],
  ["ukg", "keysCalm", EM, KEYS],
  ["ukg", "hook", EM, HOOK],
  ["ukg", "hook", { ...EM, interplay: "hocket" }, HOCKET],
  ["ukg", "hook", AMAJ, HOOK],
  ["house", "drums", {}, DRUMS],
  ["house", "hats", {}, HATS],
  ["house", "bass", { key: "F1" }, BASS],
  ["house", "keys", { key: "F1" }, KEYS],
  ["house", "keysCalm", { key: "D dorian" }, KEYS],
  ["house", "hook", { ...FM, interplay: "hocket" }, HOCKET],
];

test("determinism: same seed, same notes - and the engine never touches lib/midi.ts's global RNG", () => {
  for (const [style, part, o] of CASES)
    for (const s of SEEDS) assert.deepEqual(write(style, part, s, o).notes, write(style, part, s, o).notes, `${style} ${part} seed ${s}`);
  seed(5);
  const expected = [rand(), rand()];
  seed(5);
  for (const [style, part, o] of CASES) write(style, part, 3, o);
  assert.deepEqual([rand(), rand()], expected, "writePart for ukg/house consumed the global RNG");
});

test("seed variety: >= 6/10 distinct (quantised to 16ths) for ukg drums, bass and hook, and every other part", () => {
  for (const [style, part, o] of CASES) {
    const distinct = new Set(SEEDS.map((s) => quantised(write(style, part, s, o).notes))).size;
    assert.ok(distinct >= 6, `${style} ${part} ${JSON.stringify(o)}: ${distinct}/10 distinct`);
  }
});

test("every report check passes, seeds 1-10, and none of the spec's checks is missing", () => {
  for (const [style, part, o, required] of CASES)
    for (const s of SEEDS) {
      const r = write(style, part, s, o).report;
      const what = `${style} ${part} ${JSON.stringify(o)} seed ${s}`;
      for (const name of required) assert.ok(r.checks.some((c) => c.name.startsWith(name)), `${what}: no "${name}" check`);
      const bad = r.checks.filter((c) => !c.pass).map((c) => `${c.name} = ${c.value} (want ${c.want})`);
      assert.deepEqual(bad, [], what);
      assert.equal(r.pass, true, what);
    }
});

test("drums, from the notes: kick/snare/clap on the 16th grid, fills only in the last 2 beats, bar 4 close to bar 1", () => {
  for (const style of ["ukg", "house"])
    for (const s of SEEDS) {
      const d = write(style, "drums", s);
      const skel = d.notes.filter((n) => ([DRUM.kick, DRUM.snare, DRUM.clap] as number[]).includes(n.pitch) && !(barOf(n) === 7 && n.time - 28 >= 2 - 0.03));
      for (const n of skel) assert.ok(Math.abs(n.time * 4 - Math.round(n.time * 4)) < 1e-9, `${style} seed ${s}: ${n.pitch} swung to ${n.time}`);
      const bar = (b: number) => d.notes.filter((n) => barOf(n) === b).map((n) => `${n.pitch}@${q16(n.time) - b * 16}`).sort();
      const firstHalf = (b: number) => bar(b).filter((x) => Number(x.split("@")[1]) < 8);
      assert.deepEqual(firstHalf(7), firstHalf(0), `${style} seed ${s}: bar 8 changes something before beat 3`);
      assert.notDeepEqual(bar(7), bar(0), `${style} seed ${s}: bar 8 has no fill or gap`);
      const diff = Math.max(bar(3).filter((x) => !bar(0).includes(x)).length, bar(0).filter((x) => !bar(3).includes(x)).length);
      assert.ok(diff >= 1 && diff <= 3, `${style} seed ${s}: bar 4 differs from bar 1 by ${diff}`);
      assert.deepEqual(bar(4), bar(0), `${style} seed ${s}: bar 5 restates bar 1`);
    }
});

test("bass, from the notes: root first in every bar, 25-50% on the drums' kicks in pocket, >= E0, velocity range >= 20", () => {
  const cs = parseChords(EM.chords);
  for (const s of SEEDS) {
    const b = write("ukg", "bass", s, EM).notes;
    for (let bar = 0; bar < 8; bar++) {
      const first = b.filter((n) => barOf(n) === bar).sort((x, y) => x.time - y.time)[0];
      assert.equal(first.pitch % 12, chordAt(cs, bar * 4).root, `seed ${s} bar ${bar + 1}`);
    }
    const kicks = new Set(write("ukg", "drums", s).notes.filter((n) => n.pitch === DRUM.kick).map((n) => q16(n.time)));
    const share = b.filter((n) => kicks.has(q16(n.time))).length / b.length;
    assert.ok(share >= 0.25 && share <= 0.5, `seed ${s}: ${share} of the bass on kicks`);
    assert.ok(Math.min(...b.map((n) => n.pitch)) >= 28, `seed ${s}: below E0`);
    const v = b.map((n) => n.velocity);
    assert.ok(Math.max(...v) - Math.min(...v) >= 20, `seed ${s}: velocity range`);
  }
  assert.equal(write("ukg", "bass", 1, { key: "F1" }).notes[0].pitch, 41, "--root F1: the first note is F1 itself");
});

test("hook, from the notes: mostly 8ths, and in hocket never an onset the bass plays", () => {
  for (const [o, style] of [[{ ...EM, interplay: "hocket" as const }, "ukg"], [{ ...FM, interplay: "hocket" as const }, "house"]] as const)
    for (const s of SEEDS) {
      const h = write(style, "hook", s, o).notes;
      const bass = new Set(write(style, "bass", s, o).notes.map((n) => q16(n.time)));
      assert.deepEqual(h.filter((n) => bass.has(q16(n.time))), [], `${style} seed ${s}: shared onsets`);
      assert.ok(h.filter((n) => q16(n.time) % 2 === 0).length / h.length >= 0.75, `${style} seed ${s}: off the 8ths`);
    }
});

// The bank's hooks for a style (its genre tags when >= 8 match, else every hook), measured with the bank's
// own melodyStats; and a generated hook measured the same way, built here from the notes.
const quart = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => {
    const pos = (s.length - 1) * q;
    const [lo, hi] = [Math.floor(pos), Math.ceil(pos)];
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
  };
  return { q1: at(0.25), median: at(0.5), q3: at(0.75) };
};
function bankHooks(style: string): Melody[] {
  const hooks = loadMelodies().filter((m) => m.role === "hook");
  const genre = hooks.filter((m) => m.genre.some((g) => STYLE_GENRES[style].includes(g)));
  return genre.length >= 8 ? genre : hooks;
}
function measure(notes: Note[], key: string, chords: string) {
  const tonic = parseKey(key).tonic;
  const cs = parseChords(chords);
  const mel: MelChord[] = Array.from({ length: 32 }, (_, b) => {
    const c = chordAt(cs, b);
    return { root_st: (((c.root - tonic) % 12) + 12) % 12, quality: c.quality, start: b, len: 1 };
  });
  return melodyStats({ role: "hook", bars: 8, chords: mel, notes: notes.map((n) => ({ st: n.pitch - 60 - tonic, start: q16(n.time) / 4, len: n.duration })) } as unknown as Melody);
}

test("hook vs the bank: over seeds 1-20 the medians sit inside the bank's q1-q3", () => {
  const STATS = ["span", "pitchClasses", "repeatRatio", "on8", "chordToneRatio"] as const;
  for (const [style, o] of [["ukg", EM], ["ukg", AMAJ], ["house", { ...FM, interplay: "hocket" as const }]] as const) {
    const bank = bankHooks(style).map(melodyStats);
    assert.ok(bank.length >= 8, `${style}: ${bank.length} bank hooks`);
    const ours = Array.from({ length: 20 }, (_, i) => measure(write(style, "hook", i + 1, o).notes, o.key, o.chords));
    for (const k of STATS) {
      const b = quart(bank.map((m) => m[k]).filter((x): x is number => x !== null));
      const g = quart(ours.map((m) => m[k]).filter((x): x is number => x !== null)).median;
      assert.ok(g >= b.q1 - 1e-9 && g <= b.q3 + 1e-9, `${style} ${o.chords} ${k}: median ${g}, bank q1-q3 ${b.q1}-${b.q3}`);
    }
  }
});

test("a damaged melody bank uses fixed hook bounds and explains why", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "able-melody-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "bad.yaml"), "notes: [");
  const env = hookEnvelope("ukg", dir);
  assert.equal(env.source, "spec-03");
  assert.equal(env.n, 0);
  assert.match(env.filter, /bank does not load/);
});

test("hook without the bank: spec 03's fixed numbers, checks and all", () => {
  const env = hookEnvelope("ukg", path.join(os.tmpdir(), "able-no-melodies-here"));
  assert.equal(env.source, "spec-03");
  for (const s of SEEDS) {
    const r = write("ukg", "hook", s, { ...EM, hookEnvelope: env });
    assert.ok(r.report.checks.some((c) => c.name === "hook: never on the downbeat"), `seed ${s}: the spec-03 checks`);
    assert.deepEqual(r.report.checks.filter((c) => !c.pass).map((c) => c.name), [], `seed ${s}`);
    assert.ok(!r.notes.some((n) => q16(n.time) % 16 === 0), `seed ${s}: on a downbeat`);
  }
});

for (const style of ["trap", "boombap"]) {
  test(style + " pocket bass aligns 25–50% of attacks with the generated kicks", () => {
    for (const s of SEEDS) {
      const drums = write(style, "drums", s);
      const hats = write(style, "hats", s);
      assert.equal(drums.report.engine, "legacy");
      assert.ok(hats.notes.length > 0);
      assert.ok(hats.notes.every((n) => n.pitch !== DRUM.kick));
      const kicks = new Set(drums.notes.filter((n) => n.pitch === DRUM.kick).map((n) => q16(n.time)));
      const bass = write(style, "bass", s, { key: "E minor", mode: "pocket" }).notes;
      const share = bass.filter((n) => kicks.has(q16(n.time))).length / bass.length;
      assert.ok(share >= 0.25 && share <= 0.5, "seed " + s + " share " + share);
      assert.equal(new Set(bass.map((n) => q16(n.time))).size, bass.length, "no doubled attack");
      assert.ok(bass.every((n) => n.duration > 0 && n.time >= 0 && n.time < 32));
    }
  });
}

test("keys, from the notes: every bar has an onset, in every style (the chords() silent-bar bug)", () => {
  for (const style of ["ukg", "house", "trap", "boombap"])
    for (const part of ["keys", "keysCalm"] as const)
      for (const s of SEEDS.slice(0, 3)) {
        const ns = write(style, part, s, { key: "F1" }).notes;
        for (let bar = 0; bar < 8; bar++) assert.ok(ns.some((n) => barOf(n) === bar), `${style} ${part} seed ${s}: bar ${bar + 1} silent`);
      }
});

test("checkPart catches what it is there for: the legacy silent bars, a monotone bass, a hook on the bass", () => {
  seed(7);
  const legacy = checkPart("keys", LEGACY_STYLES.ukg.keys(8, "F1"), { bars: 8 });
  assert.equal(legacy.pass, false);
  assert.match(String(legacy.checks.find((c) => c.name === "keys: every bar has an onset")?.value), /silent bars 2,4,6,8/);
  const pulse = checkPart("bass", bassline({ bars: 8, root: "F1", style: "pulse" }), { bars: 8 });
  const failed = pulse.checks.filter((c) => !c.pass).map((c) => c.name);
  for (const name of ["form: bar 4 differs from bar 1", "form: distinct bars in 8", "bass: distinct bar rhythms", "bass: pitch classes per 2-bar cell"])
    assert.ok(failed.includes(name), `the old house pulse should fail "${name}": failed ${failed.join("; ")}`);
  const bass = write("ukg", "bass", 1, EM).notes;
  const onBass = bass.map((n) => ({ ...n, pitch: n.pitch + 36 }));
  const hook = checkPart("hook", onBass, { bars: 8, bassNotes: bass, interplay: "hocket", chords: parseChords(EM.chords) });
  assert.equal(hook.checks.find((c) => c.name.startsWith("hook: hocket"))?.pass, false);
  assert.ok(!checkPart("bass", bass, { bars: 8 }).checks.some((c) => c.name.startsWith("bass: onsets on kicks")), "no kicks in ctx: the check is left out, not passed");
});

test("errors: tonal parts need a key, the hook needs chords, bad style/part/bars", () => {
  for (const part of ["bass", "keys", "keysCalm", "hook"] as const) assert.throws(() => write("ukg", part, 1), /needs a key/, part);
  assert.throws(() => write("ukg", "hook", 1, { key: "E minor" }), /hook needs chords/);
  assert.throws(() => write("dubstep", "drums", 1), /unknown style "dubstep"/);
  assert.throws(() => write("ukg", "vocals" as Part, 1), /part must be one of/);
  assert.throws(() => writePart("ukg", "drums", { bars: 0, seed: 1 }), /bars must be/);
  assert.throws(() => write("ukg", "bass", 1, { key: "H minor" }), /bad key/);
  assert.throws(() => write("ukg", "hook", 1, { key: "E minor", chords: "Exyz" }), /bad chord/);
  assert.equal(write("ukg", "drums", 1).harmony, "none");
  assert.equal(write("ukg", "drums", 1).key, null);
});

test("plans: bars 1 and 5 est, bar 4 turn/ans, the last bar end; 4 and 16 bars; calm sections", () => {
  const plans = new Set<string>();
  for (let s = 1; s <= 40; s++) {
    const p = plan(s);
    plans.add(p.join(" "));
    assert.deepEqual(plan(s), p);
    assert.equal(p.length, 8);
    assert.deepEqual([p[0], p[4], p[7]], ["est", "est", "end"], p.join(" "));
    assert.ok(p[3] === "turn" || p[3] === "ans", p.join(" "));
    const four = plan(s, 4);
    assert.equal(four.length, 4);
    assert.deepEqual([four[0], four[3]], ["est", "end"]);
    assert.ok(four[2] === "turn" || four[2] === "ans");
    const sixteen = plan(s, 16);
    assert.deepEqual([sixteen[7], sixteen[8], sixteen[15]], ["end", "est", "end"]);
  }
  assert.ok(plans.size >= 3, `only ${plans.size} plan shapes across 40 seeds`);
  assert.deepEqual(planFrom(PLAN_TEMPLATES[0], 8), ["est", "rep", "est", "turn", "est", "rep", "ans", "end"], "the spec's example");
  assert.deepEqual(planFrom(PLAN_TEMPLATES[0], 4), ["est", "rep", "turn", "end"]);
  assert.deepEqual(planFrom(PLAN_TEMPLATES[0], 1), ["est"]);
  assert.deepEqual(planFrom(PLAN_TEMPLATES[2], 8, "breakdown"), ["est", "rep", "est", "ans", "est", "rep", "est", "end"], "calm: only bar 4 varies");
  assert.deepEqual(write("ukg", "drums", 1, { plan: ["est", "rep", "turn", "end"], bars: 4 }).plan, ["est", "rep", "turn", "end"]);
  for (const part of ["drums", "bass", "keys"] as const)
    assert.deepEqual(write("ukg", part, 4, part === "drums" ? {} : EM).plan, plan(4), `${part} reads the shared plan`);
});

test("sections: a build ends on a drum fill, a breakdown on a gap", () => {
  for (const s of SEEDS.slice(0, 4)) {
    assert.match(write("ukg", "drums", s, { section: "build" }).report.design?.end ?? "", /^drumFill /);
    assert.match(write("ukg", "drums", s, { section: "breakdown" }).report.design?.end ?? "", /^gap /);
  }
});

test("ukg kick option: and2 (default, the kept loops), classic (1 + 3-and) and four on the floor", () => {
  const kicksIn = (k: Partial<WriteOpts>, bar: number, s: number) =>
    write("ukg", "drums", s, k).notes.filter((n) => n.pitch === DRUM.kick && barOf(n) === bar).map((n) => n.time - bar * 4);
  for (const s of SEEDS.slice(0, 4))
    for (const bar of [0, 2, 4]) {
      assert.deepEqual(kicksIn({}, bar, s), [0, 1.5]);
      assert.deepEqual(kicksIn({ kick: "and2" }, bar, s), [0, 1.5]);
      assert.deepEqual(kicksIn({ kick: "classic" }, bar, s), [0, 2.5]);
      assert.deepEqual(kicksIn({ kick: "four" }, bar, s), [0, 1, 2, 3]);
    }
});

test("keys follow the key's mode: A major stays in A major; assumed chords come from the mode", () => {
  const A = scalePcs(parseKey("A major"));
  for (const s of SEEDS) {
    for (const part of ["keys", "keysCalm", "hook"] as const) {
      const off = write("ukg", part, s, AMAJ).notes.filter((n) => !A.includes(n.pitch % 12));
      assert.deepEqual(off, [], `${part} seed ${s}`);
    }
    // the bass's only outside notes are chromatic approaches: short, off the beat, a semitone from the next note
    const b = write("ukg", "bass", s, AMAJ).notes;
    b.forEach((n, i) => {
      if (A.includes(n.pitch % 12)) return;
      const next = b[i + 1] ?? b[0];
      assert.ok(n.duration <= 0.25 + 1e-9 && q16(n.time) % 4 !== 0 && Math.abs(((next.pitch - n.pitch) % 12 + 12) % 12 - 6) === 5, `bass seed ${s}: ${n.pitch}@${n.time}`);
    });
  }
  const assumed = write("ukg", "keys", 1, { key: "A major" });
  assert.deepEqual([assumed.harmony, assumed.chords, assumed.key], ["assumed", "Amaj9:2 Dmaj9:1 E9:1", "A major"]);
  assert.equal(write("ukg", "keys", 1, { key: "D dorian" }).chords, "Dm9:2 G9:1 Am9:1");
  assert.equal(write("ukg", "keys", 1, { key: "F1" }).chords, "Fm9:2 Bbm9:1 Cm7:1", "--root F1 = F minor");
  assert.equal(write("ukg", "keys", 1, EM).harmony, "given");
});

test("STYLES: ukg/house run the phrase engine through the old call shapes, varied by the global seed()", () => {
  for (const name of ["ukg", "house"]) {
    const st = STYLES[name];
    for (const [part, arg] of [["drums", { ...DRUM }], ["hats", { ...DRUM }], ["bass", "F1"], ["keys", "F1"], ["keysCalm", "F1"]] as const) {
      const call = (s: number) => {
        seed(s);
        return (st[part] as (bars: number, a: unknown) => Note[])(8, arg);
      };
      assert.deepEqual(call(3), call(3), `${name} ${part}: same seed()`);
      assert.notDeepEqual(call(3), call(4), `${name} ${part}: loop.ts --seed changes it`);
    }
    seed(1);
    const kit = st.drums(4, { ...DRUM, kick: 48 });
    assert.ok(kit.some((n) => n.pitch === 48) && !kit.some((n) => n.pitch === DRUM.kick), `${name}: drums use the pads they are given`);
  }
  seed(2);
  const viaAdapter = phraseStyle("ukg").bass(8, "F1");
  seed(2);
  const s = Math.floor(rand() * 2147483647);
  assert.deepEqual(viaAdapter, writePart("ukg", "bass", { bars: 8, seed: s, key: "F1", plan: [...PLAN_TEMPLATES[0]] }).notes, "the adapter is writePart with a derived seed");
});

test("LEGACY_STYLES reproduce the old output exactly; trap/boombap STYLES keep their generators but lose the silent bars", () => {
  const perBar = (ns: Note[]) => Array.from({ length: 8 }, (_, b) => ns.filter((n) => barOf(n) === b).length);
  seed(7);
  assert.deepEqual(perBar(LEGACY_STYLES.ukg.keys(8, "F1")), [16, 0, 16, 0, 16, 0, 16, 0], "the old bug, kept for old records");
  seed(7);
  assert.deepEqual(perBar(LEGACY_STYLES.trap.keys(8, "F1")), [4, 0, 4, 0, 4, 0, 4, 0]);
  seed(7);
  assert.deepEqual(perBar(STYLES.trap.keys(8, "F1")), [4, 4, 4, 4, 4, 4, 4, 4], "fixed");
  seed(7);
  assert.ok(!perBar(STYLES.boombap.keys(8, "F1")).includes(0), "fixed");
  assert.deepEqual(LEGACY_STYLES.ukg.bass(4, "F1"), bassline({ bars: 4, root: "F1", style: "fullclip" }));
  assert.deepEqual(LEGACY_STYLES.house.bass(4, "G1"), bassline({ bars: 4, root: "G1", style: "pulse" }));
  for (const name of ["trap", "boombap"])
    for (const part of ["drums", "hats"] as const) {
      seed(9);
      const a = STYLES[name][part](4, { ...DRUM });
      seed(9);
      assert.deepEqual(a, LEGACY_STYLES[name][part](4, { ...DRUM }), `${name} ${part} unchanged`);
    }
  for (const name of Object.keys(STYLES)) {
    const { drums: _d, hats: _h, bass: _b, keys: _k, keysCalm: _c, ...rest } = STYLES[name];
    const { drums: _d2, hats: _h2, bass: _b2, keys: _k2, keysCalm: _c2, drumsDesc: _x, bassDesc: _y, keysDesc: _z, ...old } = LEGACY_STYLES[name];
    const { drumsDesc: _x2, bassDesc: _y2, keysDesc: _z2, ...now } = rest;
    assert.deepEqual(now, old, `${name}: bpm, kit, prefix, instrument and device unchanged`);
  }
});
