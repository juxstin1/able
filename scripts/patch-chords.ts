// Eight-bar chord bed for auditioning Serum patches; creates a new track only.
// Usage: .\node_modules\.bin\tsx.cmd scripts/patch-chords.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { withLive, print } from '../lib/live.js';
import { writeMidi, type Note } from '../lib/midi.js';
import { ROOT } from '../lib/paths.js';

const name = 'Patch Chords - B minor';
const chords = [
  { name: 'Bm9', pitches: [47, 54, 57, 61, 62] },
  { name: 'Gmaj9', pitches: [43, 54, 57, 59, 62] },
  { name: 'Dmaj9', pitches: [50, 54, 57, 61, 64] },
  { name: 'Aadd9', pitches: [45, 52, 57, 59, 61] },
];
const notes: Note[] = chords.flatMap((chord, i) =>
  [[0, 1.25, 88], [1.75, 0.65, 73], [3, 0.7, 80], [4.5, 1.1, 84], [6.25, 1.5, 76]]
    .flatMap(([offset, duration, velocity]) => chord.pitches.map((pitch, j) => ({
      pitch, time: i * 8 + offset, duration, velocity: velocity - (j === 0 ? 10 : 0),
    }))));
const dir = path.join(ROOT, 'out', 'patch-chords-2026-09-13');
fs.mkdirSync(dir, { recursive: true });
const midi = writeMidi(path.join(dir, 'Bm9-Gmaj9-Dmaj9-Aadd9.mid'), notes, 134);
fs.writeFileSync(path.join(dir, 'score.json'), JSON.stringify({ bpm: 134, bars: 8, chords, notes }, null, 2));
print(await withLive(async live => {
  assert(!await live.song.get('record_mode') && !await live.song.get('session_record'), 'Live is recording');
  assert.equal(await live.song.get('signature_numerator'), 4);
  assert.equal(await live.song.get('signature_denominator'), 4);
  const tracks = await live.song.get('tracks');
  for (const t of tracks) assert.notEqual(await t.get('name'), name, 'Chord track already exists; do not duplicate');
  await live.song.beginUndoStep();
  try {
    const t = await live.song.createMidiTrack(-1);
    await t.set('name', name);
    const clip = await t.createMidiClip(0, 32);
    await clip.setNotes(notes.map(n => ({ ...n, muted: false })));
    await clip.set('name', 'Bm9 / Gmaj9 / Dmaj9 / Aadd9 - 2 bars each');
    await clip.set('loop_start', 0);
    await clip.set('loop_end', 32);
    await clip.set('looping', true);
    await live.song.set('tempo', 134);
    await live.song.set('loop_start', 0);
    await live.song.set('loop_length', 32);
    await live.song.set('loop', true);
    await live.song.stopPlaying();
    await live.song.set('current_song_time', 0);
    await live.song.view.set('selected_track', t.raw.id);
    await live.song.view.set('detail_clip', clip.raw.id);
    await live.application.view.showView('Arranger');
    await live.application.view.showView('Detail/Clip');
    const actual = await clip.get('notes' as never) as Note[];
    const order = (a: Note, b: Note) => a.time - b.time || a.pitch - b.pitch;
    actual.sort(order);
    const expected = [...notes].sort(order);
    assert.equal(actual.length, expected.length);
    expected.forEach((n, i) => {
      assert.equal(actual[i].pitch, n.pitch);
      assert.equal(actual[i].velocity, n.velocity);
      assert(Math.abs(actual[i].time - n.time) < 0.003);
      assert(Math.abs(actual[i].duration - n.duration) < 0.003);
    });
    const receipt = { track: name, trackId: t.raw.id, clipId: clip.raw.id, notes: actual.length, readbackPassed: true, midi };
    fs.writeFileSync(path.join(dir, 'receipt.json'), JSON.stringify(receipt, null, 2));
    return receipt;
  } finally { await live.song.endUndoStep(); }
}));
process.exit(0);
