// Offbeat 8th bassline - plays between four-on-the-floor kicks, never on them.
// usage: node_modules/.bin/tsx scripts/offbeat-bass.ts [--start 9] [--bars 32] [--root F1]
//        [--prog "0,-4,3,-2"] [--track "Bass"]
// Sets no tempo. Offbeat placement means it already rests where the kick lands, so it needs no
// sidechain - the Audio From chooser is not exposed to the API anyway.
import { withLive, print } from "../lib/live.js";
import { loadOnTrack } from "../lib/browser.js";
import { getOrCreateTrack, setParams } from "../lib/song.js";
import { writeMidi, pitch, humanise, type Note } from "../lib/midi.js";
import { OP_PULSE } from "../lib/styles.js";

const args = process.argv.slice(2);
const flag = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const START = Number(flag("start", "9"));
const BARS = Number(flag("bars", "32"));
const ROOT = flag("root", "F1");
const TRACK = flag("track", "Bass");
// Semitone offset per bar, 4-bar cycle. Default is i - VI - III - VII in F minor: F Db Ab Eb.
const PROG = flag("prog", "0,-4,3,-2").split(",").map(Number);

const r = pitch(ROOT);
let notes: Note[] = [];
for (let bar = 0; bar < BARS; bar++) {
  const b = bar * 4;
  const p = r + PROG[bar % PROG.length];
  // Offbeats only: the 8ths at 1.5, 2.5, 3.5, 4.5 - the gaps between four-on-the-floor kicks.
  for (const off of [0.5, 1.5, 2.5, 3.5]) notes.push({ pitch: p, time: b + off, duration: 0.42, velocity: off === 0.5 ? 108 : 100 });
  // Octave lift on the last offbeat of each 4-bar phrase, so the cycle turns over instead of looping flat.
  if (bar % 4 === 3) notes[notes.length - 1] = { ...notes[notes.length - 1], pitch: p + 12, velocity: 104 };
}
notes = humanise(notes, 4, 0.004);

print(
  await withLive(async (live) => {
    const bpm = (await live.song.get("tempo")) as number;
    writeMidi(`offbeat-bass-${START}.mid`, notes, bpm);
    const t = await getOrCreateTrack(live, TRACK, (tr) => loadOnTrack(live, tr, "instruments", ["Operator"]));
    const s0 = (START - 1) * 4, s1 = s0 + BARS * 4;
    for (const c of await t.get("arrangement_clips")) {
      const s = (await c.get("start_time" as never)) as number;
      const e = s + ((await c.get("length" as never)) as number);
      if (s < s1 && e > s0) throw new Error(`"${TRACK}" already has a clip over bars ${START}-${START + BARS - 1}`);
    }
    const clip = await t.createMidiClip(s0, BARS * 4);
    await clip.setNotes(notes.map((n) => ({ pitch: n.pitch, time: n.time, duration: n.duration, velocity: n.velocity, muted: false })));
    await clip.set("name", `offbeat-bass-${ROOT}`);
    const miss = await setParams(t, "Operator", OP_PULSE);
    await live.application.view.showView("Arranger");
    await live.song.set("current_song_time", s0);
    return { bpm, track: TRACK, root: ROOT, bars: `${START}-${START + BARS - 1}`, notes: notes.length,
             rootsPerBar: PROG.map((s) => s === 0 ? "F" : s === -4 ? "Db" : s === 3 ? "Ab" : "Eb").join(" "),
             unsetParams: miss };
  }),
);
