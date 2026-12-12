// A four-on-the-floor buildup that enters with the kick alone and adds a layer every two bars.
// usage: node_modules/.bin/tsx scripts/four-floor-build.ts [--start 9] [--bars 8]
//        [--kit "Garage Kit.adg"] [--track "4OTF Build"] [--force]
// Never sets the tempo - drums.ts/section.ts retempo the set to their style's bpm, which would drag
// this set off 132. Creates its own track. A clip of ours (ownership mark) overlapping the range is
// replaced; one these tools did not make is refused, before any clip is touched, unless --force. The
// written clip carries the mark.
import { withLive, print } from "../lib/live.js";
import { loadOnTrack } from "../lib/browser.js";
import { getOrCreateTrack, showArrangement } from "../lib/song.js";
import { padsFor } from "../lib/kits.js";
import { straightHats } from "../lib/patterns.js";
import { writeMidi, humanise, partitionOverlap, replaceArrangementClip, FORCE, type Note } from "../lib/midi.js";

const args = process.argv.slice(2);
const flag = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const START = Number(flag("start", "9"));
const BARS = Number(flag("bars", "8"));
const KIT = flag("kit", "Garage Kit.adg");
const TRACK = flag("track", "4OTF Build");

const { pads, missing, file } = padsFor(KIT);
const hit = (pitch: number, time: number, velocity: number, duration = 0.24): Note => ({ pitch, time, duration, velocity });

// Density rises every two bars: kick alone, then offbeat opens, then the backbeat clap, then 16ths.
// The kick is four-on-the-floor throughout - that is the thing that has to be established first.
const stages = [
  { after: 0, add: "kick only" },
  { after: 2, add: "+ offbeat open hats" },
  { after: 4, add: "+ clap on 2 and 4" },
  { after: 6, add: "+ closed 16ths, ghost velocities" },
];
let notes: Note[] = [];
for (let bar = 0; bar < BARS; bar++) {
  const b = bar * 4;
  const stage = stages.filter((s) => bar >= s.after).length; // 1..4
  for (let i = 0; i < 4; i++) notes.push(hit(pads.kick, b + i, stage >= 4 ? 122 : 118, 0.3));
  if (stage >= 2) for (let i = 0; i < 4; i++) notes.push(hit(pads.ohat, b + i + 0.5, 88, 0.4));
  if (stage >= 3) notes.push(hit(pads.clap, b + 1, 104), hit(pads.clap, b + 3, 106));
  if (stage >= 4) {
    notes = notes.concat(
      straightHats({ bars: 1, pads, base: 16, swingAmt: 0.54, accent: 100, ghost: 58 }).map((n) => ({ ...n, time: n.time + b })),
    );
  }
}
notes = humanise(notes, 4, 0.006);

print(
  await withLive(async (live) => {
    const bpm = (await live.song.get("tempo")) as number; // read, never write
    writeMidi(`four-floor-build-${START}.mid`, notes, bpm);
    const t = await getOrCreateTrack(live, TRACK, (tr) => loadOnTrack(live, tr, "drums", [KIT]));
    const startBeat = (START - 1) * 4;
    // Overlap on the timeline span (start_time..end_time), not `length` (the loop length). Only for the
    // report: replaceArrangementClip does the ownership check and the deleting.
    const { ours, foreign } = partitionOverlap((await t.get("arrangement_clips")).map((c) => c.raw), startBeat, startBeat + BARS * 4);
    await replaceArrangementClip(t, startBeat, BARS * 4, notes, `4otf-build-${START}`);
    await showArrangement(live, startBeat); // skipped while the transport runs
    return {
      bpm, track: TRACK, kit: KIT, kitFile: file, padsMissingByName: missing,
      bars: `${START}-${START + BARS - 1}`, notes: notes.length, replacedClips: ours.length + (FORCE ? foreign.length : 0),
      layers: stages.map((s, i) => ({ bars: `${START + s.after}-${START + s.after + 1}`, now: stages.slice(0, i + 1).map((x) => x.add).join(" ") })),
    };
  }),
);
