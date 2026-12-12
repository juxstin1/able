// Layering lesson: bass, chords and pad over one E minor progression (Em - C - G - D, a bar each,
// 135), built up a layer per scene so each one can be heard arriving. Scene 4 is the deliberately
// muddy version - chords and pad both long, root position, same octave as each other, on their own
// unfiltered tracks - to compare against scene 3.
// usage: node_modules/.bin/tsx scripts/layer-lesson.ts
// Appends 4 new scenes after the existing ones and creates "LL ..." tracks (reused if present).
// Touches nothing else. The pad's sidechain source has to be picked by hand (see CLAUDE.md).
import { withLive, print } from "../lib/live.js";
import { loadOnTrack } from "../lib/browser.js";
import { pushClip, pitch, type Note } from "../lib/midi.js";
import { getOrCreateTrack, setParams, ensureScenes } from "../lib/song.js";
import { padsFor } from "../lib/kits.js";
import { OP_808 } from "../lib/styles.js";

const BPM = 135;
const BEATS = 16;
const KIT = "909 Core Kit.adg";

// One row per chord: bass root, the close voicing (G3 held through three chords), and the muddy
// root-position block a beginner reaches for, root doubled an octave down.
const PROG = [
  { name: "Em", bass: "E1", close: ["G3", "B3", "E4"], mud: ["E2", "E3", "G3", "B3"] },
  { name: "C", bass: "C1", close: ["G3", "C4", "E4"], mud: ["C2", "C3", "E3", "G3"] },
  { name: "G", bass: "G1", close: ["G3", "B3", "D4"], mud: ["G2", "G3", "B3", "D4"] },
  { name: "D", bass: "D1", close: ["F#3", "A3", "D4"], mud: ["D2", "D3", "F#3", "A3"] },
];
const n = (p: string, time: number, duration: number, velocity: number): Note => ({ pitch: pitch(p), time, duration, velocity });

/** Offbeats, resting where the kick lands, and the next root pushed a 16th early into the bar line. */
function bass(): Note[] {
  return PROG.flatMap((c, i) => {
    const t = i * 4, next = PROG[(i + 1) % PROG.length].bass;
    return [n(c.bass, t + 0.5, 0.35, 110), n(c.bass, t + 1.5, 0.35, 100), n(c.bass, t + 2.5, 0.35, 104), n(next, t + 3.75, 0.6, 112)];
  });
}
/** Short stabs on 1, the a-of-2 and 3 - onsets chosen to never coincide with a bass note. */
const chords = (): Note[] => PROG.flatMap((c, i) => [0, 1.75, 3].flatMap((b) => c.close.map((p) => n(p, i * 4 + b, 0.3, 96))));
/** E4 + B4 pedal under all four bars: fits Em, Cmaj7, G6 and D6/9 without changing a note. */
const pad = (): Note[] => [n("E4", 0, BEATS, 70), n("B4", 0, BEATS, 66)];
const mudChords = (): Note[] => PROG.flatMap((c, i) => c.mud.map((p) => n(p, i * 4, 4, 100)));
const mudPad = (): Note[] => PROG.flatMap((c, i) => c.mud.slice(1).map((p) => n(p, i * 4, 4.2, 100)));

function drums(): Note[] {
  const { pads } = padsFor(KIT);
  const out: Note[] = [];
  for (let b = 0; b < BEATS; b++) {
    out.push({ pitch: pads.kick, time: b, duration: 0.25, velocity: 112 });
    out.push({ pitch: pads.chat, time: b + 0.5, duration: 0.2, velocity: 84 });
    if (b % 2 === 1) out.push({ pitch: pads.clap, time: b, duration: 0.25, velocity: 100 });
  }
  return out;
}

const hz = (f: number) => Math.log(f / 10) / Math.log(2200);
const fader = (db: number) => Math.min(1, 0.85 * 10 ** (db / 40));
const highPass = (f: number) => ({ "1 Filter On A": 1, "1 Filter Type A": 1, "1 Frequency A": hz(f) });
const SLOW_PAD = { "Unison Amount": 0.32, "Amp Attack": 0.42, "Amp Sustain": 0.88, "Amp Release": 0.62, Volume: 0.5 };
const SUB = { ...OP_808, "Ae Decay": 0.5, "Ae Release": 0.15, "Pe On": 0, "Glide On": 0 }; // sine, no pitch drop

type Spec = { name: string; inst: [any, string[]]; params?: [string, Record<string, number>][]; fx?: string[]; db: number };
const TRACKS: Spec[] = [
  { name: "LL Drums", inst: ["drums", [KIT]], db: -3 },
  { name: "LL Bass", inst: ["instruments", ["Operator"]], params: [["Operator", SUB]], db: -2 },
  { name: "LL Chords", inst: ["instruments", ["Electric"]], fx: ["EQ Eight"], params: [["EQ Eight", highPass(200)]], db: -4 },
  { name: "LL Pad", inst: ["instruments", ["Wavetable"]], fx: ["EQ Eight"], params: [["Wavetable", SLOW_PAD], ["EQ Eight", highPass(300)]], db: -18 },
  // Same instruments, no high-pass and full level: the mistake, isolated so it can be muted.
  { name: "LL Mud Chords", inst: ["instruments", ["Electric"]], db: -4 },
  { name: "LL Mud Pad", inst: ["instruments", ["Wavetable"]], params: [["Wavetable", { ...SLOW_PAD, "Amp Attack": 0.1 }]], db: -4 },
];

const SCENES: { name: string; parts: Record<string, () => Note[]> }[] = [
  { name: "LL 1 - drums + bass", parts: { "LL Drums": drums, "LL Bass": bass } },
  { name: "LL 2 - + chord stabs (G3-E4)", parts: { "LL Drums": drums, "LL Bass": bass, "LL Chords": chords } },
  { name: "LL 3 - + pad (E4+B4 pedal)", parts: { "LL Drums": drums, "LL Bass": bass, "LL Chords": chords, "LL Pad": pad } },
  { name: "LL 4 - MUD: long chords + pad, same octave", parts: { "LL Drums": drums, "LL Bass": bass, "LL Mud Chords": mudChords, "LL Mud Pad": mudPad } },
];

print(await withLive(async (live) => {
  const first = (await live.song.get("scenes")).length;
  const scenes = await ensureScenes(live, first + SCENES.length);
  const tracks: Record<string, any> = {};
  const missing: Record<string, string[]> = {};
  for (const s of TRACKS) {
    tracks[s.name] = await getOrCreateTrack(live, s.name, async (t) => {
      await loadOnTrack(live, t, s.inst[0], s.inst[1]);
      for (const d of s.fx ?? []) await loadOnTrack(live, t, "audio_effects", [d]);
      for (const [dev, vals] of s.params ?? []) missing[`${s.name}/${dev}`] = await setParams(t, dev, vals);
      await (await (await t.get("mixer_device")).get("volume")).set("value", fader(s.db));
    });
  }
  const built: string[] = [];
  for (let i = 0; i < SCENES.length; i++) {
    const idx = first + i, sc = SCENES[i];
    for (const [name, gen] of Object.entries(sc.parts)) await pushClip(live, tracks[name], idx, gen(), BEATS, name.slice(3));
    await scenes[idx].set("name", sc.name);
    await scenes[idx].set("tempo", BPM);
    built.push(`scene ${idx + 1}: ${sc.name}`);
  }
  return { key: "E minor", bpm: BPM, progression: PROG.map((c) => c.name).join(" - "), built,
    missing: Object.fromEntries(Object.entries(missing).filter(([, v]) => v.length)) };
}));
