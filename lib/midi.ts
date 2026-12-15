// MIDI notes: build, humanise, write to .mid on disk, push into a Live clip.
import fs from "node:fs";
import path from "node:path";
import type { Ableton } from "ableton-js";
import type { Track } from "ableton-js/ns/track";
import { OUT } from "./paths.js";

export interface Note {
  pitch: number;
  time: number; // beats
  duration: number; // beats
  velocity: number; // 1..127
  muted?: boolean;
}

// General MIDI-style pad map that Live's factory Drum Racks follow.
export const DRUM = { kick: 36, rim: 37, snare: 38, clap: 39, chat: 42, perc: 41, ohat: 46, tom: 45, crash: 49, ride: 51 } as const;

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** "F#1" / "Gb1" -> 42 (C3 = 60, Live convention). Letter + accidental, so E#/B# exist and Cb3 is B2.
 *  (Was a lookup in NOTE_NAMES: E# and B# were not in it and came back as indexOf -1, a wrong note
 *  with no error, and Cb kept its octave, landing an octave high.) */
export function pitch(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`bad note "${name}"`);
  return LETTER[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + (Number(m[3]) + 2) * 12;
}

// Was `Object.assign(rnd, mulberry(n))`, which copies nothing onto a function - every seed() was a
// no-op and the whole repo ran on one stream seeded with 1. Rebinding is the fix.
let rnd = mulberry(1);
export function seed(n: number) {
  rnd = mulberry(n);
}
function mulberry(a: number) {
  const f = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return f;
}
export const rand = () => rnd();

/** Velocity jitter and micro-timing. Keep small: +-8 vel, +-10ms feel at 140 is ~0.02 beats. */
export function humanise(notes: Note[], vel = 8, time = 0.015): Note[] {
  return notes.map((n) => ({
    ...n,
    velocity: Math.max(1, Math.min(127, Math.round(n.velocity + (rand() * 2 - 1) * vel))),
    time: Math.max(0, n.time + (n.time === 0 ? 0 : (rand() * 2 - 1) * time)),
  }));
}

/** Swing 16ths: 0.5 = straight, 0.58 = MPC-ish. Delays every second 16th. */
export function swing(notes: Note[], amount = 0.56): Note[] {
  const shift = (amount - 0.5) * 0.5; // in beats, per off-16th
  return notes.map((n) => {
    const pos16 = Math.round(n.time * 4);
    const isOff = pos16 % 2 === 1 && Math.abs(n.time * 4 - pos16) < 0.01;
    return isOff ? { ...n, time: n.time + shift } : n;
  });
}

export function hit(pitch: number, time: number, velocity = 100, duration = 0.25): Note {
  return { pitch, time, duration, velocity };
}

/**
 * `copies` exact copies of a `loopBeats`-long loop, back to back: copy k is copy 0 shifted by
 * k * loopBeats, with no fresh humanise, so the result is "the loop you heard, k times". Each copy
 * is cut at the loop end the way a looping clip plays it: notes starting at or after `loopBeats` are
 * dropped and a note running past it is shortened to end there. copies = 1 returns the notes as given.
 */
export function tileNotes(notes: Note[], loopBeats: number, copies: number): Note[] {
  if (!(loopBeats > 0)) throw new Error(`tileNotes: loop length must be > 0 beats, got ${loopBeats}`);
  if (!Number.isInteger(copies) || copies < 1) throw new Error(`tileNotes: copies must be a whole number >= 1, got ${copies}`);
  if (copies === 1) return notes.map((n) => ({ ...n }));
  const cell = notes.filter((n) => n.time < loopBeats).map((n) => ({ ...n, duration: Math.min(n.duration, loopBeats - n.time) }));
  const out: Note[] = [];
  for (let k = 0; k < copies; k++) for (const n of cell) out.push({ ...n, time: n.time + k * loopBeats });
  return out;
}

