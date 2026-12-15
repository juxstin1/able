import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { combine } from "../scripts/coverage.js";

test("coverage merges line hits without counting a second copy or skipping unimported files", () => {
  const real = path.join(import.meta.dirname, "..", "lib", "song.ts");
  const copy = path.join(os.tmpdir(), "able-test-a", "lib", "song.ts");
  const sizes = new Map([["lib/song.ts", 4], ["lib/groove.ts", 2]]);
  const report = combine(sizes, [
    { path: real, lines: [{ line: 1, count: 2 }, { line: 2, count: 0 }] },
    { path: copy, lines: [{ line: 1, count: 1 }, { line: 2, count: 1 }, { line: 5, count: 1 }] },
  ]);
  assert.deepEqual(report, {
    covered: 2, total: 6,
    files: [
      { file: "lib/song.ts", total: 4, covered: 2, missed: [3, 4] },
      { file: "lib/groove.ts", total: 2, covered: 0, missed: [1, 2] },
    ],
  });
});

test("modified sandbox modules and unrelated directories cannot add coverage", () => {
  const sizes = new Map([["lib/live.ts", 1], ["lib/paths.ts", 1], ["lib/song.ts", 1]]);
  const report = combine(sizes, ["able-test-a/lib/live.ts", "able-test-a/lib/paths.ts", "other/lib/song.ts"].map((file) => ({
    path: path.join(os.tmpdir(), file), lines: [{ line: 1, count: 1 }],
  })));
  assert.equal(report.covered, 0);
});
