// Housekeeping: clear our own clips, mute tracks, and the journal of what the CLI did to the set.
//   clear  removes only clips the tools made (OWN_MARK, lib/midi.ts) unless --force; foreign clips are
//          skipped and listed, never silently kept or silently deleted.
//   mute   mutes / unmutes by name or index and returns every target's before/after state.
//   log    reads out/able-journal.jsonl, which the daemon appends one line to per command that may
//          write to Live. READ_ONLY below is the allowlist of commands that are NOT journaled; anything
//          else (including commands added later) is journaled by default, and wrapped in an undo step
//          when it runs inside `batch`.
import fs from "node:fs";
import path from "node:path";
import { OUT } from "../paths.js";
import { clearArrangementRange, isOurClip, partitionOverlap } from "../midi.js";
import { batch, getOp, getProps, results, setOp } from "../batch.js";
import { parseArgs, num } from "./args.js";
import { pick, resolveTrack, visible } from "./refs.js";
import type { Command, Ctx } from "./types.js";

// ---- journal

export const JOURNAL = path.join(OUT, "able-journal.jsonl");
const JOURNAL_MAX = 2_000_000; // bytes; past this the file rolls over to able-journal.1.jsonl

/** Commands that never write to Live. Not journaled, and never open an undo step in `batch`. */
export const READ_ONLY: ReadonlySet<string> = new Set(["status", "track", "params", "find", "tags", "get", "clips", "help", "gen", "levels", "liked", "verdict", "harmony", "log", "daemon", "melodies", "patches", "api", "inspect"]);
/** Read-only commands that write to Live when given one of these flags (`patches --check-live` loads devices on lab tracks). */
const WRITES_WITH: Readonly<Record<string, string>> = { patches: "--check-live" };

/** The argv lists inside a `batch` request's stdin ({argv, stdin} items included), or null if it does not parse. */
export function batchSteps(stdin: string | null): { argv: string[]; stdin: string | null }[] | null {
  try {
    const list = JSON.parse(stdin ?? "") as unknown;
    if (!Array.isArray(list)) return null;
    return list.map((item: any) => {
      const argv = Array.isArray(item) ? item : item?.argv;
      if (!Array.isArray(argv)) throw new Error("bad step");
      const s = Array.isArray(item) || item.stdin == null ? null : typeof item.stdin === "string" ? item.stdin : JSON.stringify(item.stdin);
      return { argv: argv.map(String), stdin: s };
    });
  } catch {
    return null;
  }
}

/** May this request write to Live? A batch writes if any step does; one that does not parse counts as writing. */
export function mayWrite(argv: string[], stdin: string | null): boolean {
  if (argv[0] !== "batch") {
    const flag = Object.hasOwn(WRITES_WITH, argv[0]) ? WRITES_WITH[argv[0]] : undefined;
    if (flag && argv.slice(1).some((a) => a === flag || a.startsWith(`${flag}=`))) return true;
    return !READ_ONLY.has(argv[0]);
  }
  const steps = batchSteps(stdin);
  return steps === null || steps.some((s) => mayWrite(s.argv, s.stdin));
}

const short = (x: unknown, n: number) => {
  const s = typeof x === "string" ? x : (JSON.stringify(x) ?? "null");
  return s.length > n ? s.slice(0, n - 3) + "..." : s;
};

export interface JournalEntry {
  t: string; // ISO time the command finished
  argv: string[];
  ok: boolean;
  ms: number;
  result?: string; // JSON of the result, cut to 200 chars
  error?: string;
  steps?: string[][]; // batch only: each step's argv
}

export function journalEntry(argv: string[], stdin: string | null, done: { ok: boolean; result?: unknown; error?: string }, ms: number): JournalEntry {
  // Cap each argument: `raw` ops or a long batch would otherwise write lines of hundreds of KB.
  const e: JournalEntry = { t: new Date().toISOString(), argv: argv.map((a) => short(a, 200)), ok: done.ok, ms };
  if (argv[0] === "batch") {
    const steps = batchSteps(stdin);
    if (steps) e.steps = steps.slice(0, 50).map((s) => s.argv.map((a) => short(a, 200)));
  }
  if (done.ok) e.result = short(done.result ?? null, 200);
  else e.error = short(done.error ?? "", 300);
  return e;
}

