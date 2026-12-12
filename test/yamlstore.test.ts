import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { localDate, loadRows, saveRows, writeAtomic } from "../lib/yamlstore.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "able-yaml-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const f = (n: string) => path.join(tmp, n);

test("localDate is the local calendar day, not the UTC one", () => {
  const late = new Date(2026, 11, 31, 23, 30); // 11:30pm local on Dec 31
  assert.equal(localDate(late), "2026-12-31");
  assert.equal(localDate(new Date(2026, 0, 5, 0, 1)), "2026-01-05");
  assert.match(localDate(), /^\d{4}-\d{2}-\d{2}$/);
});

test("a missing file is no rows", () => {
  assert.deepEqual(loadRows(f("nope.yaml"), "chains"), []);
});

test("an empty, damaged or wrong-shaped file THROWS instead of reading as []", () => {
  // The bug this guards: an empty file read as [] and the next save replaced the whole history with one row.
  fs.writeFileSync(f("empty.yaml"), "");
  assert.throws(() => loadRows(f("empty.yaml"), "chains"), /has no "chains" list.*Refusing/);
  fs.writeFileSync(f("wrongkey.yaml"), "verdicts: []\n");
  assert.throws(() => loadRows(f("wrongkey.yaml"), "chains"), /has no "chains" list/);
  fs.writeFileSync(f("notalist.yaml"), "chains: {a: 1}\n");
  assert.throws(() => loadRows(f("notalist.yaml"), "chains"), /has no "chains" list/);
  fs.writeFileSync(f("bare.yaml"), "key: value\n");
  assert.throws(() => loadRows(f("bare.yaml"), null), /\(top-level list\)/);
  fs.writeFileSync(f("bad.yaml"), "chains: [unclosed\n");
  assert.throws(() => loadRows(f("bad.yaml"), "chains"));
});

test("an empty list is fine", () => {
  fs.writeFileSync(f("zero.yaml"), "chains: []\n");
  assert.deepEqual(loadRows(f("zero.yaml"), "chains"), []);
});

test("saveRows / loadRows round trip, keyed and bare", () => {
  const rows = [{ id: "a", n: 1, note: "drive 30%, mix: 40%" }, { id: "b", tags: ["x", "y"] }];
  saveRows(f("sub/dir/keyed.yaml"), "chains", rows);
  assert.deepEqual(loadRows(f("sub/dir/keyed.yaml"), "chains"), rows, "parent dirs are created");
  saveRows(f("bare-ok.yaml"), null, rows);
  assert.deepEqual(loadRows(f("bare-ok.yaml"), null), rows);
  assert.ok(fs.readFileSync(f("bare-ok.yaml"), "utf8").startsWith("- "), "bare list at top level");
});

test("writeAtomic replaces the file and leaves no temp file behind", () => {
  writeAtomic(f("atomic.txt"), "one");
  writeAtomic(f("atomic.txt"), "two");
  assert.equal(fs.readFileSync(f("atomic.txt"), "utf8"), "two");
  assert.deepEqual(fs.readdirSync(tmp).filter((x) => x.endsWith(".tmp")), []);
});

test("writeAtomic cleans up its temp file when the rename fails", () => {
  const target = f("is-a-dir");
  fs.mkdirSync(path.join(target, "inner"), { recursive: true }); // renaming a file over a non-empty dir fails
  assert.throws(() => writeAtomic(target, "x"));
  assert.deepEqual(fs.readdirSync(tmp).filter((x) => x.endsWith(".tmp")), []);
});
