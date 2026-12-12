import fs from 'node:fs';
import {withLive} from '../../lib/live.js';
const out=await withLive(async live=>{
 const data:any={tempo:await live.song.get('tempo'),playing:await live.song.get('is_playing'),tracks:[]};
 for(const t of await live.song.get('tracks')){
  const row:any={name:await t.get('name'),clips:[]};
  for(const c of await t.get('arrangement_clips')){
   const v:any={};
   for(const p of ['name','file_path','start_time','end_time','length','start_marker','end_marker','loop_start','loop_end','looping','warping','pitch_coarse','pitch_fine','gain']){
    try{v[p]=await c.get(p as never)}catch{}
   }
   row.clips.push(v);
  }data.tracks.push(row);
 }return data;
});
fs.writeFileSync(new URL('./source-live.json',import.meta.url),JSON.stringify(out,null,2));
console.log(JSON.stringify(out,null,2));
process.exit(0);
