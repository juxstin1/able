import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, str, num } from "../lib/cli/args.js";

test("positionals and value flags", () => {
  const p = parseArgs(["Bass", "--slot", "2", "extra"]);
  assert.deepEqual(p.pos, ["Bass", "extra"]);
  assert.deepEqual(p.flags, { slot: "2" });
});

test("negative numbers stay positional (why this parser exists: `able set ... -12`)", () => {
  const p = parseArgs(["track[0].mixer.volume.value", "-12"]);
  assert.deepEqual(p.pos, ["track[0].mixer.volume.value", "-12"]);
  assert.deepEqual(p.flags, {});
});

test("a value flag takes the next token even when it looks negative", () => {
  assert.equal(parseArgs(["--root", "-1"]).flags.root, "-1");
});

test("--flag=value form, and = inside the value", () => {
  const p = parseArgs(["--tag=Drums|Hihat", "--name=a=b"]);
  assert.equal(p.flags.tag, "Drums|Hihat");
  assert.equal(p.flags.name, "a=b");
});

test("boolean flags consume nothing", () => {
  const p = parseArgs(["--force", "Bass", "--grid"], ["force", "grid"]);
  assert.deepEqual(p.pos, ["Bass"]);
  assert.deepEqual(p.flags, { force: true, grid: true });
});

test("an unknown flag at the end without a value throws", () => {
  assert.throws(() => parseArgs(["Bass", "--slot"]), /--slot needs a value/);
});

test("bare -- is positional", () => {
  assert.deepEqual(parseArgs(["--"]).pos, ["--"]);
});

test("repeated flags: last wins in flags, every value kept in all", () => {
  const p = parseArgs(["--tag", "A", "--tag=B", "--tag", "C"]);
  assert.equal(p.flags.tag, "C");
  assert.deepEqual(p.all.tag, ["A", "B", "C"]);
});

test("boolean flags do not show up in all", () => {
  assert.deepEqual(parseArgs(["--all"], ["all"]).all, {});
});

test("str() ignores booleans; num() parses, defaults, and rejects junk", () => {
  const p = parseArgs(["--bars", "8", "--force", "--x", "abc"], ["force"]);
  assert.equal(str(p, "bars"), "8");
  assert.equal(str(p, "force"), undefined);
  assert.equal(num(p, "bars"), 8);
  assert.equal(num(p, "missing", 4), 4);
  assert.equal(num(p, "missing"), undefined);
  assert.throws(() => num(p, "x"), /--x must be a number, got "abc"/);
  assert.throws(() => num(parseArgs(["--n", "Infinity"]), "n"), /must be a number/);
});