/** Append one line. Synchronous on purpose: the line is on disk before the reply leaves the daemon. */
export function appendJournal(e: JournalEntry, file = JOURNAL) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    if (fs.statSync(file).size > JOURNAL_MAX) fs.renameSync(file, file.replace(/\.jsonl$/, ".1.jsonl"));
  } catch {}
  fs.appendFileSync(file, JSON.stringify(e) + "\n");
}

// ---- undo step (for batch)

/**
 * Open one Live undo step so a whole batch is one Ctrl+Z. Returns the closer, or null when the
 * connection has no undo steps (or Live cannot be reached - the steps then report that themselves).
 * Never throws. The closer never throws either and waits at most 3s, so it is safe in a finally.
 */
export async function openUndoStep(ctx: Ctx): Promise<(() => Promise<void>) | null> {
  let song: any;
  try {
    song = (await ctx.live()).song;
    if (typeof song?.beginUndoStep !== "function" || typeof song?.endUndoStep !== "function") return null;
    await song.beginUndoStep();
  } catch {
    return null;
  }
  return async () => {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([song.endUndoStep(), new Promise((_, rej) => (timer = setTimeout(() => rej(new Error("no answer in 3s")), 3000)))]);
    } catch (e) {
      ctx.log(`batch: could not close the undo step (${(e as Error).message})`);
    } finally {
      clearTimeout(timer);
    }
  };
}

export const logCmd: Command = {
  summary: "what the CLI just did to the set: the last N commands that wrote to Live (out/able-journal.jsonl)",
  usage: "able log [--last 10]",
  help: "One entry per command that may write to Live: {t, argv, ok, ms, result|error, steps (batch)}. Read-only commands (status, get, track...) are not logged. Oldest first.",
  async run(args) {
    const p = parseArgs(args);
    if (p.pos.length) throw new Error(this.usage);
    const n = num(p, "last", 10)!;
    if (!Number.isInteger(n) || n < 1) throw new Error(`--last must be a whole number >= 1, got ${n}`);
    if (!fs.existsSync(JOURNAL)) return [];
    const lines = fs.readFileSync(JOURNAL, "utf8").split("\n").filter((l) => l.trim());
    return lines.slice(-n).map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return { unreadable: l.slice(0, 200) };
      }
    });
  },
};

// ---- clear

interface Raw {
  id: string;
  name: string;
  start_time: number;
  end_time: number;
}
const arrRow = (c: Raw) => ({ where: "arrangement", name: visible(c.name), bar: c.start_time / 4 + 1, start: c.start_time, end: c.end_time });

