// Compose on the Serum instance already loaded in Live. Never replaces a preset or an existing clip.
// usage: tsx scripts/floating-serum-bass.ts inspect|build|check
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { withLive, track, print } from '../lib/live.js';
import { writeMidi, readMidi, type Note } from '../lib/midi.js';
import { peakLevels } from '../lib/song.js';
import { ROOT } from '../lib/paths.js';

const DIR = path.join(ROOT, 'project-files', 'Float - Serum Bass 2026-09-11');
const NAME = 'FLOAT - B minor - 8 bars';
const TRACK = '1-Serum 2';
const BEATS = 32;
const mode = process.argv[2] ?? 'inspect';
const save = (file: string, value: unknown) => {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, file), JSON.stringify(value, null, 2) + '\n');
};

// MIDI 35 = B at 61.7 Hz before the patch's own oscillator transposition.
// Two-bar calls and answers over B - G - D - A. Strong roots, soft pickups,
// intentional gaps and a longer rising answer; swing is written into the note times.
const bars: [number, number, number, number][][] = [
  [[35,0.5,0.79,105],[35,1.54,0.36,84],[42,2.29,0.34,91],[47,2.79,0.69,96],[42,3.56,0.28,78]],
  [[35,0.5,1.13,101],[38,1.79,0.32,88],[42,2.29,0.67,94],[49,3.04,0.42,83],[47,3.58,0.29,76]],
  [[31,0.5,0.81,104],[31,1.54,0.34,83],[38,2.29,0.34,91],[43,2.79,0.68,95],[38,3.56,0.27,77]],
  [[31,0.5,1.15,100],[35,1.79,0.33,86],[38,2.29,0.64,93],[42,3.04,0.43,84],[40,3.58,0.29,77]],
  [[38,0.5,0.8,104],[38,1.54,0.35,85],[45,2.29,0.34,92],[50,2.79,0.69,97],[45,3.56,0.27,78]],
  [[38,0.5,1.13,100],[42,1.79,0.33,87],[45,2.29,0.65,93],[52,3.04,0.42,85],[50,3.58,0.29,77]],
  [[33,0.5,0.8,105],[33,1.54,0.35,84],[40,2.29,0.34,91],[45,2.79,0.68,95],[40,3.56,0.27,77]],
  [[33,0.5,1.16,101],[40,1.79,0.32,87],[45,2.29,0.42,93],[42,2.79,0.41,87],[38,3.29,0.23,80],[37,3.66,0.22,73]],
];
const notes: Note[] = bars.flatMap((bar, b) => bar.map(([pitch,time,duration,velocity]) =>
  ({pitch,time:b*4+time,duration,velocity})));
const pcs = new Set([11,1,2,4,6,7,9]);
for (const [i,n] of notes.entries()) {
  assert(pcs.has(n.pitch % 12));
  assert(n.time >= 0 && n.duration > 0 && n.time + n.duration <= BEATS);
  assert(n.velocity >= 1 && n.velocity <= 127);
  if (i) assert(notes[i-1].time + notes[i-1].duration <= n.time + 1e-6, 'Unexpected polyphonic bass overlap');
}

