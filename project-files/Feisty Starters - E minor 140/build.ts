// Usage: node_modules/.bin/tsx project-files/"Feisty Starters - E minor 140"/build.ts [--files-only|--check]
// Three original eight-bar sketches. Only creates new tracks; refuses repeat import.
import fs from 'node:fs';
import path from 'node:path';
import {withLive, print} from '../../lib/live.js';
import {loadOnTrack, type Root} from '../../lib/browser.js';
import {padsFor} from '../../lib/kits.js';
import {writeMidi, readMidi, type Note} from '../../lib/midi.js';
import {peakLevels} from '../../lib/song.js';

const dir=import.meta.dirname, bpm=140, beats=32;
const kit=padsFor('909 Core Kit.adg');
if(!kit.file || ['kick','clap','chat','ohat'].some(k=>kit.missing.includes(k))) throw Error('Required drum pads missing');
const p=kit.pads;
const parts=[
  {id:'drums',name:'FEISTY - Drums',root:'drums',preset:['909 Core Kit.adg'],volume:0.65,color:9},
  {id:'bass',name:'FEISTY - Organ Bass',root:'instruments',preset:['Analog','Bass','Organ Bass.adg'],volume:0.64,color:25},
  {id:'chords',name:'FEISTY - Keys',root:'instruments',preset:['Electric','Piano & Keys','E-Piano MKI Mellow.adv'],volume:0.60,color:17},
  {id:'hook',name:'FEISTY - Pluck',root:'instruments',preset:['Drift','Guitar & Plucked','Chirp Pluck.adv'],volume:0.52,color:20},
];
// MIDI numbers; E bass = 40, middle C = 60. Natural minor throughout.
const harmony={
  Em7:{root:40,tones:[55,59,62,64]}, Cmaj7:{root:36,tones:[55,59,60,64]},
  Am7:{root:33,tones:[55,57,60,64]}, Dadd9:{root:38,tones:[54,57,62,64]},
  Gmaj7:{root:43,tones:[54,55,59,62]}, Bm7:{root:35,tones:[54,57,59,62]},
};
const concepts=[
  {name:'01 - Cheeky',desc:'Bouncy two-step, organ bass replies, clipped keys.',chords:['Em7','Em7','Cmaj7','Dadd9','Em7','Em7','Am7','Bm7']},
  {name:'02 - Bite Back',desc:'Four-on-the-floor speed-garage pulse, sparse stabbing riff.',chords:['Em7','Em7','Em7','Em7','Cmaj7','Cmaj7','Dadd9','Bm7']},
  {name:'03 - Trouble',desc:'Brighter skipping groove and a singable pluck answer.',chords:['Em7','Em7','Gmaj7','Gmaj7','Cmaj7','Cmaj7','Dadd9','Dadd9']},
];
const swing=(t:number)=>Math.abs(t*4-Math.round(t*4))<0.001 && Math.round(t*4)%2===1?t+0.05:t;
const ideas=concepts.map((c,i)=>{
  const notes:Record<string,Note[]>={drums:[],bass:[],chords:[],hook:[]};
  const hit=(part:string,pitch:number,time:number,duration:number,velocity:number)=>notes[part].push({pitch,time:swing(time),duration,velocity});
  for(let bar=0;bar<8;bar++){
    const b=bar*4, h=harmony[c.chords[bar] as keyof typeof harmony];
    const kicks=i===1?[0,1,2,3]:bar%2?[0,1.75,2.5]:[0,1.5,2.75];
    kicks.forEach((t,j)=>hit('drums',p.kick,b+t,0.10,j===0?110:101));
    [1,3].forEach(t=>hit('drums',p.clap,b+t,0.10,100+(bar%2)*4));
    for(let s=0;s<8;s++){
      const open=s===5 || (i===1 && s===1);
      hit('drums',open?p.ohat:p.chat,b+s*0.5,open?0.15:0.07,s%2?77:48);
    }
    [0.75,2.25,3.75].forEach((t,j)=>hit('drums',p.chat,b+t,0.05,37+j*5));
    if(bar===3 || bar===7){
      hit('drums',p.clap,b+3.5,0.08,55);hit('drums',p.clap,b+3.75,0.07,70);
    }
    const riff=i===0?[[0.5,0,0.3],[1.25,0,0.17],[2,7,0.28],[2.5,12,0.18],[3.5,bar%2?10:7,0.28]]:
      i===1?[[0.5,0,0.30],[1.5,0,0.30],[2.5,0,0.18],[2.875,12,0.12],[3.5,bar%2?7:0,0.28]]:
      [[0.5,0,0.34],[1.75,7,0.18],[2.5,0,0.32],[3.25,12,0.18]];
    riff.forEach(([t,step,d],j)=>hit('bass',h.root+step,b+t,d,100-j*4));
    const stabs=i===1?[0.75,2.25]:i===0?[0.75,2.25,3.25]:[0.25,1.5,2.75];
    stabs.forEach((t,j)=>h.tones.forEach((n,k)=>hit('chords',n,b+t,i===2?0.38:0.19,70-j*5-k*3)));
    if(i===0 && bar%2===1){
      [71,74,76,74].forEach((n,j)=>hit('hook',n,b+[0.25,0.75,2.75,3.5][j],0.16,76-j*3));
    }else if(i===1 && [1,3,5,7].includes(bar)){
      [76,74,71].forEach((n,j)=>hit('hook',n,b+[1.25,2.25,3.75][j],0.13,80-j*5));
    }else if(i===2){
      const phrase=bar%2?[78,76,74,71]:[71,74,76,79];
      phrase.forEach((n,j)=>hit('hook',n,b+[0.75,1.5,2.25,3.25][j],j===3?0.42:0.22,76-j*3));
    }
  }
  for(const [part,ns] of Object.entries(notes)){
    ns.sort((a,b)=>a.time-b.time || a.pitch-b.pitch);
    for(const n of ns)if(n.time<0 || n.time+n.duration>beats || n.velocity<1 || n.velocity>127 || (part!=='drums' && ![4,6,7,9,11,0,2].includes(n.pitch%12)))throw Error('Invalid score note');
  }
  return {...c,notes};
});

