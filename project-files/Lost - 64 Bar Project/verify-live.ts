import fs from 'node:fs';
import {withLive} from '../../lib/live.js';
import {peakLevels} from '../../lib/song.js';
const result=await withLive(async live=>{
 const expected=JSON.parse(fs.readFileSync(new URL('./score.json',import.meta.url),'utf8'));
 const tracks=await live.song.get('tracks');if(tracks.length!==7)throw new Error('Wrong set');
 const rows=[];let end=0,count=0;
 for(const [i,t] of tracks.entries()){
  const name=await t.get('name');if(name!==expected.lanes[i].name)throw new Error('Wrong track');
  const clips=await t.get('arrangement_clips');if(clips.length!==expected.lanes[i].clips.length)throw new Error('Wrong clip count');
  for(const [j,c] of clips.entries()){
   const start=await c.get('start_time');const ce=await c.get('end_time');const file=await c.get('file_path');
   if(start!==(expected.lanes[i].clips[j].bar-1)*4||Math.abs(ce-start-16)>.001||ce>256.001||!fs.existsSync(file))throw new Error(`Invalid clip ${name}: ${file}`);
   if(await c.get('warping'))throw new Error('Rendered clips should have warp disabled');
   end=Math.max(end,ce);count++;
  }
  if(await t.get('mute')||await t.get('solo'))throw new Error('Unexpected mute or solo');
  rows.push({name,clips:clips.length});
 }
 const bpm=await live.song.get('tempo');if(bpm!==135||Math.abs(end-256)>.001)throw new Error('Wrong duration/tempo');
 const playing=await live.song.get('is_playing');let meters:any=[];
 if(!playing){
  try{
   for(const bar of [9,25,41,61]){
    await live.song.startPlaying();await live.song.set('current_song_time',(bar-1)*4);
    const levels=(await peakLevels(live,tracks,2500)).map(({name,peak})=>({name,peak}));
    const actualEndBeat=await live.song.get('current_song_time');
    if(actualEndBeat<(bar-1)*4||actualEndBeat>(bar-1)*4+16)throw new Error('Playback seek failed');
    if([9,41].includes(bar)&&levels.slice(0,3).some(x=>x.peak<=0))throw new Error('A core drop lane is silent');
    meters.push({bar,actualEndBeat,levels});await live.song.stopPlaying();
   }
  }finally{await live.song.stopPlaying();await live.song.set('current_song_time',0);}
 }else meters.push({mode:'passive',levels:(await peakLevels(live,tracks,4000)).map(({name,peak})=>({name,peak}))});
 return {bpm,bars:end/4,clips:count,tracks:rows,native_live_open_verified:true,all_samples_resolve:true,meters,playback_left_as:playing?'user playback preserved':'stopped at bar 1'};
});
fs.writeFileSync(new URL('./live-verification.json',import.meta.url),JSON.stringify(result,null,2));
const path=new URL('./build-receipt.json',import.meta.url);const receipt=JSON.parse(fs.readFileSync(path,'utf8'));receipt.native_live_open_verified=true;fs.writeFileSync(path,JSON.stringify(receipt,null,2));
console.log(JSON.stringify(result,null,2));process.exit(0);
