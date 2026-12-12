import { withLive } from '../lib/live.js';
await withLive(async live=>{
 const tracks=[];
 for(const t of await live.song.get('tracks')) tracks.push({name:await t.get('name'),arrangement:(await t.get('arrangement_clips')).map(c=>c.raw),session:await Promise.all((await t.get('clip_slots')).map(s=>s.get('has_clip')))});
 console.log(JSON.stringify({tempo:await live.song.get('tempo'),root:await live.song.get('root_note'),scale:await live.song.get('scale_name'),playing:await live.song.get('is_playing'),recording:await live.song.get('record_mode'),tracks},null,2));
});
process.exit(0);
