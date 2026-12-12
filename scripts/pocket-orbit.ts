// Build eight bars of interlocking broken percussion, sub and FM chords; no playback.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {withLive} from '../lib/live.js';
import {loadOnTrack} from '../lib/browser.js';
import {padsFor} from '../lib/kits.js';
import {writeMidi,readMidi,type Note} from '../lib/midi.js';
import {setParams} from '../lib/song.js';
const dir=path.resolve('project-files/Pocket Orbit - 123');
fs.mkdirSync(dir,{recursive:true});
const kit=padsFor('909 Core Kit.adg');
for(const role of ['kick','clap','rim','chat','ohat'])assert(!kit.missing.includes(role),`Missing ${role}`);
assert(kit.file,'Kit was not found');
const p=kit.pads;
const drums:Note[]=[],bass:Note[]=[],keys:Note[]=[];
const hit=(dest:Note[],pitch:number,time:number,velocity:number,duration=.10)=>dest.push({pitch,time,velocity,duration});
const kicks=[[0,1.75,3.25],[0,.75,2.5],[0,1.5,2.75],[0,2.25,3.5],[0,1.75,3],[.5,2,3.25],[0,1.5,2.75],[0,1.75]];
const roots=[31,31,34,34,29,29,31,31];
for(let b=0;b<8;b++){
 const base=b*4;
 kicks[b].forEach((t,i)=>hit(drums,p.kick,base+t,i===0?110:94));
 // One strong backbeat per bar, with an answering clap in alternate bars.
 hit(drums,p.clap,base+2.025,94);
 if(b%2===1&&b!==7)hit(drums,p.clap,base+3.52,62);
 const hats=b%2===0?[.5,1.28,2.5,3.28]:[.28,1.5,2.78,3.5];
 hats.forEach((t,i)=>{if(b!==7||t<2.75)hit(drums,p.chat,base+t,[55,35,69,42][i],.06);});
 if(b===1||b===5)hit(drums,p.ohat,base+3.02,49,.18);
 // Bass waits until just after the kick; eighth-bar stop exposes the pickup.
 const phrase=b%2===0?[[.52,.54,0],[2.30,.29,7],[3.55,.28,0]]:[[1.04,.80,0],[2.86,.32,10],[3.60,.23,7]];
 for(const [at,len,interval] of phrase)if(b!==7||at<2)hit(bass,roots[b]+interval,base+at,92,len);
 const chord=b<2?[58,62,69]:b<4?[57,60,65]:b<6?[57,60,67]:[58,62,69];
 // Rootless ninth/seventh colors, appearing as a small call-and-response motif.
 const stabs=b%2===0?[[1.08,.23],[3.00,.16]]:[[.30,.15],[2.68,.32]];
 for(const [at,len] of stabs)if(b!==7||at<2)chord.forEach((n,i)=>hit(keys,n,base+at+i*.008,65-i*6,len));
}
// A three-sixteenth rim cycle walks through the four-beat bar; some hits breathe.
for(let step=0;step<42;step++){
 const at=.25+step*.75;
 if(at>=30.5||step%7===5)continue;
 hit(drums,p.rim,at+(step%2?.018:0),step%4===0?72:44,.06);
}
hit(drums,p.rim,31.25,49,.06);hit(drums,p.rim,31.55,64,.06);hit(drums,p.chat,31.78,43,.05);
const parts=[{name:'ORBIT - Broken Drums',notes:drums,type:'drums',level:.70},
 {name:'ORBIT - Sub Answers',notes:bass,type:'bass',level:.72},
 {name:'ORBIT - Glass Hook',notes:keys,type:'keys',level:.60}];
const timer=setTimeout(()=>{console.error('Timed out; inspect before retrying.');process.exit(1);},60000);
try{
await withLive(async live=>{
 assert(!(await live.song.get('record_mode'))&&!(await live.song.get('session_record')),'Recording active');
 assert(!(await live.song.get('is_playing')),'Transport is playing');
 const existing=await live.song.get('tracks');
 assert(!existing.some(t=>t.raw.name.startsWith('ORBIT -')),'Already built');
 let end=0;for(const t of existing)for(const c of await t.get('arrangement_clips'))end=Math.max(end,c.raw.end_time);
 const start=end===0?0:Math.ceil(end/32)*32+4;
 const bpm=await live.song.get('tempo');
 for(const part of parts){
  part.notes.sort((a,b)=>a.time-b.time||a.pitch-b.pitch);
  assert(part.notes.every(n=>n.time>=0&&n.time+n.duration<=32));
  const file=writeMidi(path.join(dir,part.name.replace('ORBIT - ','')+'.mid'),part.notes,bpm,960);
  assert.equal(readMidi(file).notes.length,part.notes.length);
 }
 fs.writeFileSync(path.join(dir,'score.json'),JSON.stringify({bpm,startBeat:start,bars:8,key:'G minor',kit,parts},null,2));
 const receipts=[];
 for(const part of parts){
  const t=await live.song.createMidiTrack(-1);await t.set('name',part.name);await t.set('arm',false);
  await (await (await t.get('mixer_device')).get('volume')).set('value',part.level);
  if(part.type==='drums')await loadOnTrack(live,t,'drums',['909 Core Kit.adg']);
  else{
   await loadOnTrack(live,t,'instruments',['Operator']);
   const common={'Osc-A On':1,'Osc-A Wave':0,'Osc-A Level':1,'Osc-B On':0,'Osc-C On':0,'Osc-D On':0,'Pe On':0,'LFO On':0,'Glide On':0,'Spread':0,'Ae Attack':.10,'Ae Release':.18,'Ae Sustain':0,'Ae Decay':.38,'Filt < Key':0,'Filter Res':.05};
   const patch=part.type==='bass'?{...common,'Ae Sustain':.65,'Ae Decay':.3,'Filter On':0}:
    {...common,'Osc-B On':1,'Osc-B Level':.40,'B Coarse':3,'Be Sustain':0,'Be Decay':.32,'Be Release':.15,'Filter On':1,'Filter Freq':.65,'Ae Decay':.43};
   const missing=await setParams(t,'Operator',patch);assert.equal(missing.length,0,missing.join(','));
  }
  const c=await t.createMidiClip(start,32);
  await c.setNotes(part.notes.map(n=>({...n,muted:false})));
  await c.set('name',`${part.name} - 8 bars`);
  const actual=await c.get('notes' as never) as Note[];
  assert.equal(actual.length,part.notes.length);
  for(const n of part.notes)assert(actual.some(a=>a.pitch===n.pitch&&a.velocity===n.velocity&&Math.abs(a.time-n.time)<.003&&Math.abs(a.duration-n.duration)<.003));
  receipts.push({trackId:t.raw.id,track:part.name,notes:actual.length,start:await c.get('start_time'),end:await c.get('end_time'),devices:(await t.get('devices')).map(d=>d.raw.name)});
  fs.writeFileSync(path.join(dir,'live-progress.json'),JSON.stringify(receipts,null,2));
 }
 await live.song.set('back_to_arranger',0);await live.song.set('current_song_time',start);
 await live.song.set('loop_start',start);await live.song.set('loop_length',32);await live.song.set('loop',true);
 await live.application.view.showView('Arranger');
 const result={bpm,startBar:start/4+1,endBar:start/4+9,tracks:receipts,playing:await live.song.get('is_playing'),verification:'MIDI notes and devices read back; no playback test'};
 fs.writeFileSync(path.join(dir,'live-receipt.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
});clearTimeout(timer);process.exit(0);
}catch(e){console.error(e);clearTimeout(timer);process.exit(1);}