export const clearCmd: Command = {
  summary: "delete our own clips on a track (an Arrangement bar range, a Session slot, or all of them); foreign clips are skipped unless --force",
  usage: "able clear <track> (--bar B [--bars N] | --slot N | --all-own) [--force]",
  help: [
    "--bar is 1-based, --bars defaults to 1: every Arrangement clip overlapping that range is deleted whole.",
    "--slot is the 0-based Session slot. --all-own: every clip of ours on the track, Arrangement and Session.",
    "Without --force only clips the tools made (OWN_MARK) go; the rest are listed under skipped_foreign.",
  ].join("\n"),
  async run(args, ctx) {
    const p = parseArgs(args, ["all-own", "force"]);
    const modes = ["bar", "slot", "all-own"].filter((m) => p.flags[m] !== undefined);
    if (p.pos.length !== 1 || modes.length !== 1 || (p.flags.bars !== undefined && p.flags.bar === undefined)) throw new Error(this.usage);
    const force = p.flags.force === true;
    const allOwn = p.flags["all-own"] === true;
    if (allOwn && force) throw new Error("--all-own only ever removes our own clips; --force does not apply (use --bar/--slot with --force)");
    const bar = num(p, "bar");
    const bars = num(p, "bars", 1)!;
    const slot = num(p, "slot");
    if (bar !== undefined && (!Number.isInteger(bar) || bar < 1)) throw new Error(`--bar is 1-based, got ${bar}`);
    if (!(bars > 0)) throw new Error(`--bars must be > 0, got ${bars}`);
    if (slot !== undefined && (!Number.isInteger(slot) || slot < 0)) throw new Error(`--slot is a 0-based index, got ${slot}`);

    const live = await ctx.live();
    const { track, index, name } = await resolveTrack(live, p.pos[0]);
    if (index < 0) throw new Error("the master track has no clips to clear");
    const removed: object[] = [];
    const skipped: object[] = [];

    if (bar !== undefined || allOwn) {
      const start = bar !== undefined ? (bar - 1) * 4 : 0;
      const len = bar !== undefined ? bars * 4 : Infinity;
      const { ours, foreign } = partitionOverlap((await track.get("arrangement_clips")).map((c) => c.raw as unknown as Raw), start, start + len);
      // The ownership-checked helper does the deleting; the partition above is only for the report.
      await clearArrangementRange(track, start, len, { force, skipForeign: true });
      removed.push(...(force ? [...ours, ...foreign] : ours).map(arrRow));
      if (!force) skipped.push(...foreign.map(arrRow));
    }

    if (slot !== undefined || allOwn) {
      const slots = await track.get("clip_slots");
      if (slot !== undefined && slot >= slots.length) throw new Error(`"${name}" has no slot ${slot} (there are ${slots.length}, indexes 0-${slots.length - 1})`);
      const full = (slot !== undefined ? [slot] : slots.map((_, i) => i)).filter((i) => slots[i].raw.has_clip);
      const ops = full.map((i) => getOp("clip_slot", slots[i].raw.id, "clip"));
      const clips = results(ops, await batch(live, ops)) as Raw[];
      for (const [k, i] of full.entries()) {
        const row = { where: "session", slot: i, scene: i + 1, name: visible(clips[k].name) };
        if (isOurClip(clips[k].name) || force) {
          await slots[i].deleteClip();
          removed.push(row);
        } else skipped.push(row);
      }
    }

    return {
      track: name,
      removed,
      skipped_foreign: skipped,
      ...(skipped.length ? { note: "skipped clips were not made by these tools; pass --force (with --bar/--slot) to delete them too" } : {}),
    };
  },
};

// ---- mute

export const muteCmd: Command = {
  summary: "mute tracks by name or index (--except: every OTHER track; --off: unmute); returns before/after",
  usage: "able mute <ref> [<ref>...] [--except] [--off]",
  help: "Refs are exact track names or 0-based indexes. Every target is listed with its before/after mute state, so the change can be undone by hand.",
  async run(args, ctx) {
    const p = parseArgs(args, ["except", "off"]);
    if (!p.pos.length) throw new Error(this.usage);
    if (p.pos.some((r) => r.trim() === "master")) throw new Error("the master track has no mute");
    const live = await ctx.live();
    const tracks = await live.song.get("tracks");
    // Resolve every ref before changing anything: one typo must not leave half the set muted.
    const named = new Set(p.pos.map((r) => pick(tracks, r, (t) => t.raw.name, "track").index));
    const targets = tracks.map((t, i) => ({ t, i })).filter(({ i }) => named.has(i) !== (p.flags.except === true));
    const value = p.flags.off !== true;
    const before = (await getProps(live, targets.map(({ t }) => ({ ns: "track", nsid: t.raw.id, prop: "mute" })))) as boolean[];
    const res = await batch(live, targets.map(({ t }) => setOp("track", t.raw.id, "mute", value)));
    const rows = targets.map(({ t, i }, k) => {
      const r = res[k];
      return { i, name: t.raw.name, before: !!before[k], after: r.ok ? value : !!before[k], ...(r.ok ? {} : { error: r.error }) };
    });
    return { mute: value, changed: rows.filter((r) => r.before !== r.after).length, tracks: rows };
  },
};
