// Add a simple patch audition clip to the existing chord track, preserving its devices.
// Usage: tsx scripts/patch-audition.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { withLive, print } from '../lib/live.js';
import { writeMidi, type Note } from '../lib/midi.js';
import { ROOT } from '../lib/paths.js';
import { loadOnTrack } from '../lib/browser.js';

const notes: Note[] = [
  { pitch: 47, time: 0, duration: 0.65, velocity: 90 },
  { pitch: 50, time: 1, duration: 0.65, velocity: 90 },
  { pitch: 54, time: 2, duration: 0.65, velocity: 90 },
  { pitch: 50, time: 3, duration: 0.65, velocity: 90 },
  { pitch: 47, time: 4, duration: 3.5, velocity: 90 },
  ...[59, 62, 66].map(pitch => ({ pitch, time: 8, duration: 3.5, velocity: 80 })),
  ...[55, 59, 62].map(pitch => ({ pitch, time: 12, duration: 3.5, velocity: 80 })),
];
const dir = path.join(ROOT, 'out', 'patch-chords-2026-09-13');
print(await withLive(async live => {
  assert(!await live.song.get('record_mode') && !await live.song.get('session_record'), 'Live is recording');
  const receipt = JSON.parse(fs.readFileSync(path.join(dir, 'receipt.json'), 'utf8'));
  const tracks = await live.song.get('tracks');
  let track = tracks.find(t => t.raw.id === receipt.trackId);
  if (!track) {
    track = await live.song.createMidiTrack(-1);
    await track.set('name', 'Serum - Patch Audition');
    await loadOnTrack(live, track, 'plugins', ['VST3', 'Xfer Records', 'Serum 2']);
  }
  const slots = await track.get('clip_slots');
  let index = -1;
  for (let i = 0; i < slots.length; i++) {
    if (!await slots[i].get('has_clip')) { index = i; break; }
  }
  assert(index >= 0, 'No empty Session slot');
  const midi = writeMidi(path.join(dir, 'Simple-patch-audition.mid'), notes, await live.song.get('tempo'));
  await slots[index].createClip(16);
  const clip = await slots[index].get('clip');
  assert(clip);
  await clip.setNotes(notes.map(n => ({ ...n, muted: false })));
  await clip.set('name', 'AUDITION - single notes + Bm / G');
  await clip.set('loop_start', 0);
  await clip.set('loop_end', 16);
  await clip.set('looping', true);
  const actual = await clip.get('notes' as never) as Note[];
  assert.equal(actual.length, notes.length);
  for (const n of notes) assert(actual.some(a => a.pitch === n.pitch && Math.abs(a.time-n.time) < 0.003 && Math.abs(a.duration-n.duration) < 0.003 && a.velocity === n.velocity));
  await live.song.view.set('selected_track', track.raw.id);
  await live.song.view.set('detail_clip', clip.raw.id);
  await live.application.view.showView('Session');
  await live.application.view.showView('Detail/Clip');
  await clip.fire();
  const result = { track: await track.get('name'), devices: await Promise.all((await track.get('devices')).map(d => d.get('name'))), slot: index + 1, notes: actual.length, readbackPassed: true, playing: await live.song.get('is_playing'), midi };
  fs.writeFileSync(path.join(dir, 'audition-receipt.json'), JSON.stringify(result, null, 2));
  return result;
}));
process.exit(0);
