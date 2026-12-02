import { Ableton } from "ableton-js";
import { existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SERVER_PORT_FILE = join(tmpdir(), "ableton-js-server.port");
const CONNECT_MS = 5000;

/**
 * Open a connection to Live and return it; the caller closes it. Live must have the AbletonJS
 * control surface enabled. withLive wraps this for one-shot scripts; the `able` daemon keeps one
 * open for its whole life. `connectMs` shortens the wait for a Live that is not answering.
 */
export async function connect(connectMs = CONNECT_MS): Promise<Ableton> {
  // ableton-js start() waits FOREVER for the server port file before its own timeout even
  // arms - so a dead Remote Script hangs every call silently. Fail fast instead.
  if (!existsSync(SERVER_PORT_FILE)) {
    throw new Error(
      `AbletonJS is not running in Live (no ${SERVER_PORT_FILE}). ` +
        "Preferences > Link, Tempo & MIDI: toggle the AbletonJS control surface off/on.",
    );
  }
  // Default 2000ms command timeout is too tight for loading heavy devices (Drum Racks,
  // sampled instruments) back-to-back - each browser.load_item can take several seconds.
  const live = new Ableton({ logger: undefined, commandTimeoutMs: 10000 });
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      live.start(), // no arg: start(ms) leaves its own timer running even on success
      new Promise((_, rej) => {
        timer = setTimeout(() => {
          // The port file outlives Live. If Live restarted and AbletonJS has not started, the file is
          // stale and nothing answers - say so rather than leaving a bare timeout.
          const since = statSync(SERVER_PORT_FILE).mtime.toLocaleTimeString();
          rej(new Error(`No answer from Live in ${connectMs}ms. AbletonJS last started at ${since} - if Live restarted since, toggle the AbletonJS control surface off/on.`));
        }, connectMs);
      }),
    ]);
  } catch (e) {
    await live.close();
    throw e;
  } finally {
    clearTimeout(timer);
  }
  return live;
}

/** Open a connection, run fn, always close. */
export async function withLive<T>(fn: (live: Ableton) => Promise<T>): Promise<T> {
  const live = await connect();
  try {
    return await fn(live);
  } finally {
    await live.close();
  }
}

/** Find a track by exact name, 0-based index, or "master". */
export async function track(live: Ableton, ref: string | number) {
  if (ref === "master") return live.song.get("master_track");
  const tracks = await live.song.get("tracks");
  if (typeof ref === "number") {
    if (!tracks[ref]) throw new Error(`no track ${ref} (set has ${tracks.length})`);
    return tracks[ref];
  }
  // raw.name arrives with the track list - no extra round trip per track.
  const t = tracks.find((x) => x.raw.name === ref);
  if (t) return t;
  throw new Error(`no track "${ref}"`);
}

export const print = (x: unknown) => console.log(JSON.stringify(x, null, 2));
