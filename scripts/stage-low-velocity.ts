// Place and verify the rendered build in an empty open set. Never overwrites tracks.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {withLive} from '../lib/live.js';
import {peakLevels} from '../lib/song.js';
const dir=path.resolve('project-files/Low Velocity - 128 G');
const report=await withLive(async live=>{
 assert(!(await live.song.get('record_mode')),'Recording is active');
 assert(!(await live.song.get('is_playing')),'Transport is playing');
 const old=await live.song.get('tracks');
 for(const t of old){
  assert(!(await t.get('name')).startsWith('LOW VELOCITY'),'Build already exists');
  assert((await t.get('arrangement_clips')).length===0,'Set is no longer empty');
  for(const slot of await t.get('clip_slots')) assert(!(await slot.get('has_clip')),'Set is no longer empty');
 }
 const created=[]; const clips=[];
 await live.song.beginUndoStep();
 try{
  await live.song.set('tempo',128);
  for(const [label,file] of [['Pulse','Low Pulse.wav'],['Sub','Sub Weight.wav']]){
   const t=await live.song.createAudioTrack(-1);created.push(t);
   await t.set('name',`LOW VELOCITY - ${label}`);await t.set('arm',false);
   await (await (await t.get('mixer_device')).get('volume')).set('value',.85);
   await t.createAudioClip(path.join(dir,file),0);
   let list=await t.get('arrangement_clips');
   for(let attempt=0;list.length===0&&attempt<15;attempt++){
    await new Promise(r=>setTimeout(r,100));list=await t.get('arrangement_clips');
   }
   assert(list.length===1,'Expected one imported clip');const c=list[0];
   await c.set('warping',false);await c.set('looping',false);await c.set('end_marker',15);
   await c.set('name',`${label} - G - 128 - 8 bars`);
   const start=await c.get('start_time'),end=await c.get('end_time');
   assert(Math.abs(start)<.001&&Math.abs(end-32)<.005,'Incorrect audio length');
   clips.push({track:await t.get('name'),file:await c.get('file_path'),start,end,warping:await c.get('warping')});
  }
  await live.application.view.showView('Arranger');
  await live.song.set('loop',false);await live.song.set('current_song_time',0);
 }finally{await live.song.endUndoStep();}
 let peaks;
 try{
  await live.song.startPlaying();
  peaks=(await peakLevels(live,created,15300,100)).map(p=>({name:p.name,peak:p.peak}));
 }finally{await live.song.stopPlaying();await live.song.set('current_song_time',0);}
 assert(peaks.every(p=>p.peak>0&&p.peak<1),'Silent or clipping output');
 const receipt={tempo:await live.song.get('tempo'),clips,peaks,playing:await live.song.get('is_playing'),existingTracksRetained:old.length};
 fs.writeFileSync(path.join(dir,'live-receipt.json'),JSON.stringify(receipt,null,2));return receipt;
});
console.log(JSON.stringify(report,null,2));process.exit(0);
