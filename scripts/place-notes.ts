// Place a hand-written note list into Arrangement, tiled to fill a range. Takes {pitch,start,
// duration,velocity} - "start" as written by hand, not the "time" the lib Note type uses.
// usage: node_modules/.bin/tsx scripts/place-notes.ts <notes.json> --track "Bass" [--start 9]
//        [--bars 32] [--phrase 4] [--instrument Operator] [--replace]
// --replace clears clips in the target range on that track first; without it, an overlap throws.
import fs from "node:fs";
import { withLive, print } from "../lib/live.js";
import { loadOnTrack } from "../lib/browser.js";
import { getOrCreateTrack } from "../lib/song.js";
import { writeMidi, type Note } from "../lib/midi.js";

const args = process.argv.slice(2);
const flag = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const FILE = args[0];
if (!FILE) throw new Error('usage: place-notes.ts <notes.json> --track "<name>"');
const TRACK = flag("track", "Bass");
const START = Number(flag("start", "9"));
const BARS = Number(flag("bars", "32"));
const INSTRUMENT = flag("instrument", "Operator");
const REPLACE = args.includes("--replace");

type Hand = { pitch: number; start: number; duration: number; velocity: number };
const hand: Hand[] = JSON.parse(fs.readFileSync(FILE, "utf8"));
if (!hand.length) throw new Error("no notes in file");
// Phrase length is inferred from the notes, rounded up to whole bars, unless given.
const span = Math.max(...hand.map((h) => h.start + h.duration));
const PHRASE = Number(flag("phrase", String(Math.ceil(span / 4))));
const reps = Math.ceil(BARS / PHRASE);

const notes: Note[] = [];
for (let i = 0; i < reps; i++)
  for (const h of hand) {
    const time = i * PHRASE * 4 + h.start;
    if (time < BARS * 4) notes.push({ pitch: h.pitch, time, duration: h.duration, velocity: h.velocity });
  }

print(
  await withLive(async (live) => {
    const bpm = (await live.song.get("tempo")) as number;
    writeMidi(`placed-${TRACK.toLowerCase().replace(/\W+/g, "-")}.mid`, notes, bpm);
    const t = await getOrCreateTrack(live, TRACK, (tr) => loadOnTrack(live, tr, "instruments", [INSTRUMENT]));
    const s0 = (START - 1) * 4, s1 = s0 + BARS * 4;
    const cleared: number[] = [];
    for (const c of await t.get("arrangement_clips")) {
      const s = (await c.get("start_time" as never)) as number;
      const e = s + ((await c.get("length" as never)) as number);
      if (s < s1 && e > s0) {
        if (!REPLACE) throw new Error(`"${TRACK}" has a clip over bars ${START}-${START + BARS - 1}; pass --replace`);
        await t.deleteClip(c as never);
        cleared.push(s / 4 + 1);
      }
    }
    const clip = await t.createMidiClip(s0, BARS * 4);
    await clip.setNotes(notes.map((n) => ({ ...n, muted: false })));
    await clip.set("name", `${TRACK.toLowerCase()}-hand-${PHRASE}bar`);
    await live.application.view.showView("Arranger");
    await live.song.set("current_song_time", s0);
    const pcs = [...new Set(notes.map((n) => n.pitch))].sort((a, b) => a - b);
    return { bpm, track: TRACK, bars: `${START}-${START + BARS - 1}`, phraseBars: PHRASE, repeats: reps,
             notes: notes.length, clipsReplacedAtBars: cleared,
             pitches: pcs.map((p) => `${["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"][p % 12]}${Math.floor(p / 12) - 2} (${p})`) };
  }),
);
