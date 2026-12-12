// Place "Cascade" (scripts/build-cascade.py) into Arrangement: one "CS <sound>" audio track per
// sound, a clip only where that sound plays, Warp off, faders from score-<version>.json.
// usage: tsx scripts/stage-cascade.ts [--edit] [--keep-others]
// Sets tempo to 138 and mutes every track that is not part of this placement (--keep-others leaves
// them). Earlier CS tracks are renamed "CS v<n> ..." and muted, so hand edits on them survive.
// Deletes nothing. Writes live-receipt-<version>.json.
import fs from 'node:fs';
import path from 'node:path';
import { withLive, print } from '../lib/live.js';
import { ROOT } from '../lib/paths.js';

const KEEP = process.argv.includes('--keep-others');
const VERSION = process.argv.includes('--edit') ? 'edit' : 'extended';
const PROJ = path.join(ROOT, 'project-files', 'Cascade - Bb minor 138');
const score = JSON.parse(fs.readFileSync(path.join(PROJ, `score-${VERSION}.json`), 'utf8'));
const COLORS: Record<string, number> = { drums: 1, tops: 4, bass: 16, chords: 22, choir: 14, atmos: 19, fx: 9 };
const groupOf = new Map<string, string>(score.clips.map((c: any) => [c.track, c.group]));
// Live's fader is not linear: 0.85 is unity, roughly 40*log10(v/0.85) dB (same mapping set-inventory reads).
const fader = (db: number) => Math.min(1, 0.85 * 10 ** (db / 40));
for (const f of Object.values<any>(score.files)) if (!fs.existsSync(f.file)) throw new Error('Missing WAV: ' + f.file);

print(await withLive(async (live) => {
  const existing = await live.song.get('tracks');
  const order = [...new Set<string>(score.clips.map((c: any) => c.track))];
  const versioned = /^CS v(\d+) /;
  const prev = existing.filter((t) => t.raw.name.startsWith('CS ') && !versioned.test(t.raw.name));
  const tag = 1 + Math.max(0, ...existing.map((t) => Number(versioned.exec(t.raw.name)?.[1] ?? 0)));
  const before = { tempo: await live.song.get('tempo'), muted: [] as string[], renamed: [] as string[] };
  const tracks = new Map<string, any>();
  const placed: any[] = [];
  await live.song.beginUndoStep();
  try {
    await live.song.set('tempo', score.bpm);
    for (const t of prev) { await t.set('name', `CS v${tag} ` + t.raw.name.slice(3)); before.renamed.push(t.raw.name); }
    if (!KEEP) for (const t of existing) if (!(await t.get('mute'))) { await t.set('mute', true); before.muted.push(t.raw.name); }
    for (const name of order) {
      const t = await live.song.createAudioTrack(-1);
      await t.set('name', 'CS ' + name);
      await t.set('color_index', COLORS[groupOf.get(name) ?? ''] ?? 0);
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
      await clip.set('name', c.part);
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
  const receipt = { version: VERSION, before, tempo: await live.song.get('tempo'), tracks: order.length, clips: placed.length,
    lastBeat: Math.max(...placed.map((p) => p.beat + p.beats)), playing: await live.song.get('is_playing') };
  fs.writeFileSync(path.join(PROJ, `live-receipt-${VERSION}.json`), JSON.stringify({ ...receipt, placed }, null, 2));
  return receipt;
}));
