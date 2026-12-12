"""Build Lost: 64 bars at 135 BPM using the open set's chord/fill/riser and local drum/bass samples."""
from pathlib import Path
import json,hashlib,shutil,subprocess,math
import numpy as np
import soundfile as sf
from scipy.signal import butter,sosfilt,resample_poly,find_peaks

P=Path(__file__).resolve().parent
D=Path.home()/'Downloads'
SR=44100; BPM=135; BEAT=60/BPM; BAR=4*BEAT; N=round(64*BAR*SR)
S=P/'Samples'/'Imported'; R=P/'Samples'/'Arranged'; S.mkdir(parents=True,exist_ok=True);R.mkdir(parents=True,exist_ok=True)
sources={
 'chords':('DS_DARBY_138_synth_chords_lost_alt_Bbmin (3).wav',138,8),
 'bass':('STCR2_SG3_137_Synth_Bass_Deeper_A#min.wav',137,4),
 'drums':('DS_SG_140_drum_full_good_time.wav',140,4),
 'tops':('DS_DARBY_136_drum_top_buddy_tight.wav',136,4),
 'fill':('DS_SG_138_drum_fill_whiskey.wav',138,1),
 'riser':('ESM_Reverse_Thin_Riser_Build_Up_Building_Fat_Heavy_Cinematic_Trailer_Movie_Transition.wav',None,2),
}
def idx(bars):return round(bars*BAR*SR)
def db(x):return 10**(x/20)
def fade(y,sec=.003):
 y=y.copy();n=min(round(sec*SR),len(y)//2)
 if n:y[:n]*=np.linspace(0,1,n)[:,None];y[-n:]*=np.linspace(1,0,n)[:,None]
 return y
def filt(y,f,kind='lowpass',order=3):return sosfilt(butter(order,f,kind,fs=SR,output='sos'),y,axis=0).astype('float32')
def level(y,rms,peak):
 active=np.max(abs(y),axis=1)>max(np.max(abs(y))*.04,1e-7)
 gain=min(db(rms)/max(np.sqrt(np.mean(y[active]**2)),1e-8),db(peak)/max(np.max(abs(y)),1e-8))
 return y*gain
def sweep(y,start,end):
 # Crossfade between parallel filters at logarithmic cutoffs; keeps state continuous.
 freqs=np.geomspace(min(start,end),max(start,end),10)
 phase=np.linspace(0,len(freqs)-1,len(y))
 if end<start:phase=phase[::-1]
 out=np.zeros_like(y)
 for j,f in enumerate(freqs):out+=filt(y,float(f))*np.maximum(0,1-abs(phase-j))[:,None]
 return out
audio={}; hashes={}
for key,(name,bpm,bars) in sources.items():
 src=D/name;dest=S/name
 if not dest.exists():shutil.copy2(src,dest)
 digest=hashlib.sha256(src.read_bytes()).hexdigest();assert hashlib.sha256(dest.read_bytes()).hexdigest()==digest
 hashes[key]={'original':str(src),'copy':str(dest),'sha256':digest}
 info=sf.info(dest);rate=BPM/bpm if bpm else info.duration/(bars*BAR)
 tmp=R/f'prepared-{key}.wav'
 subprocess.run(['ffmpeg','-v','error','-y','-i',str(dest),'-af',f'rubberband=tempo={rate:.12f}:pitch=1:pitchq=quality','-ar',str(SR),'-ac','2','-c:a','pcm_f32le',str(tmp)],check=True)
 y,_=sf.read(tmp,dtype='float32',always_2d=True);n=idx(bars)
 y=np.pad(y,((0,max(0,n-len(y))),(0,0)))[:n]
 audio[key]=fade(y)
audio['chords']=level(filt(audio['chords'],150,'highpass'),-21,-10)
audio['bass']=level(filt(audio['bass'],32,'highpass'),-18,-7)
# Keep deep bass centered while retaining a little width above 140 Hz.
low=filt(audio['bass'],140);audio['bass']+=low.mean(axis=1,keepdims=True)-low
audio['drums']=level(filt(audio['drums'],28,'highpass'),-17,-5)
audio['tops']=level(filt(audio['tops'],1800,'highpass'),-29,-17)
audio['fill']=level(filt(audio['fill'],80,'highpass'),-21,-9)
audio['riser']=level(filt(audio['riser'],450,'highpass'),-29,-18)
lanes={k:np.zeros((N,2),dtype='float32') for k in ['Chords - Lost','Bass - Deeper','Drums - Good Time','Shuffle - Buddy','Whiskey Fills','Riser','Chord Echoes']}
def place(lane,y,bar,gain=0):
 a=idx(bar-1);b=min(N,a+len(y));lanes[lane][a:b]+=y[:b-a]*db(gain)
def repeat(key,bars):
 y=audio[key];return np.tile(y,(math.ceil(idx(bars)/len(y)),1))[:idx(bars)].copy()
def gap(y,beats=1):
 n=round(beats*BEAT*SR);y[-n:]=0
 f=round(.006*SR);y[-n-f:-n]*=np.linspace(1,0,f)[:,None]
 return y
def duck(y,start_bar):
 # Duck from detected drum kick transients, not from a guessed four-on-the-floor grid.
 drum=repeat('drums',math.ceil(len(y)/idx(1)))[:len(y)]
 low=filt(drum,115);energy=np.mean(low**2,axis=1)
 env=np.convolve(energy,np.ones(441)/441,mode='same')
 peaks,_=find_peaks(env,height=max(env)*.24,distance=round(.24*BEAT*SR),prominence=max(env)*.07)
 gain=np.ones(len(y))
 for p in peaks:
  a=max(0,p-round(.012*SR));b=min(len(y),a+round(.19*SR))
  gain[a:b]=np.minimum(gain[a:b],.30+.70*(np.linspace(0,1,b-a)**.65))
 return y*gain[:,None]

# Intro: the user's filtered chord idea, then a restrained rhythmic pickup.
intro=sweep(repeat('chords',8),450,6500);intro*=np.linspace(.40,.90,len(intro))[:,None]
place('Chords - Lost',gap(intro,.5),1)
place('Shuffle - Buddy',gap(repeat('tops',4),.5),5,-3)
place('Bass - Deeper',gap(filt(repeat('bass',4),650),1),5,-12)

for start in (9,17,41,49):
 c=duck(repeat('chords',8),start)
 b=duck(repeat('bass',8),start)
 d=repeat('drums',8)
 if start in (17,49):
  # Let the existing fill answer the phrase, with a half-beat breath before the next section.
  d[-idx(1):]*=.55;gap(d,.5);gap(b,1);gap(c,.5)
 elif start==41:
  # The return lands cleanly before the extra shuffle enters.
  pass
 place('Chords - Lost',c,start,0 if start<40 else .5)
 place('Bass - Deeper',b,start,0 if start<40 else .4)
 place('Drums - Good Time',d,start)
 if start in (17,41,49):place('Shuffle - Buddy',gap(repeat('tops',8),.5),start,-2 if start==41 else 0)

# Breakdown: remove the low end, let the same hook breathe, then reopen over eight bars.
br=sweep(repeat('chords',8),1700,600);place('Chords - Lost',br,25,-1.5)
build=sweep(repeat('chords',8),700,10500);place('Chords - Lost',gap(build,1),33,-1)
place('Shuffle - Buddy',gap(repeat('tops',8),1),33,-2)
place('Drums - Good Time',gap(filt(repeat('drums',4),380,'highpass'),1),37,-4)
place('Bass - Deeper',gap(filt(repeat('bass',4),450),2),37,-9)

# Phrase punctuation uses the user's Whiskey fill and cinematic riser.
for bar in (8,24,40,56):place('Whiskey Fills',gap(repeat('fill',1),.25 if bar!=40 else .75),bar,-2 if bar==8 else -1)
for bar in (7,39):place('Riser',repeat('riser',2),bar)

# Original chord-derived echoes: sparse stereo tail at the break and final cadence.
for bar in (24,40,56,62):
 fragment=audio['chords'][-round(BEAT*SR*.75):].copy()
 fragment=filt(fragment,2200)
 for j in range(1,6):
  dest=(bar-1)*4+3+j*.75
  a=round(dest*BEAT*SR);end=min(a+len(fragment),N)
  if a>=N:break
  echo=fragment[:end-a]*db(-8-j*3)
  echo[:,j%2]*=.4
  lanes['Chord Echoes'][a:end]+=fade(echo,.015)

# Outro: four bars of groove, two bars of the hook, then a two-bar fade of its tail.
out=sweep(repeat('chords',8),6000,350)
out*=np.r_[np.ones(idx(4)),np.linspace(1,0,idx(8)-idx(4))][:,None]
place('Chords - Lost',out,57,-1)
place('Drums - Good Time',repeat('drums',4),57,-1)
place('Bass - Deeper',gap(repeat('bass',4),1),57,-2)
top=repeat('tops',6);top[-idx(2):]*=np.linspace(1,0,idx(2))[:,None];place('Shuffle - Buddy',top,57,-3)
for lane in lanes.values():lane[-round(.1*SR):]*=np.linspace(1,0,round(.1*SR))[:,None]

mix=sum(lanes.values()); peak=float(np.max(abs(resample_poly(mix,4,1,axis=0))))
gain=min(db(-1.3)/max(peak,1e-8),db(5))
for k in lanes:lanes[k]*=gain
mix*=gain
sf.write(P/'Lost - 64 Bars.wav',mix,SR,subtype='PCM_24')
score={'title':'Lost','bpm':BPM,'key':'Bb minor (sample label)','bars':64,'beats':256,'sample_rate':SR,'frames':N,'seconds':N/SR,'master_gain_db':20*np.log10(gain),'sources':hashes,'sections':[[1,8,'INTRO'],[9,24,'DROP 1'],[25,32,'BREAKDOWN'],[33,40,'BUILD'],[41,56,'DROP 2'],[57,64,'OUTRO']],'lanes':[]}
for i,(name,y) in enumerate(lanes.items()):
 clips=[]
 for bar in range(1,65,4):
  a,b=idx(bar-1),idx(bar+3);part=y[a:b]
  if np.max(abs(part))<1e-7:continue
  file=R/f'{i+1:02d}-{name.replace(" ","_")}-bar{bar:02d}.wav';sf.write(file,part,SR,subtype='PCM_24')
  clips.append({'bar':bar,'beats':16,'path':str(file),'frames':len(part)})
 score['lanes'].append({'name':name,'clips':clips,'peak_dbfs':float(20*np.log10(max(np.max(abs(y)),1e-12)))})
score['sample_peak_dbfs']=float(20*np.log10(np.max(abs(mix))))
score['true_peak_4x_dbtp']=float(20*np.log10(np.max(abs(resample_poly(mix,4,1,axis=0)))))
(P/'score.json').write_text(json.dumps(score,indent=2))
print(json.dumps({k:v for k,v in score.items() if k not in ('lanes','sources')},indent=2))
