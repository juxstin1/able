// The taste graph: pure edge derivation runs on in-memory chains; the writers run in a sandbox so the
// real graph/chains.yaml is never touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseNodeArg, validate, edges, neighbours, habits, type Chain } from "../lib/graph.js";
import { makeSandbox } from "./helpers/sandbox.js";

const chain = (id: string, refs: string[], v?: "keep" | "bin" | "meh", context = "ctx", older: ("keep" | "bin" | "meh")[] = []): Chain => ({
  id,
  context,
  nodes: refs.map((ref, i) => ({ ref, slot: (["source", "shape", "dynamics", "space", "bus", "master"] as const)[Math.min(i, 5)] })),
  verdicts: [...older, ...(v ? [v] : [])].map((x) => ({ v: x, date: "2026-12-01" })),
});

test("parseNodeArg: refs and notes may contain colons", () => {
  assert.deepEqual(parseNodeArg("saturator:shape"), { ref: "saturator", slot: "shape", note: undefined });
  assert.deepEqual(parseNodeArg("saturator:shape:drive 30%, mix 40%"), { ref: "saturator", slot: "shape", note: "drive 30%, mix 40%" });
  assert.deepEqual(parseNodeArg("sample:Trap Drums/Kit 1:source"), { ref: "sample:Trap Drums/Kit 1", slot: "source", note: undefined });
  assert.deepEqual(parseNodeArg("eq:shape:cut at 3:1 ratio"), { ref: "eq", slot: "shape", note: "cut at 3:1 ratio" });
  assert.deepEqual(parseNodeArg("source:source").ref, "source", "a ref that is itself a slot name");
  assert.throws(() => parseNodeArg("saturator"), /needs ref:slot/);
  assert.throws(() => parseNodeArg("saturator:middle"), /needs ref:slot/);
});

test("validate: slots never go backwards", () => {
  assert.equal(validate([{ ref: "a", slot: "source" }, { ref: "b", slot: "shape" }, { ref: "c", slot: "shape" }, { ref: "d", slot: "master" }]), null);
  assert.match(validate([{ ref: "lim", slot: "master" }, { ref: "eq", slot: "shape" }])!, /slot order broken at eq \(shape after master\)/);
  assert.match(validate([{ ref: "x", slot: "nope" as any }])!, /unknown slot "nope"/);
});

test("edges: one vote per chain per unordered pair, by the latest verdict", () => {
  const es = edges([
    chain("c1", ["op", "sat", "comp"], "keep"),
    chain("c2", ["sat", "op"], "keep"), // reversed order is the same pair
    chain("c3", ["op", "sat"], "bin", "other", ["keep"]), // latest verdict wins
    chain("c4", ["op", "sat"]), // unjudged: ignored
    chain("c5", ["op", "op", "sat"], "meh"), // repeated ref: no self pair, no double count
  ]);
  const opSat = es.find((e) => e.a === "op" && e.b === "sat")!;
  assert.deepEqual([opSat.keep, opSat.bin, opSat.meh, opSat.n], [2, 1, 1, 4]);
  assert.equal(opSat.adjacent, true);
  assert.deepEqual(opSat.contexts, ["ctx", "other"]);
  assert.ok(!es.some((e) => e.a === e.b), "never pairs a ref with itself");
  const opComp = es.find((e) => e.a === "comp" && e.b === "op")!;
  assert.equal(opComp.adjacent, false, "op and comp are never next to each other");
  assert.equal(es[0], opSat, "best keep-minus-bin first");
});

test("neighbours: meh-only edges are neutral, not bad; low confidence under 3 chains", () => {
  const chains = [chain("1", ["a", "good"], "keep"), chain("2", ["a", "bad"], "bin"), chain("3", ["a", "shrug"], "meh"), chain("4", ["a", "tie"], "keep"), chain("5", ["a", "tie"], "bin")];
  const n = neighbours("a", chains);
  assert.deepEqual(n.good.map((r) => r.ref), ["good"]);
  assert.deepEqual(n.bad.map((r) => r.ref).sort(), ["bad", "tie"]);
  assert.deepEqual(n.neutral.map((r) => r.ref), ["shrug"]);
  assert.ok(n.good[0].low_confidence);
});

test("habits counts kept, binned and unjudged chains", () => {
  const h = habits([chain("1", ["a", "b"], "keep"), chain("2", ["a", "c"], "keep"), chain("3", ["x"], "bin"), chain("4", ["y"])]);
  assert.equal(h.kept, 2);
  assert.equal(h.binned, 1);
  assert.equal(h.unjudged, 1);
  assert.deepEqual(h.top_refs[0], ["a", 2]);
});

test("addChain / verdict write graph/chains.yaml (sandbox)", async (t) => {
  const sb = makeSandbox();
  t.after(() => sb.cleanup());
  const g = await sb.import<typeof import("../lib/graph.js")>("lib/graph.ts");
  assert.equal(g.CHAINS_FILE, sb.p("graph", "chains.yaml"));
  assert.deepEqual(g.loadChains(), [], "no file yet");

  const a = g.addChain({ context: "Trap 808", nodes: [{ ref: "operator", slot: "source" }], verdict: "keep", note: "fat" });
  assert.equal(a.id, "trap-808-001");
  assert.equal(a.verdicts[0].note, "fat");
  const b = g.addChain({ context: "trap 808", nodes: [{ ref: "operator", slot: "source" }] });
  assert.equal(b.id, "trap-808-002");
  assert.deepEqual(b.verdicts, []);

  // Delete the first: the next id counts up from the highest number in use, not from length+1 (which would collide).
  g.saveChains(g.loadChains().filter((c) => c.id !== a.id));
  assert.equal(g.addChain({ context: "trap 808", nodes: [] }).id, "trap-808-003");

  assert.throws(() => g.addChain({ id: b.id, context: "x", nodes: [] }), /already exists/);
  assert.throws(() => g.addChain({ context: "x", nodes: [{ ref: "lim", slot: "master" }, { ref: "eq", slot: "shape" }] }), /slot order broken/);

  assert.equal(g.verdict(b.id, "bin", "too boomy").verdicts.at(-1)!.v, "bin");
  assert.throws(() => g.verdict("nope", "keep"), /no chain "nope"/);
  assert.equal(g.loadChains().find((c) => c.id === b.id)!.verdicts.length, 1, "persisted");

  fs.writeFileSync(g.CHAINS_FILE, "");
  assert.throws(() => g.addChain({ context: "x", nodes: [] }), /Refusing to read it as \[\]/, "a blanked file is never overwritten");
  assert.equal(fs.readFileSync(g.CHAINS_FILE, "utf8"), "");
});
