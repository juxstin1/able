// lib/taste.ts writes graph/verdicts.yaml and graph/loops.yaml, so it runs in a sandbox.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import YAML from "yaml";
import { makeSandbox } from "./helpers/sandbox.js";

const sb = makeSandbox();
test.after(() => sb.cleanup());
const taste = await sb.import<typeof import("../lib/taste.js")>("lib/taste.ts");
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

test("files live under the sandbox's graph/", () => {
  assert.equal(taste.TASTE_FILE, sb.p("graph", "verdicts.yaml"));
  assert.equal(taste.LOOPS_FILE, sb.p("graph", "loops.yaml"));
});

test("logVerdict appends; verdicts() filters", () => {
  const r = taste.logVerdict("loop:ukg-3", "keep", "bounce is right", "ukg", "bass-candidate");
  assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
  taste.logVerdict("loop:ukg-4", "bin");
  assert.equal(taste.verdicts().length, 2);
  assert.deepEqual(taste.verdicts((x) => x.v === "bin").map((x) => x.subject), ["loop:ukg-4"]);
});

test("byTag: the newest row decides, even when it carries no tag", () => {
  taste.logVerdict("sound:a", "keep", undefined, undefined, "bell");
  taste.logVerdict("sound:a", "bin"); // later, untagged: the current verdict
  taste.logVerdict("sound:b", "keep", undefined, undefined, "bell");
  taste.logVerdict("sound:c", "keep");
  const rows = taste.byTag("bell");
  assert.deepEqual(rows.map((r) => [r.subject, r.v]).sort(), [["sound:a", "bin"], ["sound:b", "keep"]]);
});

test("recordLoop replaces a loop with the same id", () => {
  const base = { style: "ukg", bpm: 132, root: "F1", kit: "Garage Kit.adg", scene: 1, parts: {}, sounds: {} };
  taste.recordLoop({ id: "ukg-7", ...base });
  taste.recordLoop({ id: "ukg-8", ...base });
  taste.recordLoop({ id: "ukg-7", ...base, bpm: 130 });
  const loops = YAML.parse(fs.readFileSync(taste.LOOPS_FILE, "utf8")).loops;
  assert.deepEqual(loops.map((l: any) => [l.id, l.bpm]), [["ukg-8", 132], ["ukg-7", 130]]);
});

test("score: keep +1, bin -1, meh 0, halving every 90 days; low confidence under 3", () => {
  const rows = taste.verdicts();
  rows.push(
    { subject: "loop:decay", v: "keep", date: daysAgo(0) },
    { subject: "loop:decay", v: "bin", date: daysAgo(90) },
    { subject: "loop:decay", v: "meh", date: daysAgo(10) },
  );
  fs.writeFileSync(taste.TASTE_FILE, YAML.stringify({ verdicts: rows }));
  const s = taste.score("loop:decay");
  assert.equal(s.n, 3);
  assert.equal(s.low_confidence, false);
  assert.ok(Math.abs(s.score - 0.5) < 0.02, `1 - 0.5 = ${s.score}`);
  assert.deepEqual(taste.score("loop:never"), { subject: "loop:never", score: 0, n: 0, low_confidence: true });
});
