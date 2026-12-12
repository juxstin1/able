// Making tracks and loading devices.
import type { Ableton } from "ableton-js";
import type { Track } from "ableton-js/ns/track";
import { loadAndConfirm, ROOTS, type Root } from "../browser.js";
import { loadEntry } from "../catalog.js";
import { parseArgs, str } from "./args.js";
import { resolveTrack } from "./refs.js";
import type { Command } from "./types.js";

/** `root:Seg/Seg` (a browser path) or a catalog id (carries its own load path). Same rule as scripts/live-load.ts. */
export function parseLoad(what: string): { root: Root; segs: string[]; uri?: string } {
  if (what.includes(":")) {
    const c = what.indexOf(":"); // first ":" only; later ones belong to the path
    const r = what.slice(0, c);
    if (!(ROOTS as readonly string[]).includes(r)) throw new Error(`unknown root "${r}"; roots are ${ROOTS.join(", ")}`);
    return { root: r as Root, segs: what.slice(c + 1).split("/") };
  }
  const e = loadEntry(what) as { load?: { root: Root; path: string[]; uri?: string } };
  if (!e.load) throw new Error(`catalog entry "${what}" has no load path yet; run scripts/browser-dump.ts`);
  return { root: e.load.root, segs: e.load.path, uri: e.load.uri };
}

async function loadInto(live: Ableton, t: Track, what: string) {
  const { root, segs, uri } = parseLoad(what);
  const loaded = await loadAndConfirm(live, t, root, segs, uri);
  return { loaded, devices: (await t.get("devices")).map((d) => d.raw.name) };
}

export const newTrack: Command = {
  summary: "create a track by name (idempotent), optionally load a device onto it",
  usage: "able new-track <name> [--audio] [--load <catalog-id|root:Seg/Seg>]",
  async run(args, ctx) {
    const p = parseArgs(args, ["audio"]);
    const name = p.pos[0];
    if (!name) throw new Error(this.usage);
    const what = str(p, "load");
    if (what) parseLoad(what); // fail on a bad ref before a track exists
    const live = await ctx.live();
    const tracks = await live.song.get("tracks");
    let t = tracks.find((x) => x.raw.name === name);
    const created = !t;
    const want = p.flags.audio ? "audio" : "midi";
    if (t) {
      // Idempotent only for the same kind: handing back a MIDI track to an --audio caller (or the reverse) is a silent wrong answer.
      const have = (await t.get("has_midi_input")) ? "midi" : "audio";
      if (have !== want) throw new Error(`track "${name}" exists and is ${have === "midi" ? "MIDI" : "audio"}; ${want === "audio" ? "drop --audio" : "pass --audio"} or pick another name`);
    } else {
      // No re-read loop after creating: Live applies this a tick after it answers (see lib/song.ts ensureScenes).
      t = p.flags.audio ? await live.song.createAudioTrack(-1) : await live.song.createMidiTrack(-1);
      await t.set("name", name);
    }
    const out: Record<string, unknown> = { track: name, index: created ? tracks.length : tracks.indexOf(t), created, type: want };
    // An existing track that already has devices is left alone; a first load that failed halfway leaves an empty track and gets retried.
    if (what && (created || (await t.get("devices")).length === 0)) Object.assign(out, await loadInto(live, t, what));
    else if (what) out.note = "track already has devices; use `able load` to add another";
    return out;
  },
};

export const load: Command = {
  summary: "load a catalog device or browser preset onto a track",
  usage: "able load <catalog-id|root:Seg/Seg> --track <ref>",
  async run(args, ctx) {
    const p = parseArgs(args);
    const ref = str(p, "track");
    if (!p.pos[0] || !ref) throw new Error(this.usage);
    parseLoad(p.pos[0]);
    const live = await ctx.live();
    const { track, name } = await resolveTrack(live, ref);
    return { track: name, ...(await loadInto(live, track, p.pos[0])) };
  },
};
