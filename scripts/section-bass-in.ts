// Bass enters and the chords step out - the "just drums and bass" section.
// usage: node_modules/.bin/tsx scripts/section-bass-in.ts [--from 9] [--bars 8] [--root E]
//        [--style rolling] [--chords Chords] [--force]
// Chord clips in the range are MUTED, never deleted, so an unfinished audition survives. Only chord
// clips these tools made (ownership mark) are muted; any other is left alone and listed under
// chordClipsLeftAlone, unless --force.
// On "UKG Bass" a clip of ours overlapping the range is replaced; one these tools did not make is
// refused, before any clip is touched, unless --force. The written clip carries the mark.
import { withLive, print } from "../lib/live.js";
import { loadAndConfirm } from "../lib/browser.js";
import { getOrCreateTrack, setParams, showArrangement } from "../lib/song.js";
import { bassline } from "../lib/patterns.js";
import { writeMidi, isOurClip, partitionOverlap, replaceArrangementClip, OWN_MARK, FORCE } from "../lib/midi.js";
import { OP_808 } from "../lib/styles.js";

const args = process.argv.slice(2);
const flag = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const FROM = Number(flag("from", "9"));
const BARS = Number(flag("bars", "8"));
const R = flag("root", "E");
const STYLE = flag("style", "rolling") as "rolling" | "ukg" | "fullclip" | "pulse";
const CHORDS = flag("chords", "Chords");
const startBeat = (FROM - 1) * 4;
const endBeat = startBeat + BARS * 4;

print(
  await withLive(async (live) => {
    const bpm = (await live.song.get("tempo")) as number;
    const notes = bassline({ bars: BARS, root: `${R}1`, style: STYLE });
    writeMidi(`bass-in-${FROM}.mid`, notes, bpm);

    // loadAndConfirm, not loadOnTrack: setParams below throws "no device" if the load is still landing.
    const t = await getOrCreateTrack(live, "UKG Bass", (tr) => loadAndConfirm(live, tr, "instruments", ["Operator"]));
    // Overlap on the timeline span (start_time..end_time), not `length` (the loop length). Only for the
    // report: replaceArrangementClip does the ownership check and the deleting.
    const { ours, foreign } = partitionOverlap((await t.get("arrangement_clips")).map((c) => c.raw), startBeat, endBeat);
    await replaceArrangementClip(t, startBeat, BARS * 4, notes, `bass-${STYLE}-${R}min`);
    await setParams(t, "Operator", OP_808);

    // Chords out for the section - muted so the audition blocks are recoverable. Ours only, unless --force.
    const silenced: string[] = [];
    const leftAlone: string[] = [];
    for (const ch of (await live.song.get("tracks")).filter((x) => x.raw.name === CHORDS)) {
      for (const c of await ch.get("arrangement_clips")) {
        const { name, start_time: s, end_time: e } = c.raw;
        if (!(s < endBeat && e > startBeat)) continue;
        const label = `${name.replace(OWN_MARK, "")} (bar ${s / 4 + 1})`;
        if (!isOurClip(name) && !FORCE) {
          leftAlone.push(label);
          continue;
        }
        await c.set("muted" as never, true as never);
        silenced.push(label);
      }
    }

    await showArrangement(live, startBeat); // skipped while the transport runs
    return { section: `bars ${FROM}-${FROM + BARS - 1}`, atSeconds: +(startBeat / (bpm / 60)).toFixed(1),
             bass: { style: STYLE, root: `${R}1`, notes: notes.length, replacedClips: ours.length + (FORCE ? foreign.length : 0) },
             chordClipsMuted: silenced,
             ...(leftAlone.length ? { chordClipsLeftAlone: leftAlone, note: "not made by these tools, so not muted - pass --force to mute them too" } : {}) };
  }),
);
