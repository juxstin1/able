// The `able` daemon: ONE long-lived process holding ONE Live connection, serving line-delimited JSON
// over a named pipe. Starts via bin/able.mjs on first use; exits after 20 idle minutes.
//   request  {id, argv, cwd, stdin?}   response  {id, ok, result?, error?}   log line  {id, log}
// Why a daemon: every standalone script pays ~0.45s of tsx start plus a fresh Live connection.
// Why it re-registers on every request: Live's Remote Script replies only to the most recently
// registered client port, and any other script (withLive) steals it. Re-announcing ours first
// costs one round trip and makes the reply come back to us again.
import net from "node:net";
import crypto from "node:crypto";
import path from "node:path";
import { appendFileSync, mkdirSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { format } from "node:util";
import { DisconnectError, TimeoutError, type Ableton } from "ableton-js";
import { connect } from "./live.js";
import { batchAvailable } from "./batch.js";
import type { Ctx } from "./cli/types.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const LOG = path.join(ROOT, "out", "able-daemon.log");
const IDLE_MS = 20 * 60_000;
const CONNECT_MS = 2500; // shorter than withLive's 5s: a Live that is not answering should fail fast
const REGISTER_MS = 2500;
const CLIENT_PORT_FILE = path.join(tmpdir(), "ableton-js-client.port");

/** Same formula as bin/able.mjs (which cannot import this file). Hash of the repo root so two checkouts get two daemons. */
export function pipeName(root: string): string {
  const h = crypto.createHash("sha1").update(path.resolve(root).toLowerCase()).digest("hex").slice(0, 8);
  return process.platform === "win32" ? `\\\\.\\pipe\\able-${h}` : path.join(tmpdir(), `able-${h}.sock`);
}

mkdirSync(path.dirname(LOG), { recursive: true });
try {
  if (statSync(LOG).size > 1_000_000) truncateSync(LOG, 0);
} catch {}
const log = (m: string) => {
  try {
    appendFileSync(LOG, `${new Date().toISOString()} [${process.pid}] ${m}\n`);
  } catch {}
};

// ---- Live connection: lazy, dropped on failure, re-registered per request.
let conn: Ableton | undefined;
const started = Date.now();
let requests = 0;

async function drop() {
  const c = conn;
  conn = undefined;
  if (c) await c.close().catch(() => {});
}

async function register(c: Ableton) {
  const port: number = (c as any).client.address().port; // ableton-js keeps its UDP socket private
  writeFileSync(CLIENT_PORT_FILE, String(port)); // for a Remote Script that (re)starts later
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      c.setProp("internal", "", "client_port", port), // the reply to this goes to the address it just set
      new Promise((_, rej) => (timer = setTimeout(() => rej(new TimeoutError(`Live did not answer in ${REGISTER_MS}ms`, {} as any)), REGISTER_MS))),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const isConnectionError = (e: unknown) => e instanceof TimeoutError || e instanceof DisconnectError;

// ---- Commands. cli/ is imported after the pipe is listening so a cold start accepts connections at once.
const cliReady = import("./cli/index.js");
const houseReady = import("./cli/house.js"); // the journal; same module instance cli/index.js loads

/**
 * Journal: one line in out/able-journal.jsonl per top-level command that may write to Live (`able log`
 * reads it). Which commands are skipped is an allowlist of read-only names (READ_ONLY in cli/house.ts),
 * so a command added later is journaled by default. Written before the reply goes out; never throws.
 */
async function journal(req: { argv: string[]; stdin?: string | null }, done: { ok: boolean; result?: unknown; error?: string }, ms: number) {
  try {
    const [cli, house] = await Promise.all([cliReady, houseReady]);
    if (!cli.lookup(req.argv[0]) || !house.mayWrite(req.argv, req.stdin ?? null)) return;
    house.appendJournal(house.journalEntry(req.argv, req.stdin ?? null, done, ms));
  } catch (e) {
    log(`journal write failed: ${(e as Error).message}`);
  }
}

interface ReqState {
  registered: boolean;
}

async function execOne(argv: string[], base: { cwd: string; stdin: string | null; log: (m: string) => void }, st: ReqState): Promise<unknown> {
  const cli = await cliReady;
  const cmd = cli.lookup(argv[0]);
  if (!cmd) throw new Error(`unknown command "${argv[0] ?? ""}". Try: able help`);
  const ctx: Ctx = {
    ...base,
    async live() {
      if (!conn) {
        conn = await connect(CONNECT_MS);
        st.registered = false;
      }
      if (!st.registered) {
        await register(conn);
        st.registered = true;
      }
      return conn;
    },
    exec: (a, stdin) => execOne(a, { ...base, stdin: stdin ?? null }, st),
  };
  try {
    return await cmd.run(argv.slice(1), ctx);
  } catch (e) {
    if (!isConnectionError(e)) throw e;
    // Live restarted, or the socket went stale. Reconnect once and retry once; a second failure is real.
    log(`connection error (${(e as Error).message}); reconnecting and retrying "${argv[0]}"`);
    await drop();
    st.registered = false;
    return await cmd.run(argv.slice(1), ctx);
  }
}

// One request at a time: commands share the Live connection and the console redirect below.
let queue: Promise<unknown> = Promise.resolve();
let idle: NodeJS.Timeout;
const bumpIdle = () => {
  clearTimeout(idle);
  idle = setTimeout(() => shutdown("idle 20 min"), IDLE_MS);
};

async function shutdown(why: string) {
  log(`exit: ${why}`);
  await drop();
  server.close();
  process.exit(0);
}

async function handle(req: { id: number; argv: string[]; cwd?: string; stdin?: string | null }, send: (o: object) => void) {
  const { id } = req;
  const emit = (m: string) => send({ id, log: m });
  const realErr = console.error;
  const realLog = console.log;
  console.error = (...a: unknown[]) => emit(format(...a)); // pushClip and friends report on stderr
  console.log = console.error;
  try {
    const [first] = req.argv;
    if (first === "__status") {
      send({ id, ok: true, result: { pid: process.pid, pipe: pipeName(ROOT), uptime_s: Math.round((Date.now() - started) / 1000), requests, live_connected: !!conn, batch_patch: batchAvailable() ? "assumed (not yet refused)" : "missing - using the slow fallback" } });
    } else if (first === "__stop") {
      send({ id, ok: true, result: { stopped: true } });
      setTimeout(() => shutdown("stop requested"), 20);
    } else {
      const t0 = Date.now();
      let result: unknown;
      try {
        result = await execOne(req.argv, { cwd: req.cwd ?? process.cwd(), stdin: req.stdin ?? null, log: emit }, { registered: false });
      } catch (e) {
        await journal(req, { ok: false, error: (e as Error).message }, Date.now() - t0);
        throw e;
      }
      await journal(req, { ok: true, result }, Date.now() - t0);
      send({ id, ok: true, result: result === undefined ? null : result });
    }
  } catch (e) {
    const err = e as Error & { partial?: unknown };
    log(`error in "${req.argv.join(" ").slice(0, 120)}": ${err.message}`);
    send({ id, ok: false, error: err.message, ...(err.partial !== undefined ? { result: err.partial } : {}) });
  } finally {
    console.error = realErr;
    console.log = realLog;
  }
}

const server = net.createServer((sock) => {
  let buf = "";
  const send = (o: object) => {
    if (!sock.destroyed) sock.write(JSON.stringify(o) + "\n");
  };
  sock.on("error", () => {});
  sock.setEncoding("utf8");
  sock.on("data", (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      let req;
      try {
        req = JSON.parse(line);
      } catch {
        send({ id: null, ok: false, error: "bad request: not JSON" });
        continue;
      }
      requests++;
      bumpIdle();
      queue = queue.then(() => handle(req, send)).then(bumpIdle);
    }
  });
});

server.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code === "EADDRINUSE") {
    log("another daemon already owns the pipe; exiting");
    process.exit(0);
  }
  log(`server error: ${e.message}`);
  process.exit(1);
});
// A stray rejection from ableton-js (late timeout on a closed socket) must not kill the daemon.
process.on("uncaughtException", (e) => log(`uncaught: ${e.stack ?? e}`));
process.on("unhandledRejection", (e) => log(`unhandled: ${e}`));

server.listen(pipeName(ROOT), () => {
  log(`listening on ${pipeName(ROOT)}`);
  bumpIdle();
});
