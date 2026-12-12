import fs from 'node:fs';
import {withLive} from '../../lib/live.js';
const out=await withLive(async live=>{
 const tracks=await live.song.get('tracks');
 if(tracks.length!==4 || !(await tracks[0].get('name')).includes('DS_DARBY'))throw new Error('Source set changed');
 const rows=[];
 for(const t of tracks){
  // Undo the solo shortcut triggered during the failed Save As interaction.
  await t.set('solo',false);
  const devices=[];
  for(const d of await t.get('devices')){
   const parameters=[];for(const p of await d.get('parameters'))parameters.push({name:await p.get('name'),value:await p.get('value')});
   devices.push({name:await d.get('name'),parameters});
  }
  const mixer=await t.get('mixer_device');
  rows.push({name:await t.get('name'),mute:await t.get('mute'),volume:await(await mixer.get('volume')).get('value'),devices});
 }
 return {tracks:rows,tempo:await live.song.get('tempo'),playing:await live.song.get('is_playing')};
});
fs.writeFileSync(new URL('./source-devices.json',import.meta.url),JSON.stringify(out,null,2));console.log(JSON.stringify(out));process.exit(0);
