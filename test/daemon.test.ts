// End to end: bin/able.mjs -> named pipe -> lib/daemon.ts -> lib/cli, as real processes.
// Each sandbox is its own checkout, so it gets its own daemon (the pipe name hashes the root) and
// never meets Justin's real one. TMPDIR/TEMP/TMP point into the sandbox, so the unix socket and
// ableton-js's port files (ableton-js-server.port, ableton-js-client.port) are the sandbox's too.
//   - "offline": the real lib/live.ts with no AbletonJS port file, so anything needing Live fails fast
//   - "fake": lib/live.ts's connect() swapped for the in-memory fake, to test get/set, notes and the
//     reconnect-and-retry-once path
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { makeSandbox, REPO, type Sandbox } from "./helpers/sandbox.js";

function client(sb: Sandbox) {
  const tmp = sb.p("tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const env = { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp };
  const able = (args: string[], stdin?: string) =>
    new Promise<{ code: number | null; out: string; err: string; json: any }>((resolve, reject) => {
      const c = spawn(process.execPath, [sb.p("bin", "able.mjs"), ...args], {
        cwd: sb.dir,
        env: stdin === undefined ? { ...env, ABLE_NO_STDIN: "1" } : env,
        windowsHide: true,
      });
      let out = "";
      let err = "";
      c.stdout.on("data", (d) => (out += d));
      c.stderr.on("data", (d) => (err += d));
      c.on("error", reject);
      c.on("close", (code) => {
        let json: any;
        try {
          json = JSON.parse(out);
        } catch {}
        resolve({ code, out, err, json });
      });
      c.stdin.end(stdin ?? "");
    });
  // Same formula as bin/able.mjs and lib/daemon.ts pipeName(), with the sandbox's tmp.
  const h = crypto.createHash("sha1").update(path.resolve(sb.dir).toLowerCase()).digest("hex").slice(0, 8);
  const pipe = process.platform === "win32" ? `\\\\.\\pipe\\able-${h}` : path.join(tmp, `able-${h}.sock`);
  const log = () => (fs.existsSync(sb.p("out", "able-daemon.log")) ? fs.readFileSync(sb.p("out", "able-daemon.log"), "utf8") : "");
  return { able, pipe, log };
}

/** Send raw lines to the daemon and collect the replies until `count` arrive. */
function rawSocket(pipe: string, lines: string[], count: number) {
  return new Promise<any[]>((resolve, reject) => {
    const s = net.connect(pipe);
    const got: any[] = [];
    let buf = "";
    const timer = setTimeout(() => (s.destroy(), reject(new Error(`only ${got.length}/${count} replies`))), 15000);
    s.setEncoding("utf8");
    s.on("error", reject);
    s.on("data", (c: string) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        got.push(JSON.parse(buf.slice(0, nl)));
        buf = buf.slice(nl + 1);
      }
      if (got.filter((m) => m.log === undefined).length >= count) {
        clearTimeout(timer);
        s.destroy();
        resolve(got);
      }
    });
    s.on("connect", () => s.write(lines.join("\n") + "\n"));
  });
}

// ---- sandboxes, set up before any test is registered (see the note in test/catalog.test.ts)

const off = makeSandbox({ bin: true });
const offC = client(off);

const realLive = fs.readFileSync(path.join(REPO, "lib", "live.ts"), "utf8");
if (!realLive.includes("export async function connect(")) throw new Error("lib/live.ts no longer exports connect(); update test/daemon.test.ts");
const fakeLiveTs = fs.readFileSync(path.join(REPO, "test", "helpers", "fake-live.ts"), "utf8");
const fake = makeSandbox({
  bin: true,
  replace: {
    "lib/fake-live.ts": fakeLiveTs,
    // Keep track()/withLive()/print() as they are; only connect() is swapped.
    "lib/live.ts":
      realLive.replace("export async function connect(", "async function realConnect(") +
      `
import { FakeLive, FakeTrack, FakeDevice, FakeParam } from "./fake-live.js";
import { TimeoutError } from "ableton-js";
import { existsSync as flakyExists, rmSync as flakyRm } from "node:fs";

// Test stand-in. A file named "flaky" in the checkout makes the next connection time out on its first
// command, the way a restarted Live does; the daemon should drop it, reconnect once and retry.
let connections = 0;
export async function connect(_ms?: number): Promise<Ableton> {
  const live: any = new FakeLive({
    tracks: [new FakeTrack("Bass", [new FakeDevice("Operator", [new FakeParam("Filter Freq", 100, 20, 20000)])], 1)],
    tempo: 120,
  });
  const n = ++connections;
  live.client = { address: () => ({ port: 40000 + n }) };
  live.setProp = async () => null;
  live.close = async () => {};
  const flag = join(import.meta.dirname, "..", "flaky");
  if (flakyExists(flag)) {
    flakyRm(flag);
    let first = true;
    const trip = () => {
      if (!first) return;
      first = false;
      throw new TimeoutError("fake: Live stopped answering", {} as any);
    };
    const send = live.sendCommand.bind(live);
    live.sendCommand = async (c: any) => (trip(), send(c));
    const get = live.song.get;
    live.song.get = async (p: string) => (trip(), get(p));
  }
  return live;
}
`,
  },
});
const fakeC = client(fake);

