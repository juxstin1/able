// Command registry for the `able` CLI. Argument parsing lives in each command, inside the daemon.
import { parseArgs } from "./args.js";
import { api } from "./api.js";
import { status, track, params, clips, inspect } from "./inspect.js";
import { get, set, tune, raw } from "./edit.js";
import { newTrack, load } from "./tracks.js";
import { gen, notes } from "./notes.js";
import { arrange } from "./arrange.js";
import { harmony } from "./harmony.js";
import { loop } from "./loop.js";
import { audition } from "./audition.js";
import { melodies } from "./melodies.js";
import { patch, patches } from "./patch.js";
import { verdict, liked } from "./taste.js";
import { fire, play, stop, tempo, levels } from "./transport.js";
import { find, tags } from "./find.js";
import { clearCmd, muteCmd, logCmd, mayWrite, openUndoStep } from "./house.js";
import type { Command } from "./types.js";

const batchCmd: Command = {
  summary: "run many commands in one request: stdin = JSON array of argv arrays",
  usage: `echo '[["tempo","124"],["track","Bass"]]' | able batch [--keep-going]\n       an element may also be {"argv": [...], "stdin": <json>} to feed a notes command`,
  async run(args, ctx) {
    const p = parseArgs(args, ["keep-going"]);
    if (!ctx.stdin?.trim()) throw new Error(this.usage);
    const list = JSON.parse(ctx.stdin) as unknown[];
    if (!Array.isArray(list)) throw new Error("batch input must be a JSON array");
    // One Ctrl+Z undoes the whole batch. Opened only when a step may write (a gen/help-only batch must
    // not need Live), skipped silently where the API has no undo steps, and always closed.
    const closeUndo = mayWrite(["batch"], ctx.stdin) ? await openUndoStep(ctx) : null;
    const out: unknown[] = [];
    try {
      for (const item of list) {
        const { argv, stdin } = Array.isArray(item) ? { argv: item as string[], stdin: null } : (item as { argv: string[]; stdin?: unknown });
        try {
          out.push(await ctx.exec(argv.map(String), stdin === undefined || stdin === null ? null : typeof stdin === "string" ? stdin : JSON.stringify(stdin)));
        } catch (e) {
          out.push({ error: (e as Error).message });
          if (!p.flags["keep-going"]) throw Object.assign(new Error(`step ${out.length - 1} ("${argv.join(" ")}") failed: ${(e as Error).message}`), { partial: out });
        }
      }
    } finally {
      await closeUndo?.();
    }
    return out;
  },
};

const GRAMMAR = `Paths (for get / set)
  path  = step ("." step)*        step = name | name[ref]
  ref   = exact name (trimmed; the invisible own-clip mark is ignored), else a 0-based index. Escape ] and \\ with a backslash.
  root  = song (optional: "track[0]" means "song.track[0]")
  song     -> track[ref] return[ref] scene[ref] master
  track    -> device[ref] slot[N] arr[ref] mixer          (arr = Arrangement clip)
  scene    -> slot[N]          slot -> clip          device -> param[ref]
  mixer    -> volume panning send[N]                      (all params)
  Read-only (inspection patch required)
  song     -> groove[ref] tuning       track -> lane[ref] -> arr[ref]
  device   -> chain[ref] returnChain[ref] pad[ref] visiblePad[ref] selector sample
  Max for Live device -> audioInput[N] audioOutput[N] midiInput[N] midiOutput[N]
  pad      -> chain[ref]               chain -> device[ref] mixer
  chain mixer -> volume panning activator send[N]
  List shallow objects with .drum_pads, .chains, .devices or .take_lanes.
  A pad index is its position in the list. Check .note for its MIDI note.
  Examples
    track[0].device[0].pad[Kick].chain[0].device[0].sample.file_path
    track[0].device[0].chain[0].mixer.volume.value
    track[0].device[0].sample.slices      track[0].lane[0].arr[0].name
  Any LAST step that is not a child is a property:
    song.tempo   track[Bass].mute   scene[2].name   track[Bass].slot[3].clip.name
    track[0].device[Operator].param[Filter Freq].value   master.device[Limiter].param[Gain].value
    track[Bass].mixer.volume.value
  A path ending on an object (track, device, param) prints its summary.
  set: param .value accepts "40%" = 40% of min..max. Other values are JSON (1, true, "x") or bare text; .name is always text.
Numbers: paths and --slot are 0-based. fire / --scene / --bar are 1-based, as in scripts/.`;

export const COMMANDS: Record<string, Command> = {
  status, track, params, find, tags, get, set, tune, "new-track": newTrack, load, notes, gen, clips, fire, play, stop, tempo, levels, batch: batchCmd, raw, clear: clearCmd, mute: muteCmd, log: logCmd,
  arrange, verdict, liked, harmony, loop, audition, melodies, patch, patches, api, inspect,
  help: {
    summary: "this list; `able help <command>`; `able help paths`",
    usage: "able help [command|paths]",
    async run(args) {
      const topic = args[0];
      if (topic === "paths") return GRAMMAR;
      if (topic) {
        const c = lookup(topic); // not COMMANDS[topic]: `able help constructor` would print Object's
        if (!c) throw new Error(`no command "${topic}"`);
        return `${c.summary}\n${c.usage}${c.help ? "\n" + c.help : ""}`;
      }
      const w = Math.max(...Object.keys(COMMANDS).map((k) => k.length));
      const lines = Object.entries(COMMANDS).map(([k, c]) => `  ${k.padEnd(w)}  ${c.summary}`);
      return [
        "able - drive Ableton Live from one fast command. Output is JSON; errors go to stderr, exit 1.",
        "",
        ...lines,
        `  ${"daemon".padEnd(w)}  daemon status | stop | restart   (the daemon starts itself on first use)`,
        "",
        GRAMMAR,
        "",
        "Live-needing commands run through one daemon holding one connection. gen/help never touch Live.",
        "Install remote-script/patch-batch.py once (then toggle AbletonJS) for one-tick batching; without it everything works, slower.",
      ].join("\n");
    },
  },
};

export const lookup = (name: string | undefined): Command | undefined => (name && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined);
