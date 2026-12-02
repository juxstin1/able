#!/usr/bin/env node
// `able` client. Plain JavaScript on purpose: no tsx, no lib/ imports, so it starts in ~80ms.
// It sends argv + cwd (+ stdin) to the daemon over a named pipe and prints the answer. All parsing
// happens in the daemon (lib/daemon.ts, lib/cli/). If no daemon is listening it starts one.
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Same formula as pipeName() in lib/daemon.ts.
const hash = crypto.createHash("sha1").update(path.resolve(ROOT).toLowerCase()).digest("hex").slice(0, 8);
const PIPE = process.platform === "win32" ? `\\\\.\\pipe\\able-${hash}` : path.join(os.tmpdir(), `able-${hash}.sock`);
const START_WAIT_MS = 6000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tryConnect = () =>
  new Promise((resolve) => {
    const s = net.connect(PIPE);
    s.once("connect", () => resolve(s));
    s.once("error", () => resolve(null)); // ENOENT / ECONNREFUSED: nothing listening
  });

function spawnDaemon() {
  // `node --import tsx`, not tsx's cli: the cli re-spawns node as a child, and on Windows a child
  // of a detached (console-less) process opens a visible console window - one per daemon start.
  if (!fs.existsSync(path.join(ROOT, "node_modules", "tsx"))) fail("cannot start the daemon: tsx not installed (run pnpm install)");
  spawn(process.execPath, ["--import", "tsx", path.join(ROOT, "lib", "daemon.ts")], { cwd: ROOT, detached: true, stdio: "ignore", windowsHide: true }).unref();
}

async function connectOrStart() {
  let s = await tryConnect();
  if (s) return s;
  spawnDaemon();
  const t0 = Date.now();
  while (Date.now() - t0 < START_WAIT_MS) {
    await sleep(30);
    if ((s = await tryConnect())) return s;
  }
  return fail(`daemon did not come up in ${START_WAIT_MS}ms; see out/able-daemon.log`);
}

function fail(msg) {
  process.stderr.write(`error: ${msg}\n`, () => process.exit(1));
  return new Promise(() => {});
}

/** Compact but readable JSON: anything that fits on one line stays on one line. */
function fmt(v, ind = 0) {
  const one = JSON.stringify(v);
  if (one === undefined) return "null";
  if (one.length + ind <= 100 || typeof v !== "object" || v === null) return one;
  const pad = " ".repeat(ind + 2);
  if (Array.isArray(v)) return `[\n${v.map((x) => pad + fmt(x, ind + 2)).join(",\n")}\n${" ".repeat(ind)}]`;
  const rows = Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${pad}${JSON.stringify(k)}: ${fmt(x, ind + 2)}`);
  return `{\n${rows.join(",\n")}\n${" ".repeat(ind)}}`;
}

/** Only commands that can take piped JSON read stdin, and only when the args do not already name a file. */
function wantsStdin(argv) {
  if (process.stdin.isTTY || process.env.ABLE_NO_STDIN) return false;
  const [cmd, a1] = argv;
  if (cmd === "batch") return true;
  if (cmd === "notes") return !argv.some((a) => /\.(json|mid|midi)$/i.test(a));
  if (cmd === "raw") return !(a1 && !a1.startsWith("--"));
  return false;
}

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    let got = false;
    // An inherited stdin that is open but silent must not hang the call: give up if nothing arrives.
    const t = setTimeout(() => (got ? 0 : done(null)), 4000);
    const done = (v) => {
      clearTimeout(t);
      process.stdin.pause();
      resolve(v);
    };
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => ((got = true), (data += c)));
    process.stdin.on("end", () => done(data));
    process.stdin.on("error", () => done(null));
  });
}

async function request(sock, argv, stdin) {
  sock.write(JSON.stringify({ id: 1, argv, cwd: process.cwd(), stdin }) + "\n");
  return new Promise((resolve) => {
    let buf = "";
    sock.setEncoding("utf8");
    sock.on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const msg = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (msg.log !== undefined) process.stderr.write(msg.log + "\n");
        else return resolve(msg);
      }
    });
    sock.on("close", () => resolve({ ok: false, error: "daemon closed the connection (see out/able-daemon.log)" }));
    sock.on("error", () => {});
  });
}

function print(msg) {
  let code = 0;
  if (!msg.ok) {
    process.stderr.write(`error: ${msg.error}\n`);
    code = 1;
  }
  const out = msg.result === undefined || (msg.result === null && !msg.ok) ? "" : (typeof msg.result === "string" ? msg.result : fmt(msg.result)) + "\n";
  process.stdout.write(out, () => process.exit(code));
}

const argv = process.argv.slice(2);
if (!argv.length) argv.push("help");

if (argv[0] === "daemon") {
  const sub = argv[1] ?? "status";
  if (!["status", "stop", "restart"].includes(sub)) await fail("usage: able daemon status|stop|restart");
  let s = await tryConnect();
  if (sub === "status" && !s) {
    process.stdout.write(`{"running": false}\n`, () => process.exit(0));
  } else {
    if (s && sub !== "status") {
      await request(s, ["__stop"], null);
      s.destroy();
      // Wait for the pipe to go away so a restart does not find the dying daemon.
      for (let i = 0; i < 100 && (s = await tryConnect()); i++) (s.destroy(), await sleep(30));
    }
    if (sub === "stop") process.stdout.write(`{"running": false}\n`, () => process.exit(0));
    else {
      s = await connectOrStart();
      print(await request(s, ["__status"], null));
    }
  }
} else {
  const stdin = wantsStdin(argv) ? await readStdin() : null;
  print(await request(await connectOrStart(), argv, stdin));
}
