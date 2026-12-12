import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {withLive} from '../lib/live.js';
import {loadOnTrack} from '../lib/browser.js';
import {writeMidi} from '../lib/midi.js';
const dir=path.resolve('project-files/Low Velocity - Serum');
fs.mkdirSync(dir,{recursive:true});
const timer=setTimeout(()=>process.exit(1),45000);
try{
await withLive(async live=>{
 assert(!(await live.song.get('record_mode')));
 const tracks=await live.song.get('tracks');
 assert(!tracks.some(t=>t.raw.name==='LOW VELOCITY - Serum Arp'),'Already created');
 const notes=[{pitch:43,time:0,duration:31.5,velocity:100}];
 writeMidi(path.join(dir,'Held G - 8 bars.mid'),notes,128);
 const t=await live.song.createMidiTrack(-1);
 await t.set('name','LOW VELOCITY - Serum Arp');
 await t.set('arm',false);
 await (await (await t.get('mixer_device')).get('volume')).set('value',.65);
 await loadOnTrack(live,t,'midi_effects',['Arpeggiator']);
 await loadOnTrack(live,t,'plugins',['VST3','Xfer Records','Serum 2']);
 const c=await t.createMidiClip(0,32);
 await c.setNotes(notes.map(n=>({...n,muted:false})));
 await c.set('name','Held G - adjust Arp Rate');
 const devices=[];
 for(const d of await t.get('devices')){
  const params=[];
  for(const p of await d.get('parameters'))params.push({name:await p.get('name'),min:await p.get('min'),max:await p.get('max'),value:await p.get('value')});
  devices.push({name:await d.get('name'),params});
 }
 await live.song.view.set('selected_track',t.raw.id);
 await live.application.view.showView('Detail/DeviceChain');
 fs.writeFileSync(path.join(dir,'setup.json'),JSON.stringify({trackId:t.raw.id,devices},null,2));
 console.log(JSON.stringify(devices,null,2));
});clearTimeout(timer);process.exit(0);
}catch(e){console.error(e);clearTimeout(timer);process.exit(1);}
