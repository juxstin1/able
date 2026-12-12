// The melody bank (docs/specs/08): the loader's validation, the stats, likeShape and its 40% rule, and
// the CLI end to end (melodies, gen --like, audition --vary like) against fake Live. Everything runs on
// the made-up fixtures in test/fixtures/melodies, never on learn/melodies: the pure half reads them with
// loadMelodies(dir), the CLI half runs in a sandbox whose learn/melodies is a copy of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { makeSandbox, REPO } from "./helpers/sandbox.js";
import { FakeLive, FakeTrack, FakeClip, FakeDevice, FakeParam, type FakeNote } from "./helpers/fake-live.js";
import {
  aggregate, closestReferences, filterMelodies, intervalDifference, likeShape, loadMelodies, melodyStats, type Melody,
} from "../lib/melodies.js";
import { chordAt, parseChords } from "../lib/harmony.js";

const FIX = path.join(REPO, "test", "fixtures", "melodies");
const bank = loadMelodies(FIX);
const byId = (id: string) => bank.find((m) => m.id === id)!;
const A = "fixture-a-ukg-chorus-hook";
const B = "fixture-b-house-drop-hook";
const C = "fixture-c-garage-verse-vocal";
const D = "fixture-d-house-loop-bass";
const E = "fixture-e-speed-garage-drop-lead";
const F = "fixture-f-house-chorus-chords";
const EM = { key: "E minor", chords: "Em9:2 Cmaj9:2 Am11:2 Bm7:2" };
const LINES = bank.filter((m) => m.role !== "chords");
const pitches = (ns: { pitch: number }[]) => ns.map((n) => n.pitch);
/** The reference's line repeated to `bars`, as likeShape lays its rhythm: [{start, st, len}]. */
const tiled = (m: Melody, bars: number) =>
  Array.from({ length: Math.ceil(bars / m.bars) }, (_, k) => m.notes.map((n) => ({ ...n, start: k * m.bars * 4 + n.start }))).flat().filter((n) => n.start < bars * 4);

const sb = makeSandbox();
test.after(() => sb.cleanup());

// ---- loader

test("loader: the fixtures load sorted by id, every field typed, all marked as fixtures; a missing folder is an empty bank", () => {
  assert.deepEqual(bank.map((m) => m.id), [A, B, C, D, E, F]);
  for (const m of bank) assert.equal(m.remarks, "test fixture, not a real song", m.id);
  const a = byId(A);
  assert.deepEqual(
    [a.artist, a.title, a.section, a.role, a.genre, a.key, a.bpm, a.bars, a.source.kind, a.source.retrieved, a.confidence, a.notes.length, a.chords?.length],
    ["Fixture Artist A", "Not A Real Song", "chorus", "hook", ["uk-garage"], "F minor", 134, 2, "ear", "2026-12-12", "ear", 10, 2],
  );
  assert.deepEqual(a.notes[4], { st: 8, start: 2.5, len: 1 });
  assert.equal(byId(E).chords, undefined, "chords are optional");
  assert.equal(byId(E).source.url, undefined, "an ear source needs no url");
  assert.equal(byId(B).source.revision, "r1");
  assert.deepEqual(loadMelodies(path.join(FIX, "no-such-folder")), []);
});

