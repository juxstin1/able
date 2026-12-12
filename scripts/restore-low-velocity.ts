// One rendered clip, no devices, playback, or meter polling.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {withLive} from '../lib/live.js';
const dir=path.resolve('project-files/Low Velocity - Rebuild 2026-09-18');
const timeout=setTimeout(()=>{console.error('Bridge timed out; inspect before retrying.');process.exit(1);},25000);
try{
 const result=await withLive(async live=>{
  assert(!(await live.song.get('is_playing')),'Stop playback first');
  assert(!(await live.song.get('record_mode')),'Recording is active');
  for(const t of await live.song.get('tracks')){
   assert(!(await t.get('name')).startsWith('LOW VELOCITY'),'Build already exists');
   assert((await t.get('arrangement_clips')).length===0,'Arrangement is no longer empty');
   for(const s of await t.get('clip_slots'))assert(!(await s.get('has_clip')),'Session is no longer empty');
  }
  const t=await live.song.createAudioTrack(-1);
  await t.set('name','LOW VELOCITY - PLAY FROM BAR 1');
  await t.set('arm',false);
  await t.set('mute',false);
  await t.set('current_monitoring_state',2);
  await live.song.set('tempo',128);
  await t.createAudioClip(path.join(dir,'Low Velocity - Preview.wav'),0);
  await new Promise(r=>setTimeout(r,500));
  const clips=await t.get('arrangement_clips');
  assert(clips.length===1,'Expected one imported clip');
  const c=clips[0];
  await c.set('warping',false);
  await c.set('looping',false);
  await c.set('end_marker',15);
  await c.set('name','Low acceleration - 128 BPM - G - 8 bars');
  await live.song.set('back_to_arranger',0);
  await live.song.set('loop',false);
  await live.song.set('current_song_time',0);
  await live.song.view.set('selected_track',t.raw.id);
  await live.application.view.showView('Arranger');
  const end=await c.get('end_time');assert(Math.abs(end-32)<.005);
  const receipt={track:await t.get('name'),start:await c.get('start_time'),end,warping:await c.get('warping'),muted:await t.get('mute'),monitor:await t.get('current_monitoring_state'),file:await c.get('file_path'),playing:await live.song.get('is_playing'),tempo:await live.song.get('tempo'),backToArranger:await live.song.get('back_to_arranger')};
  fs.writeFileSync(path.join(dir,'live-receipt.json'),JSON.stringify(receipt,null,2));return receipt;
 });
 console.log(JSON.stringify(result,null,2));
 clearTimeout(timeout);process.exit(0);
}catch(e){console.error(e);clearTimeout(timeout);process.exit(1);}
