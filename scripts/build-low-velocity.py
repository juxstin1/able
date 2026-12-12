"""Render an eight-bar low acceleration at 128 BPM; original synthesis only."""
from pathlib import Path
import array, json, math, struct, sys, wave

DEST = Path(__file__).resolve().parents[1] / 'project-files' / (sys.argv[1] if len(sys.argv)>1 else 'Low Velocity - 128 G')
DEST.mkdir(parents=True, exist_ok=True)
SR, BPM = 48000, 128
BEAT = 60 / BPM
N = round(32 * BEAT * SR)
pulse = array.array('d', [0]) * N
sub = array.array('d', [0]) * N
notes = []
freq = 440 * 2 ** ((43-69)/12)
sections = [(0,8,1),(8,16,.5),(16,24,.25),(24,28,1/6),(28,31.5,.125)]
for start,end,step in sections:
    for j in range(round((end-start)/step)):
        beat = start + j*step
        progress = beat/31.5
        decay = .100 - .060*progress
        length = min(.27, step*BEAT*.88, (31.5-beat)*BEAT)
        samples = round(length*SR)
        offset = round(beat*BEAT*SR)
        gain = 10**((-3+3*progress)/20)
        notes.append(dict(pitch=43,time=beat,duration=length/BEAT,velocity=100))
        for k in range(samples):
            t = k/SR
            phase = 2*math.pi*freq*t
            # Saturated sine plus a quiet low harmonic; no upward pitch sweep.
            raw = math.tanh(1.58*math.sin(phase)) / math.tanh(1.58)
            env = min(1,t/.003)*math.exp(-t/decay)*min(1,(length-t)/.012)
            pulse[offset+k] += raw*env*gain
# Low-pass the saturated pulse at 450 Hz, four cascaded one-poles.
a = 1-math.exp(-2*math.pi*450/SR)
states = [0.0]*4
for i,x in enumerate(pulse):
    for j in range(4):
        states[j] += a*(x-states[j])
        x = states[j]
    pulse[i] = x
cut = round(31.5*BEAT*SR)
for i in range(cut):
    t = i/SR
    env = min(1,t/.15)*min(1,(cut-i)/SR/.06)
    sub[i] = math.sin(2*math.pi*freq/2*t)*env*(.75+.25*i/cut)
for signal,db in [(pulse,-12),(sub,-20)]:
    scale = 10**(db/20)/max(abs(v) for v in signal)
    for i in range(N): signal[i] *= scale
for i in range(cut,N): pulse[i]=0
mix = array.array('d',(x+y for x,y in zip(pulse,sub)))
def write(name,signal):
    pcm=array.array('h',(round(max(-1,min(1,v))*32767) for v in signal))
    if sys.byteorder != 'little': pcm.byteswap()
    with wave.open(str(DEST/name),'wb') as w:
        w.setparams((1,2,SR,0,'NONE','not compressed')); w.writeframes(pcm.tobytes())
for name,signal in [('Low Pulse.wav',pulse),('Sub Weight.wav',sub),('Low Velocity - Preview.wav',mix)]: write(name,signal)
def vlq(n):
    b=[n&127]; n>>=7
    while n: b.insert(0,(n&127)|128); n>>=7
    return bytes(b)
events=[]
for n in notes:
    events += [(round(n['time']*960),bytes([0x90,43,100])),(round((n['time']+n['duration'])*960),bytes([0x80,43,0]))]
body=b'\x00\xff\x51\x03'+round(60000000/BPM).to_bytes(3,'big')+b'\x00\xff\x58\x04\x04\x02\x18\x08'
last=0
for tick,data in sorted(events): body+=vlq(tick-last)+data; last=tick
body+=vlq(32*960-last)+b'\xff\x2f\x00'
(DEST/'Low Pulse.mid').write_bytes(b'MThd'+struct.pack('>IHHH',6,0,1,960)+b'MTrk'+struct.pack('>I',len(body))+body)
report=dict(bpm=BPM,bars=8,seconds=N/SR,root='G provisional; intro not loaded',pulseHz=freq,subHz=freq/2,notes=notes,sections=sections,peakDb=20*math.log10(max(abs(x) for x in mix)),finalSilenceBeats=.5,sampleRate=SR)
assert len(notes)==108
assert max(abs(v) for v in mix)<1
assert all(v==0 for v in mix[cut:])
(DEST/'score.json').write_text(json.dumps(report,indent=2))
(DEST/'README.md').write_text('Eight-bar low build, 128 BPM, provisional G. Low Pulse.wav + Sub Weight.wav are aligned stems; Preview.wav is their sum. MIDI is the editable pulse rhythm. Quarter notes > eighths > sixteenths > sixteenth triplets > thirty-seconds. Last half beat is silent. Original local synthesis, no samples. Root was not matched to the absent intro.\n')
print(json.dumps({k:v for k,v in report.items() if k not in ('notes','sections')},indent=2))
