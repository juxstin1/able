// `able verdict` / `able liked` (docs/specs/04, round 1) and the audition receipt they resolve letters
// through. Writes graph/verdicts.yaml and out/auditions/, so everything runs in a sandbox copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import YAML from "yaml";
import { makeSandbox } from "./helpers/sandbox.js";

const sb = makeSandbox();
test.after(() => sb.cleanup());
const cli = await sb.import<typeof import("../lib/cli/index.js")>("lib/cli/index.ts");
const taste = await sb.import<typeof import("../lib/taste.js")>("lib/taste.ts");
const tc = await sb.import<typeof import("../lib/cli/taste.js")>("lib/cli/taste.ts");

const ctx: any = {
  cwd: sb.dir,
  stdin: null,
  log() {},
  async live() {
    throw new Error("verdict/liked must not touch Live");
  },
  async exec() {
    throw new Error("exec not wired here");
  },
};
const run = (argv: string[]): Promise<any> => cli.lookup(argv[0])!.run(argv.slice(1), ctx);
const rows = () => (fs.existsSync(taste.TASTE_FILE) ? YAML.parse(fs.readFileSync(taste.TASTE_FILE, "utf8")).verdicts : []);
/** Scores decay by the hour too (a verdict from "today" is up to a day old), so compare loosely. */
const near = (got: number[], want: number[]) => assert.ok(got.length === want.length && got.every((g, i) => Math.abs(g - want[i]) < 0.01), `${got} vs ${want}`);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

const VARIANTS = (seeds: number[]) => seeds.map((seed, i) => ({ letter: "ABCD"[i], seed, vary: "seed", bars: [33 + i * 9, 40 + i * 9] as [number, number], plan: [{ bar: 1, move: "hold" }], report: { notes: 12 } }));

test("the stores are the sandbox's", () => {
  assert.equal(taste.TASTE_FILE, sb.p("graph", "verdicts.yaml"));
  assert.equal(tc.LATEST_AUDITION, sb.p("out", "auditions", "latest.json"));
});

test("verdict: a letter with no latest audition fails with a clear message and writes nothing", async () => {
  await assert.rejects(run(["verdict", "B", "keep"]), /no latest audition \(out\/auditions\/latest\.json does not exist\) - give the full subject instead, e\.g\. part:/);
  assert.equal(rows().length, 0);
});

test("verdict: a full subject lands in the verdicts file, his words joined", async () => {
  const r = await run(["verdict", "sound:operator-pulse", "keep", "warmer", "than", "before", "--context", "house bass", "--tag", "bass-candidate"]);
  assert.deepEqual({ ...r, date: undefined }, { subject: "sound:operator-pulse", verdict: "keep", note: "warmer than before", date: undefined, context: "house bass", tag: "bass-candidate" });
  assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
  await run(["verdict", "loop:ukg-7", "BIN"]);
  assert.deepEqual(rows().map((x: any) => [x.subject, x.v, x.note]), [["sound:operator-pulse", "keep", "warmer than before"], ["loop:ukg-7", "bin", undefined]]);
});

test("verdict: a bad verdict word or missing args throw (exit 1) and write nothing", async () => {
  const before = rows().length;
  await assert.rejects(run(["verdict", "sound:x", "love"]), /verdict must be keep, bin or meh, got "love"/);
  await assert.rejects(run(["verdict", "sound:x"]), /able verdict <subject\|A\|B\|C\|D> <keep\|bin\|meh>/);
  await assert.rejects(run(["verdict"]), /able verdict/);
  assert.equal(rows().length, before);
});

test("audition receipt: saved under the next id, latest.json points at it, read back as written", () => {
  const base = { style: "ukg", part: "bass", key: "F minor", chords: "i-VI-III-VII", track: "Audition Bass" };
  const a = tc.saveAuditionReceipt({ ...base, variants: VARIANTS([3, 8, 11, 20]) }, "2026-12-12");
  assert.equal(a.id, "ukg-bass-2026-12-12-1");
  assert.equal(a.file, sb.p("out", "auditions", "2026-12-12-ukg-bass-1.json"));
  assert.deepEqual(JSON.parse(fs.readFileSync(tc.LATEST_AUDITION, "utf8")), { receipt: "out/auditions/2026-12-12-ukg-bass-1.json" });
  const back = tc.latestAudition();
  assert.equal(back.file, a.file);
  assert.deepEqual(back.receipt, { id: a.id, date: "2026-12-12", ...base, variants: VARIANTS([3, 8, 11, 20]) });
  assert.equal(tc.variantSubject(back.receipt, "b"), "part:ukg-bass-2026-12-12-1/B-s8");

  const b = tc.saveAuditionReceipt({ ...base, variants: VARIANTS([5, 6, 7, 9]) }, "2026-12-12");
  assert.equal(b.id, "ukg-bass-2026-12-12-2", "same day, style and part: the next number");
  assert.equal(tc.latestAudition().receipt.id, b.id);
  assert.throws(() => tc.saveAuditionReceipt({ ...base, variants: [...VARIANTS([1]), ...VARIANTS([2])] }), /distinct A-Z/);
});

