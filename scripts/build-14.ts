// A steady groove from bar 14: a full run of snare with the bass drum sitting between them, and
// hats cycling closed-closed-open. Not a build - nothing accelerates and nothing drops.
// usage: node_modules/.bin/tsx scripts/build-14.ts [--start 14] [--bars 8] [--force]
// Clears our own clips in the range on "Tough Bass" and "Long Snare" (the wrong read) and replaces our
// own clips there on "Groove 14" and "Hats". Every clip it writes carries the ownership mark. A clip in
// the range on any of those four tracks that these tools did not make (including one an older build-14
// wrote before it marked its clips) is refused before anything changes, unless --force.
import { withLive, print } from "../lib/live.js";
import { loadOnTrack } from "../lib/browser.js";
import { getOrCreateTrack, showArrangement } from "../lib/song.js";
import { padsFor } from "../lib/kits.js";
import { clearArrangementRange, replaceArrangementClip, partitionOverlap, OWN_MARK, FORCE, type Note } from "../lib/midi.js";

const args = process.argv.slice(2);
const flag = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const START_BAR = Number(flag("start", "14"));
const BARS = Number(flag("bars", "8"));
const TRACK = "Groove 14";
const HATS = "Hats";

/** Snare runs the whole way as steady 8ths, the kick sits in the gaps between snare groups, and
 *  the hats cycle closed-closed-open. No build, no roll, no acceleration - it just sits there. */
function groove(kick: number, snare: number): Note[] {
  const out: Note[] = [];
  for (let b = 0; b < BARS; b++) {
    const t = b * 4;
    // full run of snare, every 8th
    for (let e = 0; e < 8; e++)
      out.push({ pitch: snare, time: t + e * 0.5, duration: 0.2, velocity: e % 2 === 0 ? 104 : 78 });
    // bass drum in between - on 1 and 3, under the snare run
    out.push({ pitch: kick, time: t, duration: 0.3, velocity: 122 });
    out.push({ pitch: kick, time: t + 2, duration: 0.3, velocity: 118 });
  }
  return out;
}

/** closed, closed, open - a three-step cycle running over 8ths, so it walks against the 4/4. */
function hats(chat: number, ohat: number): Note[] {
  const out: Note[] = [];
  for (let e = 0; e < BARS * 8; e++) {
    const open = e % 3 === 2;
    out.push({ pitch: open ? ohat : chat, time: e * 0.5, duration: open ? 0.45 : 0.18, velocity: open ? 100 : 82 });
  }
  return out;
}

print(
  await withLive(async (live) => {
    const { pads } = padsFor("909 Core Kit.adg");
    const startBeat = (START_BAR - 1) * 4;
    const len = BARS * 4;

    // The bass synth was the wrong read - drop it out of this range so it does not fight the build.
    // A track that was never made is simply skipped.
    const all = await live.song.get("tracks");
    const named = (n: string) => all.filter((x) => x.raw.name === n);
    const drop = ["Tough Bass", "Long Snare"].flatMap(named);

    // Check every existing track before touching any (or creating ours): a foreign clip on the last one
    // must not leave the first ones already cleared. Overlap is the timeline span, start_time..end_time.
    const foreign: string[] = [];
    for (const tr of [...drop, ...named(TRACK), ...named(HATS)]) {
      const f = partitionOverlap((await tr.get("arrangement_clips")).map((c) => c.raw), startBeat, startBeat + len).foreign;
      foreign.push(...f.map((c) => `"${c.name.replace(OWN_MARK, "")}" on "${tr.raw.name}" (beats ${c.start_time}-${c.end_time})`));
    }
    if (foreign.length && !FORCE) throw new Error(`refusing to delete ${foreign.join(", ")} - not made by these tools. Nothing was changed. Pass --force to replace.`);

    const t = await getOrCreateTrack(live, TRACK, (tr) => loadOnTrack(live, tr, "drums", ["909 Core Kit.adg"]), all);
    const th = await getOrCreateTrack(live, HATS, (tr) => loadOnTrack(live, tr, "drums", ["909 Core Kit.adg"]), all);
    const cleared: Record<string, number> = {};
    for (const tr of drop) cleared[tr.raw.name] = await clearArrangementRange(tr, startBeat, len);
    for (const [tr, notes, name] of [[t, groove(pads.kick, pads.snare), "snare run + kick between"], [th, hats(pads.chat, pads.ohat), "hats c c o"]] as const) {
      await replaceArrangementClip(tr, startBeat, len, notes, name);
    }
    await showArrangement(live, startBeat); // skipped while the transport runs
    return { from: `bar ${START_BAR}`, bars: BARS, clearedOnOtherTracks: cleared, forced: FORCE ? foreign : undefined, cell: "kick 1 / fast snare 2-3 / kick 4",
             pattern: "snare on every 8th throughout, kick on 1 and 3 between them, hats closed-closed-open" };
  }),
);
