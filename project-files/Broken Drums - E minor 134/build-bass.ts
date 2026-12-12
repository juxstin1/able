// Run once with node_modules/.bin/tsx. Adds one bass track; never alters existing clips or transport.
import fs from 'node:fs';
import path from 'node:path';
import {withLive,print} from '../../lib/live.js';
import {writeMidi,readMidi,type Note} from '../../lib/midi.js';
import {loadOnTrack} from '../../lib/browser.js';
import {peakLevels} from '../../lib/song.js';
const dir=import.meta.dirname,name='IDEA - E minor Bass';
const phrase=[
  [40,0.5,0.42,105],[40,1.25,0.18,80],[47,2.5,0.26,94],[43,3.25,0.24,88],
  [40,4.5,0.55,105],[40,5.5,0.22,88],[50,6.25,0.18,81],[47,6.75,0.25,95],[40,7.5,0.24,90],
];
const notes:Note[]=[0,8].flatMap(offset=>phrase.map(([pitch,time,duration,velocity])=>({pitch,time:time+offset+(Number.isInteger(time*2)?0:0.045),duration,velocity})));
async function main(){
  if(fs.existsSync(path.join(dir,'live-receipt.json')))throw Error('Already built; refusing repeat import');
  writeMidi(path.join(dir,'bass.mid'),notes,134);
  if(readMidi(path.join(dir,'bass.mid')).notes.length!==notes.length)throw Error('MIDI file readback failed');
  fs.writeFileSync(path.join(dir,'score.json'),JSON.stringify({bpm:134,key:'E minor',bars:4,preset:['Operator','Bass','House Bass.adv'],notes},null,2));
  return withLive(async l=>{
    const tracks=await l.song.get('tracks');
    if(await l.song.get('record_mode'))throw Error('Recording is active');
    if(Math.abs(await l.song.get('tempo')-134)>0.1 || await l.song.get('loop_start')!==8 || await l.song.get('loop_length')!==16)throw Error('Set changed since inspection');
    for(const t of tracks)if(await t.get('name')===name)throw Error('Bass track already exists');
    if(!await Promise.all(tracks.map(t=>t.get('name'))).then(names=>names.includes('2-DS_DARBY_134_drum_top_broken')))throw Error('Expected drums missing');
    await l.song.beginUndoStep();
    let t;
    try{
      t=await l.song.createMidiTrack(-1);await t.set('mute',true);await t.set('name',name);await t.set('arm',false);
      fs.writeFileSync(path.join(dir,'build-progress.json'),JSON.stringify({trackId:t.raw.id,name}));
      await(await(await t.get('mixer_device')).get('volume')).set('value',0.60);
      await loadOnTrack(l,t,'instruments',['Operator','Bass','House Bass.adv']);
      const clip=await t.createMidiClip(8,16);
      await clip.setNotes(notes.map(n=>({...n,muted:false})));await clip.set('name','E - E - B - G / E - D - B - E');
      const actual=(await clip.getNotes(0,0,16,128)).sort((a,b)=>a.time-b.time);
      if(actual.length!==notes.length || actual.some((n,i)=>n.pitch!==notes[i].pitch || n.velocity!==notes[i].velocity || Math.abs(n.time-notes[i].time)>0.001 || Math.abs(n.duration-notes[i].duration)>0.001))throw Error('Note readback failed');
      await t.set('mute',false);
      fs.writeFileSync(path.join(dir,'live-receipt.json'),JSON.stringify({trackId:t.raw.id,clipId:clip.raw.id,name,startBar:3,endBar:6,notes:actual.length,verified:true},null,2));
    }finally{await l.song.endUndoStep();}
    // Observe existing user playback without starting, stopping, seeking, or changing the loop.
    if(await l.song.get('is_playing')){
      const peaks=(await peakLevels(l,[t],8500,100)).map(p=>({name:p.name,peak:p.peak}));
      fs.writeFileSync(path.join(dir,'passive-meter-check.json'),JSON.stringify(peaks,null,2));
      return {name,bars:'3-6',notes:notes.length,peaks};
    }
    return {name,bars:'3-6',notes:notes.length,playback:'stopped; left stopped'};
  });
}
main().then(x=>{print(x);process.exit(0);}).catch(e=>{console.error(e);process.exit(1);});