test.after(async () => {
  // Never leave a daemon behind, even when a test failed halfway.
  await offC.able(["daemon", "stop"]).catch(() => {});
  await fakeC.able(["daemon", "stop"]).catch(() => {});
  off.cleanup();
  fake.cleanup();
});

// ---- offline daemon

test("first call starts the daemon; no args means help", async () => {
  const r = await offC.able([]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^able - drive Ableton Live/);
  assert.match(offC.log(), /listening on /);
});

test("api can look up Live members through an offline daemon", async () => {
  const r = await offC.able(["api", "Track.create_midi_clip"]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.members[0].method, "createMidiClip");
  assert.equal(r.json.total, 1);
});

test("gen runs with no Live at all and prints JSON", async () => {
  const r = await offC.able(["gen", "house", "bass", "--bars", "1", "--root", "G1"]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.root, "G1");
  assert.equal(r.json.beats, 4);
});

test("errors go to stderr with exit 1", async () => {
  const u = await offC.able(["nope"]);
  assert.equal(u.code, 1);
  assert.equal(u.out, "");
  assert.match(u.err, /^error: unknown command "nope"\. Try: able help/);
  const k = await offC.able(["constructor"]);
  assert.match(k.err, /unknown command "constructor"/, "prototype keys are not commands");
  const t = await offC.able(["tempo", "5"]);
  assert.equal(t.code, 1);
});

test("a command that needs Live fails fast and plainly when AbletonJS is not running", async () => {
  const t0 = Date.now();
  const r = await offC.able(["status"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /AbletonJS is not running in Live/);
  assert.ok(Date.now() - t0 < 5000, "no hang waiting for Live");
});

test("batch reads its steps from stdin", async () => {
  const r = await offC.able(["batch"], JSON.stringify([["gen", "ukg", "bass", "--bars", "1", "--key", "F minor"], ["help", "paths"]]));
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.length, 2);
  assert.equal(r.json[0].part, "bass");
  assert.match(r.json[1], /^Paths/);
  const bad = await offC.able(["batch"], JSON.stringify([["help"], ["status"], ["help"]]));
  assert.equal(bad.code, 1);
  assert.match(bad.err, /step 1 \("status"\) failed: AbletonJS is not running/);
  assert.equal(bad.json.length, 2, "partial results still printed");
});

test("the wire protocol: bad JSON, ordering, ids, status", async () => {
  const replies = await rawSocket(
    offC.pipe,
    ["{nope", JSON.stringify({ id: 7, argv: ["help", "paths"] }), "", JSON.stringify({ id: 8, argv: ["toString"] }), JSON.stringify({ id: 9, argv: ["__status"] })],
    4,
  );
  const done = replies.filter((m) => m.log === undefined);
  assert.deepEqual(done[0], { id: null, ok: false, error: "bad request: not JSON" });
  assert.deepEqual([done[1].id, done[1].ok], [7, true]);
  assert.deepEqual(done[2], { id: 8, ok: false, error: 'unknown command "toString". Try: able help' });
  assert.equal(done[3].id, 9);
  assert.equal(done[3].result.live_connected, false);
  assert.equal(done[3].result.pipe, offC.pipe, "client and daemon agree on the pipe name");
  assert.ok(done[3].result.requests >= 4);
});

test("daemon status / stop", async () => {
  const s = await offC.able(["daemon", "status"]);
  assert.equal(s.code, 0, s.err);
  assert.equal(typeof s.json.pid, "number");
  assert.equal((await offC.able(["daemon", "bogus"])).code, 1);
  assert.deepEqual((await offC.able(["daemon", "stop"])).json, { running: false });
  assert.deepEqual((await offC.able(["daemon", "status"])).json, { running: false });
  assert.match(offC.log(), /exit: stop requested/);
});