// ---- Standard MIDI File writer (type 0, one track). No dependency.
export function writeMidi(file: string, notes: Note[], bpm = 120, ppq = 480) {
  const events: { tick: number; bytes: number[] }[] = [];
  for (const n of notes) {
    if (n.muted) continue;
    const on = Math.round(n.time * ppq);
    const off = Math.round((n.time + n.duration) * ppq);
    events.push({ tick: on, bytes: [0x90, n.pitch, n.velocity] });
    events.push({ tick: Math.max(off, on + 1), bytes: [0x80, n.pitch, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.bytes[0] - b.bytes[0]); // offs before ons at same tick
  const body: number[] = [];
  const tempo = Math.round(60_000_000 / bpm);
  body.push(0x00, 0xff, 0x51, 0x03, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255);
  let last = 0;
  for (const e of events) {
    body.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  body.push(0x00, 0xff, 0x2f, 0x00);
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (ppq >> 8) & 255, ppq & 255];
  const trk = [0x4d, 0x54, 0x72, 0x6b, (body.length >>> 24) & 255, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255];
  const out = path.isAbsolute(file) ? file : path.join(OUT, file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from([...header, ...trk, ...body]));
  return out;
}

// ---- Standard MIDI File reader. Handles format 0/1 (all tracks flattened), running status,
// meta/sysex events skipped except tempo. No dependency, symmetric with writeMidi above.
export function readMidi(file: string): { notes: Note[]; ppq: number; bpm?: number } {
  const buf = fs.readFileSync(file);
  let pos = 0;
  const str = (n: number) => {
    const s = buf.toString("ascii", pos, pos + n);
    pos += n;
    return s;
  };
  const u8 = () => buf[pos++];
  const u16 = () => {
    const v = buf.readUInt16BE(pos);
    pos += 2;
    return v;
  };
  const u32 = () => {
    const v = buf.readUInt32BE(pos);
    pos += 4;
    return v;
  };
  const vlqRead = () => {
    let v = 0;
    for (;;) {
      const b = u8();
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
  };

  if (str(4) !== "MThd") throw new Error(`${file}: not a MIDI file (missing MThd)`);
  u32(); // header length, always 6
  u16(); // format - flattened regardless
  const numTracks = u16();
  const division = u16();
  if (division & 0x8000) throw new Error(`${file}: SMPTE time division not supported`);
  const ppq = division;

  let bpm: number | undefined;
  const notes: Note[] = [];
  for (let t = 0; t < numTracks; t++) {
    if (str(4) !== "MTrk") throw new Error(`${file}: expected MTrk`);
    // Read the length first: `pos + u32()` captures pos before u32 advances it, ending every
    // track 4 bytes early - harmless on single-track files, "expected MTrk" on format 1.
    const len = u32();
    const trackEnd = pos + len;
    let tick = 0;
    let running = 0;
    // A FIFO per pitch: a humanized hat can retrigger before its previous note-off, and a single
    // slot per pitch would silently drop the earlier hit.
    const active = new Map<number, { start: number; velocity: number }[]>();
    const close = (note: number, endTick: number) => {
      const a = active.get(note)?.shift();
      if (!a) return;
      notes.push({ pitch: note, time: a.start / ppq, duration: Math.max(endTick - a.start, 1) / ppq, velocity: a.velocity });
    };
    while (pos < trackEnd) {
      tick += vlqRead();
      let status = buf[pos];
      if (status & 0x80) {
        pos++;
        running = status;
      } else status = running;
      const type = status & 0xf0;
      if (status === 0xff) {
        const metaType = u8();
        const len = vlqRead();
        if (metaType === 0x51 && len === 3) bpm = 60_000_000 / ((buf[pos] << 16) | (buf[pos + 1] << 8) | buf[pos + 2]);
        pos += len;
      } else if (status === 0xf0 || status === 0xf7) {
        // Read the length first so the skip starts after the variable-width length field.
        const size = vlqRead();
        if (size < 0 || pos + size > Math.min(trackEnd, buf.length)) throw new Error(`${file}: truncated SysEx event`);
        pos += size;
      } else if (type === 0x90 || type === 0x80) {
        const note = u8();
        const vel = u8();
        if (type === 0x90 && vel > 0) active.set(note, [...(active.get(note) ?? []), { start: tick, velocity: vel }]);
        else close(note, tick);
      } else if (type === 0xa0 || type === 0xb0 || type === 0xe0) {
        pos += 2;
      } else if (type === 0xc0 || type === 0xd0) {
        pos += 1;
      } else {
        throw new Error(`${file}: unhandled status byte 0x${status.toString(16)} at ${pos}`);
      }
    }
    pos = trackEnd;
  }
  notes.sort((a, b) => a.time - b.time);
  return { notes, ppq, bpm };
}

// GM-style drum note -> role, the inverse of DRUM above. For remapping an imported pattern
// (written against GM note numbers) onto a specific kit's actual pad notes via padsFor().
const GM_ROLE = new Map<number, keyof typeof DRUM>(Object.entries(DRUM).map(([role, note]) => [note, role as keyof typeof DRUM]));
export function remapDrumNotes(notes: Note[], pads: Record<keyof typeof DRUM, number>): Note[] {
  return notes.map((n) => {
    const role = GM_ROLE.get(n.pitch);
    return role ? { ...n, pitch: pads[role] } : n;
  });
}

function vlq(n: number): number[] {
  const bytes = [n & 0x7f];
  while ((n >>= 7) > 0) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
}

// ---- Live

// ---- Ownership
// Project rule: never delete or overwrite a clip we did not create. Every clip our writers make
// ends in a zero-width space (invisible in Live's UI), so a later run can tell "ours, regenerate in
// place" from "yours, hands off". Clips made before the mark existed are recognised by the names
// the old writers gave them. Anything else is refused unless --force is on the command line (or
// `force: true` is passed). Parsing --force here keeps every script's signature unchanged.
export const OWN_MARK = "​";
export const FORCE = process.argv.includes("--force");
const LEGACY_OURS = /^(trap|boombap|house|ukg)-|^four to the floor$|^chop$/;
export const tagOwned = (name?: string) => (name ?? "") + OWN_MARK;
export const isOurClip = (name: string) => name.endsWith(OWN_MARK) || LEGACY_OURS.test(name);

interface Span { id: string; name: string; start_time: number; end_time: number }
/** Split the clips overlapping [start, end) into ours (safe to replace) and foreign (must not be touched). Pure. */
export function partitionOverlap(clips: Span[], start: number, end: number) {
  const ours: Span[] = [];
  const foreign: Span[] = [];
  for (const c of clips) if (c.start_time < end && c.end_time > start) (isOurClip(c.name) ? ours : foreign).push(c);
  return { ours, foreign };
}
const describe = (c: Span) => `"${c.name.replace(OWN_MARK, "")}" (beats ${c.start_time}-${c.end_time})`;

// ---- Live

/** Put notes into session clip slot `slot` on `track`, replacing a clip of ours there. Refuses to replace one that isn't (see Ownership). Returns the clip. */
export async function pushClip(live: Ableton, track: Track, slot: number, notes: Note[], lengthBeats: number, name?: string, opts: { force?: boolean } = {}) {
  let s = (await track.get("clip_slots"))[slot];
  // After ensureScenes the track's slot list can lag the new scene by a beat. Re-reading has no
  // side effect (unlike createScene), so a short bounded wait is safe here.
  for (let i = 0; i < 20 && !s; i++) {
    await new Promise((r) => setTimeout(r, 150));
    s = (await track.get("clip_slots"))[slot];
  }
  if (!s) throw new Error(`"${track.raw.name}" has no clip slot ${slot} (scene ${slot + 1})`);
  if (s.raw.has_clip) {
    const old = (await s.get("clip"))!;
    if (!isOurClip(old.raw.name) && !(opts.force ?? FORCE)) {
      throw new Error(`refusing to overwrite "${old.raw.name}" in slot ${slot} (scene ${slot + 1}) on "${track.raw.name}" - not made by these tools. Pass --force to replace it.`);
    }
    console.error(`pushClip: replacing "${old.raw.name.replace(OWN_MARK, "")}" in slot ${slot} on "${track.raw.name}"`);
    await s.deleteClip();
  }
  await s.createClip(lengthBeats);
  const clip = (await s.get("clip"))!;
  await clip.setNotes(notes.map((n) => ({ pitch: n.pitch, time: n.time, duration: n.duration, velocity: n.velocity, muted: n.muted ?? false })));
  await clip.set("name", tagOwned(name));
  return clip;
}

/**
 * Delete the Arrangement clip(s) on `track` that overlap [startBeat, startBeat + lengthBeats).
 * Our own clips are deleted. A foreign clip makes this throw before anything is deleted, unless
 * `force`; with `skipForeign` it is left alone instead (for parts we are not building this run).
 * Returns how many clips were deleted.
 */
export async function clearArrangementRange(track: Track, startBeat: number, lengthBeats: number, opts: { force?: boolean; skipForeign?: boolean } = {}) {
  // raw start/end are timeline positions and ride along with the list. `length` was wrong here:
  // it is the loop length, shorter than the clip on the timeline when a looped clip is extended.
  const { ours, foreign } = partitionOverlap((await track.get("arrangement_clips")).map((c) => c.raw), startBeat, startBeat + lengthBeats);
  const force = opts.force ?? FORCE;
  if (foreign.length && !force && !opts.skipForeign) {
    throw new Error(`refusing to delete ${foreign.map(describe).join(", ")} on "${track.raw.name}" - not made by these tools. Pass --force to replace.`);
  }
  const doomed = force ? [...ours, ...foreign] : ours;
  for (const c of doomed) await track.deleteClip(c.id);
  return doomed.length;
}

/** Put notes into an Arrangement clip on `track` at `startBeat`, replacing any of our clip(s) that overlap the range first (foreign ones refuse, see clearArrangementRange). */
export async function replaceArrangementClip(track: Track, startBeat: number, lengthBeats: number, notes: Note[], name?: string, opts: { force?: boolean } = {}) {
  await clearArrangementRange(track, startBeat, lengthBeats, opts);
  const clip = await track.createMidiClip(startBeat, lengthBeats);
  await clip.setNotes(notes.map((n) => ({ pitch: n.pitch, time: n.time, duration: n.duration, velocity: n.velocity, muted: n.muted ?? false })));
  await clip.set("name", tagOwned(name));
  return clip;
}