const result = await withLive(async live => {
  const t = await track(live, TRACK);
  const devices = await t.get('devices');
  const serum = devices.find(d=>d.raw.name === 'Serum 2');
  assert(serum, 'The expected Serum 2 instance is missing');
  const parameterState = async () => Promise.all((await serum.get('parameters')).map(async p=>
    ({id:p.raw.id,name:await p.get('name'),value:await p.get('value')})));
  const transport = async () => ({
    tempo:await live.song.get('tempo'), numerator:await live.song.get('signature_numerator'),
    denominator:await live.song.get('signature_denominator'), root:await live.song.get('root_note'),
    scale:await live.song.get('scale_name'), playing:await live.song.get('is_playing'),
    recording:await live.song.get('record_mode'), sessionRecord:await live.song.get('session_record'),
    loop:await live.song.get('loop'), loopStart:await live.song.get('loop_start'),
    loopLength:await live.song.get('loop_length'), position:await live.song.get('current_song_time'),
    backToArranger:await live.song.get('back_to_arranger')
  });
  if (mode === 'inspect') {
    const before = {transport:await transport(), track:{...t.raw,
      arm:await t.get('arm'), monitor:await t.get('current_monitoring_state'),
      devices:devices.map(d=>d.raw), parameters:await parameterState(),
      volume:await (await (await t.get('mixer_device')).get('volume')).get('value'),
      clips:(await t.get('arrangement_clips')).map(c=>c.raw)},
      otherTracks:(await live.song.get('tracks')).filter(x=>x.raw.id!==t.raw.id).map(x=>x.raw)};
    save('before.json', before);
    return before;
  }
  if (mode === 'build') {
    const before = JSON.parse(fs.readFileSync(path.join(DIR,'before.json'),'utf8'));
    assert.equal(t.raw.id,before.track.id,'Set changed since inspection');
    assert.equal(serum.raw.id,before.track.devices[0].id,'Serum instance changed');
    const state = await transport();
    assert(!state.recording && !state.sessionRecord,'Recording is active');
    assert.equal(state.numerator,4); assert.equal(state.denominator,4);
    assert.equal(state.tempo,before.transport.tempo);
    const clips = await t.get('arrangement_clips');
    assert(!clips.some(c=>c.raw.start_time<BEATS && c.raw.end_time>0),'Occupied Arrangement range');
    for(const slot of await t.get('clip_slots')) assert(!await slot.get('has_clip'),'Session clip appeared; inspect first');
    const parametersBefore = await parameterState();
    const midi = writeMidi(path.join(DIR,`Float - B minor - ${state.tempo.toFixed(2)} BPM.mid`),notes,state.tempo);
    const roundTrip = readMidi(midi);
    assert.equal(roundTrip.notes.length,notes.length);
    const score = {title:NAME,bpm:state.tempo,bars:8,beats:BEATS,key:'B minor',
      roots:['B','G','D','A'],notes,source:{trackId:t.raw.id,deviceId:serum.raw.id,
      preset:'Existing loaded Serum 2 state; no preset or synth parameter writes'},
      midi,brief:'Floating syncopated bass with two-bar call/answer phrases and gentle velocity accents'};
    save('score.json',score);
    await live.song.stopPlaying();
    await live.song.beginUndoStep();
    let clip;
    try {
      clip = await t.createMidiClip(0,BEATS);
      save('build-progress.json',{trackId:t.raw.id,clipId:clip.raw.id});
      await clip.setNotes(notes.map(n=>({...n,muted:false})));
      await clip.set('name',NAME);
      await clip.set('color_index',27);
      await clip.set('loop_start',0);
      await clip.set('loop_end',BEATS);
      await clip.set('looping',true);
      await live.song.set('loop_start',0);
      await live.song.set('loop_length',BEATS);
      await live.song.set('loop',true);
      await live.song.set('current_song_time',0);
      await live.song.set('back_to_arranger',0);
      await live.song.view.set('selected_track',t.raw.id);
      await live.song.view.set('detail_clip',clip.raw.id);
      await live.application.view.showView('Arranger');
      await live.application.view.showView('Detail/Clip');
    } finally {
      await live.song.endUndoStep();
      await live.song.stopPlaying();
    }
    const readback = (await clip.get('notes' as never)) as Note[];
    assert.equal(readback.length,notes.length);
    const expected=[...notes].sort((a,b)=>a.time-b.time);
    const actual=[...readback].sort((a,b)=>a.time-b.time);
    expected.forEach((n,i)=>{
      assert.equal(actual[i].pitch,n.pitch); assert.equal(actual[i].velocity,n.velocity);
      assert(Math.abs(actual[i].time-n.time)<0.0021);
      assert(Math.abs(actual[i].duration-n.duration)<0.0021);
    });
    assert.deepEqual(await parameterState(),parametersBefore);
    const receipt={trackId:t.raw.id,track:TRACK,clipId:clip.raw.id,name:NAME,startBar:1,endBar:8,
      noteCount:readback.length,deviceId:serum.raw.id,exposedSerumParametersUnchanged:true,
      synthParameterWrites:0,readbackPassed:true,stopped:!await live.song.get('is_playing'),midi};
    save('live-receipt.json',receipt);
    return receipt;
  }
  if(mode === 'check') {
    const receipt=JSON.parse(fs.readFileSync(path.join(DIR,'live-receipt.json'),'utf8'));
    assert.equal(t.raw.id,receipt.trackId);
    assert((await t.get('arrangement_clips')).some(c=>c.raw.id===receipt.clipId));
    assert(!await live.song.get('record_mode') && !await live.song.get('session_record'));
    const bpm=await live.song.get('tempo');
    let peaks;
    try {
      await live.song.stopPlaying();
      await live.song.set('current_song_time',0);
      await live.song.startPlaying();
      peaks=(await peakLevels(live,[t],BEATS*60000/bpm+300,40)).map(p=>({name:p.name,meterPeak:p.peak}));
    } finally {
      await live.song.stopPlaying();
      await live.song.set('current_song_time',0);
    }
    const check={bpm,bars:8,peaks,signalPresent:peaks[0].meterPeak>0,
      belowClipping:peaks.every(p=>p.meterPeak<0.999),stopped:!await live.song.get('is_playing'),
      note:'Live meter verification, not an audio listening assessment.'};
    save('playback-check.json',check);
    return check;
  }
  throw new Error('usage: floating-serum-bass.ts inspect|build|check');
});
print(result);
process.exit(0);