test("loader: a bad key, a missing field, st out of range (and every other field) throw naming the file and the field", () => {
  const good = YAML.parse(fs.readFileSync(path.join(FIX, `${A}.yaml`), "utf8"));
  const cases: [string, (m: any) => void, RegExp][] = [
    ["bad key", (m) => (m.key = "H minor"), /: key is not a key: bad key "H minor"/],
    ["missing artist", (m) => delete m.artist, /: artist is missing/],
    ["missing notes", (m) => delete m.notes, /: notes is missing/],
    ["missing source", (m) => delete m.source, /: source is missing/],
    ["empty notes", (m) => (m.notes = []), /: notes must be a non-empty list/],
    ["st out of range", (m) => (m.notes[3].st = 61), /: notes\[3\]\.st must be a whole number in -36\.\.36, got 61/],
    ["st below range", (m) => (m.notes[0].st = -40), /: notes\[0\]\.st must be a whole number in -36\.\.36, got -40/],
    ["st not whole", (m) => (m.notes[0].st = 7.5), /: notes\[0\]\.st must be a whole number/],
    ["start past the excerpt", (m) => (m.notes[9].start = 8), /: notes\[9\]\.start must be a number in 0\.\./],
    ["zero length", (m) => (m.notes[2].len = 0), /: notes\[2\]\.len must be a number/],
    ["unknown note field", (m) => (m.notes[0].vel = 100), /: notes\[0\]: unknown field "vel"/],
    ["role", (m) => (m.role = "solo"), /: role must be one of hook \| bass \| chords \| vocal \| lead, got "solo"/],
    ["section", (m) => (m.section = "middle-8"), /: section must be one of intro/],
    ["genre", (m) => (m.genre = "uk-garage"), /: genre must be a list/],
    ["bpm", (m) => (m.bpm = 1340), /: bpm must be a number in 40\.\.300, got 1340/],
    ["bars", (m) => (m.bars = 2.5), /: bars must be a whole number/],
    ["source kind", (m) => (m.source.kind = "spotify"), /: source\.kind must be one of hooktheory \| midi \| piano-roll \| ear/],
    ["url for a hooktheory source", (m) => ((m.source.kind = "hooktheory"), delete m.source.url), /: source\.url must be a non-empty string/],
    ["retrieved", (m) => (m.source.retrieved = "last week"), /: source\.retrieved must be a date YYYY-MM-DD/],
    ["sha256", (m) => (m.source.sha256 = "abc"), /: source\.sha256 must be 64 hex characters/],
    ["confidence", (m) => (m.confidence = "high"), /: confidence must be one of community-transcription/],
    ["chord quality", (m) => (m.chords[1].quality = "maj13#"), /: chords\[1\]\.quality "maj13#" is not a chord quality/],
    ["chord root", (m) => (m.chords[0].root_st = 30), /: chords\[0\]\.root_st must be a whole number in -24\.\.24/],
    ["id vs file name", (m) => (m.id = "fixture-a-other"), /: id "fixture-a-other" must equal the file name without \.yaml \("fixture-a-ukg-chorus-hook"\)/],
    ["id shape", (m) => (m.id = "Fixture_A"), /: id must be lowercase words joined by dashes/],
    ["unknown field", (m) => (m.tags = ["x"]), /: unknown field "tags"/],
  ];
  cases.forEach(([what, mutate, want], i) => {
    const m = structuredClone(good);
    mutate(m);
    const dir = path.dirname(sb.write(`bad/${i}/${A}.yaml`, YAML.stringify(m)));
    assert.throws(() => loadMelodies(dir), (e: Error) => e.message.includes(`${A}.yaml: `) && want.test(e.message), what);
  });
  // one bad file among good ones fails the whole bank, by name - never a silently shorter list
  for (const f of fs.readdirSync(FIX)) sb.write(`bad/mixed/${f}`, fs.readFileSync(path.join(FIX, f), "utf8"));
  sb.write("bad/mixed/fixture-z-broken.yaml", "id: fixture-z-broken\nnotes: [unclosed\n");
  assert.throws(() => loadMelodies(sb.p("bad", "mixed")), /fixture-z-broken\.yaml: not valid YAML/);
});

// ---- stats

test("stats: fixture A checked by hand; 16ths, a 2-bar cell, no chords and a chords part read as they should", () => {
  // notes 7 7 7 10 8 | 7 7 7 5 3 over Fm7 | Dbmaj7: intervals 0 0 +3 -2 -1 0 0 -2 -2 -> 4 repeats of 9;
  // onsets repeat bar to bar; long notes (>= 0.5): 7 7 10 [8] | 7 7 [5] 3 -> 6 of 8 on chord tones
  assert.deepEqual(melodyStats(byId(A)), {
    notes: 10, pitchClasses: 5, repeatRatio: 0.444, span: 7, on8: 1, entry: 0.5, contour: "==Udd==dd", cellBars: 1, chordToneRatio: 0.75, onsetsPerBar: 5,
  });
  const c = melodyStats(byId(C)); // 8 of 11 onsets on 8ths; bar 2's onsets are not bar 1's
  assert.deepEqual([c.on8, c.entry, c.cellBars, c.contour], [0.727, 0.75, 2, "=uuddD=Udd"]);
  assert.equal(melodyStats(byId(E)).chordToneRatio, null, "no chords, no ratio");
  const f = melodyStats(byId(F)); // a chords part: pitch classes of every note, the contour of its top voice
  assert.deepEqual([f.pitchClasses, f.contour, f.onsetsPerBar], [6, "=d", 1.5]);
  assert.equal(melodyStats(byId(D)).span, 21);
});