test("verdict B keep resolves through the latest receipt", async () => {
  const r = await run(["verdict", "B", "keep", "the bounce"]);
  assert.equal(r.subject, "part:ukg-bass-2026-12-12-2/B-s6");
  assert.equal(r.context, "ukg bass", "context defaults to style + part");
  assert.equal(r.audition, "out/auditions/2026-12-12-ukg-bass-2.json");
  assert.deepEqual(rows().at(-1), { subject: "part:ukg-bass-2026-12-12-2/B-s6", v: "keep", date: r.date, context: "ukg bass", note: "the bounce" });
  const d = await run(["verdict", "d", "bin", "--context", "late night"]);
  assert.deepEqual([d.subject, d.context], ["part:ukg-bass-2026-12-12-2/D-s9", "late night"]);
  const before = rows().length;
  await assert.rejects(run(["verdict", "E", "keep"]), /audition ukg-bass-2026-12-12-2 has no variant E \(it has A, B, C, D\)/);
  fs.writeFileSync(tc.LATEST_AUDITION, "{");
  await assert.rejects(run(["verdict", "A", "keep"]), /latest.json is not valid JSON.*full subject/);
  fs.writeFileSync(tc.LATEST_AUDITION, JSON.stringify({ receipt: "out/auditions/broken.json" }));
  sb.write("out/auditions/broken.json", "not json");
  await assert.rejects(run(["verdict", "A", "keep"]), /broken.json is not valid JSON.*full subject/);
  assert.equal(rows().length, before);
  fs.writeFileSync(tc.LATEST_AUDITION, JSON.stringify({ receipt: "out/auditions/gone.json" }));
  await assert.rejects(run(["verdict", "A", "keep"]), /latest audition receipt out\/auditions\/gone\.json does not exist - give the full subject/);
  assert.equal(rows().length, before);
});

// ---- liked

function fixture() {
  const v = (subject: string, verdict: string, days: number, note?: string) => ({ subject, v: verdict, date: daysAgo(days), ...(note ? { note } : {}) });
  fs.writeFileSync(
    taste.TASTE_FILE,
    YAML.stringify({
      verdicts: [
        v("sound:a", "keep", 0, "warm"), // 1
        v("sound:b", "keep", 90), // 0.5
        v("sound:c", "keep", 180), // 0.25 ...
        v("loop:x", "keep", 0), // 1
        v("sound:c", "bin", 0, "changed my mind"), // ... - 1 = -0.75
        v("sound:d", "meh", 0), // 0: in neither list
        v("part:p", "bin", 90), // -0.5
        v("sound:e", "keep", 0), // 1, newer in the file than sound:a
        v("kick-909-core", "keep", 30), // no kind prefix
      ],
    }),
  );
}

test("liked: keeps by decayed score, strongest then newest first; a kind filters by prefix", async () => {
  fixture();
  const s = await run(["liked", "sound"]);
  assert.deepEqual(s.map((r: any) => r.subject), ["sound:e", "sound:a", "sound:b"]);
  assert.deepEqual({ ...s[1], score: undefined }, { subject: "sound:a", verdict: "keep", note: "warm", date: daysAgo(0), score: undefined });
  near(s.map((r: any) => r.score), [1, 1, 0.5]);
  assert.deepEqual(await run(["liked", "sound:"]), s, "a trailing colon is the same kind");
  const all = await run(["liked"]);
  assert.deepEqual(all.map((r: any) => r.subject), ["sound:e", "loop:x", "sound:a", "kick-909-core", "sound:b"]);
  assert.deepEqual((await run(["liked", "loop"])).map((r: any) => r.subject), ["loop:x"]);
  assert.deepEqual(await run(["liked", "chain"]), []);
});

test("liked --bins: the bins, most negative first; the latest verdict is the row; --limit", async () => {
  fixture();
  const b = await run(["liked", "--bins"]);
  assert.deepEqual(b.map((r: any) => r.subject), ["sound:c", "part:p"]);
  near(b.map((r: any) => r.score), [-0.75, -0.5]);
  assert.deepEqual({ ...b[0], score: undefined }, { subject: "sound:c", verdict: "bin", note: "changed my mind", date: daysAgo(0), score: undefined });
  assert.deepEqual((await run(["liked", "sound", "--bins"])).map((r: any) => r.subject), ["sound:c"]);
  assert.equal((await run(["liked", "--limit", "2"])).length, 2);
  assert.equal((await run(["liked", "--limit", "0"])).length, 5, "0 = all");
  await assert.rejects(run(["liked", "--limit", "-1"]), /--limit must be a whole number >= 0/);
  await assert.rejects(run(["liked", "sound", "loop"]), /able liked \[kind\]/);
});

test("scoreAll agrees with lib/taste.ts score() on every subject", () => {
  fixture();
  const all = tc.scoreAll(taste.verdicts());
  assert.equal(all.size, 8);
  for (const [subject, x] of all) assert.ok(Math.abs(x.score - taste.score(subject).score) <= 0.001, `${subject}: ${x.score} vs ${taste.score(subject).score}`);
});

test("help reads: verdict, liked", async () => {
  assert.match(await run(["help", "verdict"]), /able verdict <subject\|A\|B\|C\|D> <keep\|bin\|meh> \["his words"\] \[--context s\] \[--tag t\]/);
  assert.match(await run(["help", "liked"]), /able liked \[kind\] \[--limit 20\] \[--bins\]/);
});