async function main(){
  if(process.argv.includes('--check')){
    const receipt=JSON.parse(fs.readFileSync(path.join(dir,'live-receipt.json'),'utf8'));
    return withLive(async live=>{
      if(await live.song.get('is_playing') || await live.song.get('record_mode'))throw Error('Transport busy');
      if(await live.song.get('back_to_arranger'))throw Error('Session override active');
      const all=await live.song.get('tracks');
      for(const t of all)if(await t.get('solo'))throw Error('Solo active');
      const mine=receipt.tracks.map((r:any)=>all.find(t=>t.raw.id===r.id));
      if(mine.some((t:any)=>!t))throw Error('Track identity changed');
      const results=[];
      try{
        await live.song.set('loop',false);
        for(let i=0;i<3;i++){
          await live.song.set('current_song_time',receipt.startBeat+i*beats);
          await live.song.startPlaying();
          const peaks=await peakLevels(live,mine,beats*60000/bpm-100,80);
          await live.song.stopPlaying();
          results.push({idea:ideas[i].name,peaks:peaks.map(p=>({name:p.name,peak:p.peak})),allActive:peaks.every(p=>p.peak>0),belowClipping:peaks.every(p=>p.peak<1)});
          console.log('Metered '+ideas[i].name);
        }
      }finally{
        await live.song.stopPlaying();await live.song.set('loop_start',receipt.startBeat);await live.song.set('loop_length',beats);
        await live.song.set('loop',true);await live.song.set('current_song_time',receipt.startBeat);
      }
      fs.writeFileSync(path.join(dir,'playback-check.json'),JSON.stringify(results,null,2));
      return results;
    });
  }
  for(const idea of ideas)for(const part of parts){
    const file=path.join(dir,idea.name,part.id+'.mid');
    if(fs.existsSync(file))throw Error('Files already exist; refusing overwrite');
    writeMidi(file,idea.notes[part.id],bpm);
    if(readMidi(file).notes.length!==idea.notes[part.id].length)throw Error('MIDI file readback failed');
  }
  fs.writeFileSync(path.join(dir,'score.json'),JSON.stringify({bpm,key:'E natural minor',bars:8,kit,parts,ideas},null,2));
  fs.writeFileSync(path.join(dir,'README.md'),'# Feisty Starters\n\n140 BPM, E minor. Three original eight-bar sketches; four separate MIDI parts each.\n\n'+ideas.map(i=>i.name+': '+i.desc+' Progression: '+i.chords.join(' - ')).join('\n\n')+'\n\nFactory 909 Core Kit, Analog Organ Bass, Electric MKI Mellow, Drift Chirp Pluck. MIDI drums use the mapped 909 Core Kit pads. Files contain notes, not sound. Save the Live set with File > Save Live Set As to retain the loaded instruments. No audio bounce or listening acceptance claimed.\n');
  if(process.argv.includes('--files-only'))return {dir,ideas:3,midiFiles:12};
  return withLive(async live=>{
    if(await live.song.get('is_playing') || await live.song.get('record_mode'))throw Error('Transport busy');
    if(Math.abs(await live.song.get('tempo')-bpm)>0.01)throw Error('Set tempo differs from 140');
    const before=await live.song.get('tracks');let end=0;
    for(const t of before){
      if((await t.get('name')).startsWith('FEISTY -'))throw Error('Existing starter tracks; refusing duplicate');
      for(const c of await t.get('arrangement_clips'))end=Math.max(end,await c.get('end_time'));
    }
    const start=end?Math.ceil((end+4)/32)*32:0;
    const receipt:any={bpm,key:'E minor',startBeat:start,tracks:[],ideas:ideas.map((s,i)=>({name:s.name,startBar:start/4+i*8+1,endBar:start/4+i*8+8}))};
    await live.song.beginUndoStep();
    try{
      for(const part of parts){
        const t=await live.song.createMidiTrack(-1);
        await t.set('name',part.name);await t.set('arm',false);await t.set('color_index',part.color);
        const row:any={id:t.raw.id,name:part.name,clips:[]};receipt.tracks.push(row);
        fs.writeFileSync(path.join(dir,'build-progress.json'),JSON.stringify(receipt,null,2));
        await loadOnTrack(live,t,part.root as Root,part.preset);
        await(await(await t.get('mixer_device')).get('volume')).set('value',part.volume);
        for(const [i,idea] of ideas.entries()){
          const notes=idea.notes[part.id],c=await t.createMidiClip(start+i*beats,beats);
          await c.setNotes(notes.map(n=>({...n,muted:false})));
          await c.set('name',idea.name+' | '+part.id+' | Em 140');await c.set('color_index',[9,25,17][i]);
          const actual=(await c.getNotes(0,0,beats,128)).sort((a,b)=>a.time-b.time || a.pitch-b.pitch);
          if(actual.length!==notes.length || actual.some((n,j)=>n.pitch!==notes[j].pitch || n.velocity!==notes[j].velocity || Math.abs(n.time-notes[j].time)>0.001 || Math.abs(n.duration-notes[j].duration)>0.001))throw Error('Live note mismatch');
          row.clips.push({id:c.raw.id,notes:actual.length,verified:true});
        }
        console.log('Created and verified '+part.name);
      }
      await live.song.set('loop_start',start);await live.song.set('loop_length',beats);await live.song.set('loop',true);
      await live.song.set('current_song_time',start);await live.application.view.showView('Arranger');
      fs.writeFileSync(path.join(dir,'live-receipt.json'),JSON.stringify(receipt,null,2));
      return receipt;
    }finally{await live.song.endUndoStep();}
  });
}
main().then(x=>{print(x);process.exit(0);}).catch(e=>{console.error(e);process.exit(1);});