test("aggregate: median and IQR per stat, filtered by role, genre and artist", () => {
  const two = (span: number, artist: string, i: number): Melody => ({
    ...byId(A), id: `syn-${i}`, artist, chords: undefined,
    notes: [{ st: 0, start: 0.5, len: 0.5 }, { st: span, start: 1, len: 0.5 }],
  });
  const syn = [two(2, "Fred again..", 1), two(4, "Fred again..", 2), two(6, "Someone Else", 3), two(8, "Fred again..", 4)];
  const all = aggregate(syn);
  assert.equal(all.n, 4);
  assert.deepEqual(all.stats.span, { n: 4, median: 5, q1: 3.5, q3: 6.5, iqr: 3 });
  assert.equal(all.stats.chordToneRatio, null, "no melody has chords");
  const fred = aggregate(syn, { artist: "fred again" });
  assert.deepEqual([fred.n, fred.stats.span!.median, fred.filter], [3, 4, { artist: "fred again" }]);

  assert.equal(aggregate(bank, { role: "hook" }).n, 2);
  assert.equal(aggregate(bank, { genre: "garage" }).n, 3, "uk-garage and speed-garage");
  assert.deepEqual(filterMelodies(bank, { artist: "FIXTURE-ARTIST-A" }).map((m) => m.id), [A, F]);
  const hooks = aggregate(bank, { role: "hook" }).stats;
  assert.deepEqual(hooks.entry, { n: 2, median: 0.5, q1: 0.5, q3: 0.5, iqr: 0 });
  assert.deepEqual(hooks.onsetsPerBar, { n: 2, median: 4.5, q1: 4.25, q3: 4.75, iqr: 0.5 });
});

// ---- the 40% rule and likeShape

test("intervalDifference: transposition-blind, octave-equivalent, unequal lengths count as different", () => {
  const ref = [0, 2, 4, 5, 4, 2];
  assert.equal(intervalDifference(ref.map((x) => x + 67), ref), 0, "a transposed copy is a copy");
  assert.equal(intervalDifference([7, 9, 23, 12, 11, 9], ref), 0, "one note up an octave is still a copy");
  assert.equal(intervalDifference([0, 2, 4, 7, 4, 2], ref), 0.4, "2 of 5 steps changed");
  assert.equal(intervalDifference([0, 2], [0, 2, 4]), 0.5);
  assert.equal(intervalDifference([], []), 0);
});

test("likeShape: deterministic per seed, and seeds differ", () => {
  const a = byId(A);
  assert.deepEqual(likeShape(a, { ...EM, seed: 5, bars: 8 }), likeShape(a, { ...EM, seed: 5, bars: 8 }));
  const distinct = new Set(Array.from({ length: 10 }, (_, s) => JSON.stringify(pitches(likeShape(a, { ...EM, seed: s + 1 }).notes))));
  assert.ok(distinct.size >= 5, `10 seeds gave ${distinct.size} distinct lines`);
});

test("likeShape keeps the reference's onset rhythm (cut or repeated to the bars asked for)", () => {
  for (const m of LINES)
    for (const bars of [1, m.bars, 8]) {
      const r = likeShape(m, { ...EM, seed: 3, bars });
      const want = tiled(m, bars);
      assert.deepEqual(r.notes.map((n) => n.time), want.map((n) => n.start), `${m.id} over ${bars} bars`);
      r.notes.forEach((n, i) => assert.ok(n.duration <= want[i].len + 1e-9 && n.duration > 0, `${m.id} note ${i} length`));
      assert.equal(r.bars, bars);
    }
});

test("likeShape lands every long note (>= 0.5 beat) on a tone of the target chord under it, seeds 1-20", () => {
  const chords = parseChords(EM.chords);
  for (const m of LINES)
    for (let s = 1; s <= 20; s++) {
      const r = likeShape(m, { ...EM, seed: s, bars: 8 });
      for (const n of r.notes.filter((x) => x.duration >= 0.5))
        assert.ok(chordAt(chords, n.time).pcs.includes(n.pitch % 12), `${m.id} seed ${s}: ${n.pitch} at ${n.time} is not a tone of ${chordAt(chords, n.time).symbol}`);
      const [lo, hi] = r.register;
      assert.ok(r.notes.every((n) => n.pitch >= lo && n.pitch <= hi), `${m.id} seed ${s} stays in ${lo}-${hi}`);
    }
});

