import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { Ableton, server } from "./helpers/connection.js";

// Constrain dependency substitution to this one import in this test process.
const fixture = new URL("./helpers/connection.ts", import.meta.url).href;
const target = new URL("../lib/live.ts", import.meta.url).href;
const replaced = new Set<string>();
const hook = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL === target && (name === "ableton-js" || name === "node:fs")) {
      replaced.add(name);
      return { shortCircuit: true, url: fixture };
    }
    return next(name, context);
  },
});
const api = await import("../lib/live.js").finally(() => hook.deregister());
assert.deepEqual(replaced, new Set(["ableton-js", "node:fs"]), "both dependencies must be fake before any call");

test.beforeEach(() => {
  server.present = true;
  server.events = [];
  server.start = async () => {};
});

test("a missing server port fails before constructing a client", async () => {
  server.present = false;
  await assert.rejects(api.connect(), /AbletonJS is not running.*ableton-js-server.port/);
  assert.deepEqual(server.events, []);
});

test("a rejected startup closes the partial connection and preserves the original error", async () => {
  const failure = new Error("startup refused");
  server.start = async () => { throw failure; };
  await assert.rejects(api.connect(), failure);
  assert.deepEqual(server.events, ["create", "start", "close"]);
});

test("a stale port reports its last startup time and closes the unanswered connection", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  server.start = () => new Promise(() => {});
  const timeout = assert.rejects(api.connect(200), /No answer from Live in 200ms.*mock startup/);
  t.mock.timers.tick(199);
  assert.deepEqual(server.events, ["create", "start"]);
  t.mock.timers.tick(1);
  await timeout;
  assert.deepEqual(server.events, ["create", "start", "close"]);
});

test("withLive returns the callback result and closes once after the callback", async () => {
  const result = await api.withLive(async (client) => {
    assert.ok(client instanceof Ableton);
    server.events.push("use");
    return 42;
  });
  assert.equal(result, 42);
  assert.deepEqual(server.events, ["create", "start", "use", "close"]);
});

test("withLive closes when the callback fails", async () => {
  const failure = new Error("command failed");
  await assert.rejects(api.withLive(async () => { throw failure; }), failure);
  assert.deepEqual(server.events, ["create", "start", "close"]);
});
