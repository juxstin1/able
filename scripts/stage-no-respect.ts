// Place "No Respect" (scripts/build-no-respect.py) into Arrangement: one "NR <part>" audio track per
// lane, every clip Warp off at its rendered length, faders from score.json.
// usage: tsx scripts/stage-no-respect.ts [--keep-others]
// Sets tempo to 128 and mutes every track that is not NR (--keep-others leaves them as they are).
// Deletes nothing; refuses if NR tracks already exist. Writes live-receipt.json next to score.json.
import fs from 'node:fs';
import path from 'node:path';
import { withLive, print } from '../lib/live.js';
import { ROOT } from '../lib/paths.js';

const KEEP = process.argv.includes('--keep-others');
const PROJ = path.join(ROOT, 'project-files', 'No Respect - D minor 128');
const score = JSON.parse(fs.readFileSync(path.join(PROJ, 'score.json'), 'utf8'));
const COLORS: Record<string, number> = { Vocal: 14, Lead: 26, Kick: 1, Clap: 2, Hat: 3, 'Top Klub': 4, 'Top Respect': 4, FX: 9,
  Bass: 16, Chords: 22, Pad: 21, 'Amb Bumpa': 19, 'Amb Lessons': 19, Fragments: 20, Starter: 23 };
// Live's fader is not linear: 0.85 is unity, roughly 40*log10(v/0.85) dB (same mapping set-inventory reads).
const fader = (db: number) => Math.min(1, 0.85 * 10 ** (db / 40));
for (const f of Object.values<any>(score.files)) if (!fs.existsSync(f.file)) throw new Error('Missing WAV: ' + f.file);

print(await withLive(async (live) => {
  const existing = await live.song.get('tracks');
  if (existing.some((t) => t.raw.name.startsWith('NR '))) throw new Error('NR tracks already exist; refusing to duplicate');
  const before = { tempo: await live.song.get('tempo'), muted: [] as string[] };
  const order = [...new Set<string>(score.clips.map((c: any) => c.track))];
  const tracks = new Map<string, any>();
  const placed: any[] = [];
  await live.song.beginUndoStep();
  try {
    await live.song.set('tempo', score.bpm);
    if (!KEEP) for (const t of existing) if (!(await t.get('mute'))) { await t.set('mute', true); before.muted.push(t.raw.name); }
    for (const name of order) {
      const t = await live.song.createAudioTrack(-1);
      await t.set('name', 'NR ' + name);
      await t.set('color_index', COLORS[name] ?? 0);
      await (await (await t.get('mixer_device')).get('volume')).set('value', fader(score.fader_db[name]));
      tracks.set(name, t);
    }
    for (const c of score.clips) {
      const f = score.files[c.part], t = tracks.get(c.track);
      await t.createAudioClip(f.file, c.beat);
      // Live answers slower than the reply arrives; re-reading is safe, re-creating is not.
      let found: any[] = [];
      for (let i = 0; i < 20; i++) {
        found = (await t.get('arrangement_clips')).filter((x: any) => Math.abs(x.raw.start_time - c.beat) < 0.001);
        if (found.length === 1) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      if (found.length !== 1) throw new Error(`Could not identify ${c.part} at bar ${c.bar} (saw ${found.length})`);
      const clip = found[0];
      await clip.set('warping', false);
      await clip.set('looping', false);
      await clip.set('end_marker', f.seconds);
      await clip.set('name', c.part.replaceAll('_', ' '));
      const len = (await clip.get('end_time')) - (await clip.get('start_time'));
      const err = Math.abs(len - f.seconds * score.bpm / 60);
      if ((await clip.get('warping')) || err > 0.005) throw new Error(`${c.part} at bar ${c.bar}: ${len} beats, expected ${f.seconds * score.bpm / 60}`);
      placed.push({ ...c, beats: len });
    }
    await live.song.set('current_song_time', 0);
    await live.application.view.showView('Arranger');
  } finally {
    await live.song.endUndoStep();
  }
  const receipt = { before, tempo: await live.song.get('tempo'), tracks: order.map((n) => 'NR ' + n), clips: placed.length,
    lastBeat: Math.max(...placed.map((p) => p.beat + p.beats)), playing: await live.song.get('is_playing') };
  fs.writeFileSync(path.join(PROJ, 'live-receipt.json'), JSON.stringify({ ...receipt, placed }, null, 2));
  return receipt;
}));
