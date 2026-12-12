import {withLive,track} from '../lib/live.js';
import {addChain} from '../lib/graph.js';
const timer=setTimeout(()=>process.exit(1),20000);
try{
await withLive(async live=>{
 const t=await track(live,'LOW VELOCITY - Serum Arp');
 const arp=(await t.get('devices'))[0];
 const ps=await arp.get('parameters');
 const rate=ps.find(p=>p.raw.name==='Synced Rate')!;
 await (await track(live,'LOW VELOCITY - PLAY FROM BAR 1')).set('mute',true);
 await live.song.set('back_to_arranger',0);
 if(!(await live.song.get('is_playing')))await live.song.set('current_song_time',0);
 console.log(JSON.stringify({rate:await rate.get('value'),notes:await (await t.get('arrangement_clips'))[0].get('notes' as never),playing:await live.song.get('is_playing')}));
});
addChain({context:'Low velocity held G, manual arp rate into Serum 2; patch not configured',nodes:[{ref:'arpeggiator',slot:'source'},{ref:'serum2',slot:'source'}]});
clearTimeout(timer);process.exit(0);
}catch(e){console.error(e);clearTimeout(timer);process.exit(1);}