// ---- daemon with a fake Live

test("one connection is kept across requests: set then get", async () => {
  assert.equal((await fakeC.able(["set", "song.tempo", "130"])).code, 0);
  const g = await fakeC.able(["get", "song.tempo"]);
  assert.equal(g.code, 0, g.err);
  assert.equal(g.json, 130);
  const s = await fakeC.able(["daemon", "status"]);
  assert.equal(s.json.live_connected, true);
});

test("notes piped in land in Live; the clip is marked as ours", async () => {
  const notes = JSON.stringify([{ pitch: "F1", time: 0, duration: 2 }]);
  const w = await fakeC.able(["notes", "Bass", "--slot", "0", "--name", "Sub"], notes);
  assert.equal(w.code, 0, w.err);
  assert.equal(w.json.notes, 1);
  const t = await fakeC.able(["track", "Bass"]);
  assert.deepEqual(t.json.session, [{ slot: 0, name: "Sub", length: 4, ours: true }]);
  const again = await fakeC.able(["tune", "Bass", "Operator", "Filter Freq=0%"]);
  assert.deepEqual(again.json.set, { "Filter Freq": 20 });
});

test("a connection that times out is dropped, reconnected and the command retried once", async () => {
  await fakeC.able(["daemon", "stop"]);
  fs.writeFileSync(fake.p("flaky"), "");
  const g = await fakeC.able(["get", "song.tempo"]);
  assert.equal(g.code, 0, g.err);
  assert.equal(g.json, 120, "answered by the fresh connection");
  assert.equal(fs.existsSync(fake.p("flaky")), false);
  assert.equal(fakeC.log().match(/reconnecting and retrying "get"/g)?.length, 1);
  // An ordinary error is not a connection error: reported once, not retried.
  const e = await fakeC.able(["get", "song.nope"]);
  assert.equal(e.code, 1);
  assert.equal(fakeC.log().match(/reconnecting and retrying/g)?.length, 1);
});

test("journal: a write command gets a line (before its reply), a read-only one does not; log reads it back", async () => {
  const file = fake.p("out", "able-journal.jsonl");
  const lines = () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const n0 = lines().length;
  for (const ro of [["status"], ["get", "song.tempo"], ["track", "Bass"], ["help"]]) assert.equal((await fakeC.able(ro)).code, 0, ro.join(" "));
  assert.equal((await fakeC.able(["batch"], JSON.stringify([["get", "song.tempo"], ["status"]]))).code, 0);
  assert.equal(lines().length, n0, "read-only commands, and a read-only batch, are not journaled");

  assert.equal((await fakeC.able(["set", "song.tempo", "125"])).code, 0);
  let got = lines();
  assert.equal(got.length, n0 + 1);
  assert.deepEqual([got.at(-1).argv, got.at(-1).ok, got.at(-1).result], [["set", "song.tempo", "125"], true, '{"set":"song.tempo","value":125}']);
  assert.ok(!Number.isNaN(Date.parse(got.at(-1).t)));

  const bad = await fakeC.able(["tune", "Bass", "Operator", "Filtr Freq=1"]);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /closest: Filter Freq/);
  const b = await fakeC.able(["batch"], JSON.stringify([["tempo", "126"], ["get", "song.tempo"]]));
  assert.equal(b.code, 0, b.err);
  got = lines();
  assert.equal(got.length, n0 + 3);
  assert.deepEqual([got.at(-2).argv, got.at(-2).ok], [["tune", "Bass", "Operator", "Filtr Freq=1"], false]);
  assert.match(got.at(-2).error, /unknown param/);
  assert.deepEqual(got.at(-1).steps, [["tempo", "126"], ["get", "song.tempo"]], "a batch is one line with its steps");

  const log = await fakeC.able(["log", "--last", "2"]);
  assert.equal(log.code, 0, log.err);
  assert.deepEqual(log.json.map((e: any) => e.argv[0]), ["tune", "batch"]);
  assert.equal(lines().length, n0 + 3, "log itself is not journaled");
  assert.ok(!fs.existsSync(path.join(REPO, "out", "able-journal.jsonl")) || !fs.readFileSync(path.join(REPO, "out", "able-journal.jsonl"), "utf8").includes("Filtr Freq"), "the real journal was not touched");
});