test("likeShape: >= 40% of interval steps differ from the reference across seeds 1-20 - overall and in every repeat", () => {
  for (const m of LINES)
    for (const bars of [m.bars, 8])
      for (let s = 1; s <= 20; s++) {
        const r = likeShape(m, { ...EM, seed: s, bars });
        const ref = tiled(m, bars);
        const all = intervalDifference(pitches(r.notes), ref.map((n) => n.st));
        assert.ok(all >= 0.4, `${m.id} ${bars} bars seed ${s}: only ${all} of steps differ`);
        assert.equal(r.difference, Math.round(all * 1000) / 1000);
        const tile = (t: number) => Math.floor(t / (m.bars * 4));
        for (let k = 0; k <= tile(bars * 4 - 1e-6); k++) {
          const idx = ref.map((n, i) => (tile(n.start) === k ? i : -1)).filter((i) => i >= 0);
          if (idx.length < 2) continue;
          const d = intervalDifference(idx.map((i) => r.notes[i].pitch), idx.map((i) => ref[i].st));
          assert.ok(d >= 0.4, `${m.id} seed ${s}: repeat ${k + 1} differs by only ${d}`);
        }
        assert.ok(r.contour.kept >= 0.6, `${m.id} seed ${s}: the shape is borrowed (${r.contour.kept} of steps keep direction)`);
      }
});

test("likeShape: a bass puts the chord's root on each chord's first onset; refusals and the give-up throw", () => {
  const r = likeShape(byId(D), { key: "G minor", chords: "Gm7:1 Ebmaj7:1", seed: 2 });
  assert.deepEqual([r.notes[0].pitch % 12, r.notes.find((n) => n.time >= 4)!.pitch % 12], [7, 3], "G under Gm7, Eb under Ebmaj7");
  assert.ok(r.notes.every((n) => n.pitch < 60), "a bass register");

  assert.throws(() => likeShape(byId(F), { ...EM, seed: 1 }), /is a chords part/);
  assert.throws(() => likeShape({ ...byId(A), notes: byId(A).notes.slice(0, 2) }, { ...EM, seed: 1 }), /too few to borrow a shape from/);
  assert.throws(() => likeShape(byId(A), { ...EM, seed: 1, bars: 0 }), /bars must be a whole number/);
  assert.throws(() => likeShape(byId(A), { ...EM, seed: 1, register: [80, 70] }), /register must be/);
  // a line of one repeated pitch in a one-note register can never move: it gives up instead of returning a copy
  const flat = { ...byId(A), id: "flat", notes: [0.5, 1, 1.5, 2].map((t) => ({ st: 7, start: t, len: 0.5 })) };
  assert.throws(() => likeShape(flat, { key: "E minor", chords: "Em:2", seed: 1, register: [64, 64] }), /could not move flat far enough from the reference \(best 0% of steps differ, need 40%\)/);
});

test("closestReferences: role first, then the style's genre; never a chords or too-short reference", () => {
  const ukg = closestReferences(bank, "hook", "ukg", 4, 1).map((m) => m.id);
  assert.equal(ukg[0], A, "a ukg hook beats everything");
  assert.deepEqual(new Set(ukg.slice(1, 3)), new Set([C, E]), "then the ukg vocal and lead");
  assert.equal(ukg[3], B, "a house hook last");
  assert.equal(closestReferences(bank, "hook", "house", 1, 9)[0].id, B);
  assert.deepEqual(closestReferences(bank, "bass", "ukg", 4, 1).map((m) => m.id), [D]);
  assert.deepEqual(closestReferences([], "hook", "ukg", 4, 1), []);
});

// ---- CLI, in a sandbox whose learn/melodies holds the fixtures

for (const f of fs.readdirSync(FIX)) sb.write(`learn/melodies/${f}`, fs.readFileSync(path.join(FIX, f), "utf8"));
const cli = await sb.import<typeof import("../lib/cli/index.js")>("lib/cli/index.ts");
const house = await sb.import<typeof import("../lib/cli/house.js")>("lib/cli/house.ts");
const sm = await sb.import<typeof import("../lib/melodies.js")>("lib/melodies.ts");
const tc = await sb.import<typeof import("../lib/cli/taste.js")>("lib/cli/taste.ts");
const { OWN_MARK } = await sb.import<typeof import("../lib/midi.js")>("lib/midi.ts");
const { OP_808 } = await sb.import<typeof import("../lib/styles.js")>("lib/styles.ts");
const sbank = sm.loadMelodies();

function ctxFor(live: FakeLive | null) {
  const ctx: any = {
    cwd: sb.dir,
    stdin: null,
    log() {},
    liveCalls: 0,
    async live() {
      ctx.liveCalls++;
      if (!live) throw new Error("this command must not touch Live");
      return live;
    },
    async exec() {
      throw new Error("exec not wired here");
    },
  };
  return ctx;
}
const run = (live: FakeLive | null, argv: string[], ctx = ctxFor(live)): Promise<any> => cli.lookup(argv[0])!.run(argv.slice(1), ctx);
const quiet = (t: any) => t.mock.method(console, "error", () => {});
function liveWith(tracks: FakeTrack[] = []) {
  const live = new FakeLive({ tracks });
  live.makeDevice = (name) => (name === "Operator" ? new FakeDevice("Operator", Object.keys(OP_808).map((k) => new FakeParam(k, 0, 0, 127))) : new FakeDevice(name.replace(/\.adg$/, "")));
  return live;
}
const visible = (n: string) => n.replace(OWN_MARK, "");
const like = (id: string, o: Parameters<typeof likeShape>[1]) => sm.likeShape(sbank.find((m) => m.id === id)!, o);
const CH = ["--key", EM.key, "--chords", EM.chords];

test("able melodies: lists the sandbox bank offline, filters, --stats adds rows' numbers and the aggregate; read-only", async () => {
  const ctx = ctxFor(null);
  const r = await run(null, ["melodies"], ctx);
  assert.deepEqual([r.dir, r.count, r.of], ["learn/melodies", 6, undefined]);
  assert.deepEqual(Object.keys(r.melodies[0]), ["id", "artist", "title", "section", "role", "genre", "key", "bpm", "bars", "notes", "chords", "source", "confidence"]);
  assert.equal(ctx.liveCalls, 0);
  assert.deepEqual((await run(null, ["melodies", "--role", "hook"])).melodies.map((m: any) => m.id), [A, B]);
  const fa = await run(null, ["melodies", "--artist", "fixture artist a"]);
  assert.deepEqual([fa.melodies.map((m: any) => m.id), fa.count, fa.of], [[A, F], 2, 6]);
  assert.deepEqual((await run(null, ["melodies", "--genre", "garage", "--role", "lead"])).melodies.map((m: any) => m.id), [E]);
  const s = await run(null, ["melodies", "--role", "hook", "--stats"]);
  assert.deepEqual(s.melodies[0].stats, melodyStats(byId(A)));
  assert.deepEqual(s.aggregate, aggregate(bank, { role: "hook" }));
  await assert.rejects(run(null, ["melodies", "--role", "solo"]), /--role must be one of hook, bass, chords, vocal, lead/);
  await assert.rejects(run(null, ["melodies", "extra"]), /able melodies/);
  assert.ok(house.READ_ONLY.has("melodies") && !house.mayWrite(["melodies"], null), "never journaled, never an undo step");
  assert.match(await run(null, ["help", "melodies"]), /able melodies \[--role/);
});

test("gen --like: offline, the reference's shape in the given key and chords; --bars and --report; bass from a bass", async () => {
  const ctx = ctxFor(null);
  const g = await run(null, ["gen", "ukg", "hook", "--like", A, ...CH, "--seed", "3"], ctx);
  assert.equal(ctx.liveCalls, 0);
  assert.deepEqual(Object.keys(g), ["style", "part", "key", "chords", "harmony", "seed", "like", "bars", "beats", "bpm", "notes"]);
  assert.deepEqual([g.style, g.part, g.key, g.chords, g.harmony, g.seed, g.bars, g.bpm], ["ukg", "hook", "E minor", EM.chords, "given", 3, 2, 132], "bars default to the reference's");
  assert.deepEqual([g.like.id, g.like.artist, g.like.role], [A, "Fixture Artist A", "hook"]);
  assert.ok(g.like.difference >= 0.4);
  assert.deepEqual(g.notes, like(A, { ...EM, seed: 3 }).notes);

  const g8 = await run(null, ["gen", "ukg", "hook", "--like", C, ...CH, "--bars", "8", "--report"]);
  assert.deepEqual([g8.bars, g8.beats, g8.seed, g8.report.part, g8.report.bars], [8, 32, 7, "hook", 8]);
  assert.ok(g8.report.checks.some((c: any) => c.name.startsWith("hook: held notes are chord tones") && c.pass), "long notes on chord tones");

  const b = await run(null, ["gen", "house", "bass", "--like", D, "--key", "G minor", "--chords", "Gm7:1 Ebmaj7:1", "--seed", "2"]);
  assert.deepEqual(b.notes, like(D, { key: "G minor", chords: "Gm7:1 Ebmaj7:1", seed: 2 }).notes);
  assert.ok(b.notes.every((n: any) => n.pitch < 60));
});

test("gen --like refuses: wrong role for the part, unknown id, no chords, flags that do not apply", async () => {
  await assert.rejects(run(null, ["gen", "ukg", "bass", "--like", A, ...CH]), new RegExp(`${A} is a hook reference; a bass borrows from bass`));
  await assert.rejects(run(null, ["gen", "ukg", "hook", "--like", D, ...CH]), /is a bass reference; a hook borrows from hook, lead, vocal \(try the bass part\)/);
  await assert.rejects(run(null, ["gen", "ukg", "hook", "--like", F, ...CH]), /is a chords reference/);
  await assert.rejects(run(null, ["gen", "ukg", "keys", "--like", A, ...CH]), /--like writes a hook \(or a bass from a bass reference\), not keys/);
  await assert.rejects(run(null, ["gen", "ukg", "hook", "--like", "fixture-a", ...CH]), /no melody "fixture-a" in learn\/melodies \(did you mean fixture-a-ukg-chorus-hook\)/);
  await assert.rejects(run(null, ["gen", "ukg", "hook", "--like", A, "--key", "E minor"]), /hook needs --chords or --from-set/);
  await assert.rejects(run(null, ["gen", "ukg", "bass", "--like", D, "--key", "G minor"]), /--like needs --chords or --from-set/);
  await assert.rejects(run(null, ["gen", "ukg", "hook", "--like", A]), /needs a key/);
  await assert.rejects(run(null, ["gen", "ukg", "hook", "--like", A, ...CH, "--kick", "four"]), /--kick does not apply with --like/);
  await assert.rejects(run(null, ["gen", "ukg", "hook", "--like", A, ...CH, "--legacy"]), /--like and --legacy/);
});

test("gen --like --from-set: the open set's key and chords", async () => {
  const keys = new FakeTrack("Keys");
  const bars = [[64, 67, 71], [64, 67, 71], [69, 72, 76], [69, 72, 76], [71, 75, 78, 81], [71, 75, 78, 81], [64, 67, 71], [64, 67, 71]];
  const clip = new FakeClip("keys", 0, 32);
  clip.notes = bars.flatMap((ps, b) => ps.map((p): FakeNote => ({ pitch: p, time: b * 4, duration: 4, velocity: 90 })));
  keys.arrangement.push(clip);
  const r = await run(new FakeLive({ tracks: [keys] }), ["gen", "ukg", "hook", "--like", A, "--from-set", "--bars", "8", "--seed", "4"]);
  assert.deepEqual([r.key, r.chords, r.harmony, r.fromSet.read], ["E minor", "Em:2 Am:2 B7:2 Em:2", "given", ["Keys"]]);
  assert.deepEqual(r.notes, like(A, { key: "E minor", chords: "Em:2 Am:2 B7:2 Em:2", seed: 4, bars: 8 }).notes);
});

test("audition --vary like --like a,b: one variant per reference, named in the clip and the receipt; verdict resolves", async (t) => {
  quiet(t);
  const live = liveWith();
  const r = await run(live, ["audition", "ukg", "hook", "--vary", "like", "--like", `${A},${C}`, ...CH, "--seed", "5", "--bars", "4"]);
  assert.deepEqual(r.variants, [`A s5 like:${A} (bars 1-4)`, `B s5 like:${C} (bars 6-9)`]);
  const clips = live.tracks[0].arrangement;
  assert.deepEqual([live.tracks[0].raw.name, clips.map((c) => visible(c.raw.name))], ["Audition Hook", [`A s5 like:${A}`, `B s5 like:${C}`]]);
  assert.deepEqual(clips[1].notes.map(({ muted, ...n }) => n), like(C, { ...EM, seed: 5, bars: 4 }).notes, "B rebuilds from its receipt");
  assert.ok(!live.calls.includes("startPlaying"), "never plays");

  const { receipt } = tc.latestAudition();
  assert.deepEqual([receipt.vary, receipt.like, receipt.key, receipt.chords], ["like", [A, C], "E minor", EM.chords]);
  assert.deepEqual(receipt.variants.map((v) => [v.letter, v.seed, v.like, v.bars]), [["A", 5, A, [1, 4]], ["B", 5, C, [6, 9]]]);
  for (const v of receipt.variants) {
    assert.ok((v.difference as number) >= 0.4);
    assert.equal(v.plan, undefined, "no phrase plan - the rhythm is the reference's");
    assert.equal((v.report as any).part, "hook");
  }
  assert.equal(receipt.variants[1].reference, "Fixture Artist C - Imaginary Topline (verse vocal)");
  assert.equal((await run(null, ["verdict", "B", "keep"])).subject, `part:${receipt.id}/B-s5`);
});

test("audition --vary like without ids picks the closest references; --like alone implies it; bass from bass refs", async (t) => {
  quiet(t);
  const r = await run(liveWith(), ["audition", "ukg", "hook", "--vary", "like", "--variants", "2", ...CH, "--seed", "1", "--bars", "2"]);
  const picked = tc.latestAudition().receipt.like as string[];
  assert.deepEqual(picked, closestReferences(bank, "hook", "ukg", 2, 1).map((m) => m.id));
  assert.equal(picked[0], A, "the ukg hook first");
  assert.match(r.variants[0], new RegExp(`^A s1 like:${A} `));

  const all = await run(liveWith(), ["audition", "house", "hook", "--vary", "like", ...CH, "--seed", "2", "--bars", "2"]);
  assert.equal(all.variants.length, 4, "default 4");
  assert.equal((tc.latestAudition().receipt.like as string[])[0], B, "for house, the house hook first");

  const implied = await run(liveWith(), ["audition", "ukg", "hook", "--like", E, ...CH, "--seed", "3", "--bars", "1"]);
  assert.deepEqual(implied.variants, [`A s3 like:${E} (bars 1-1)`]);

  const b = await run(liveWith(), ["audition", "house", "bass", "--vary", "like", "--key", "G minor", "--chords", "Gm7:1 Ebmaj7:1", "--seed", "2", "--bars", "2"]);
  assert.deepEqual(b.variants, [`A s2 like:${D} (bars 1-2)`]);
  assert.deepEqual(b.warnings, ["only 1 bass reference(s) in the bank; 1 variant(s), not 4"]);
});

test("audition --vary like refuses before Live: wrong part, mismatched counts, repeats, --seeds, no chords", async () => {
  const ctx = ctxFor(null);
  await assert.rejects(run(null, ["audition", "ukg", "keys", "--vary", "like", ...CH], ctx), /--vary like borrows a reference's shape for a hook .*keys has none/);
  await assert.rejects(run(null, ["audition", "ukg", "hook", "--vary", "seed", "--like", A, ...CH], ctx), /--like names the references for --vary like; drop it or drop --vary seed/);
  await assert.rejects(run(null, ["audition", "ukg", "hook", "--like", `${A},${A}`, ...CH], ctx), /lists a reference twice/);
  await assert.rejects(run(null, ["audition", "ukg", "hook", "--like", `${A},${C}`, "--variants", "3", ...CH], ctx), /--variants 3 but --like lists 2; give one/);
  await assert.rejects(run(null, ["audition", "ukg", "hook", "--vary", "like", "--seeds", "1,2", ...CH], ctx), /--seeds is for --vary seed/);
  await assert.rejects(run(null, ["audition", "ukg", "bass", "--like", A, ...CH], ctx), /is a hook reference; a bass borrows from bass/);
  await assert.rejects(run(null, ["audition", "ukg", "bass", "--like", D, "--key", "G minor"], ctx), /--vary like needs --chords or --from-set/);
  await assert.rejects(run(null, ["audition", "ukg", "hook", "--like", "nope", ...CH], ctx), /no melody "nope"/);
  assert.equal(ctx.liveCalls, 0);
});
