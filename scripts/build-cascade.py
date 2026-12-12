"""Render "Cascade" - a Bb minor speed-garage track at 138 from Justin's downloaded samples.

Usage: python -I scripts/build-cascade.py [--edit] [--kick kick-tight.wav] [--drive 9]

Default is the 124-bar Extended Mix (3:36); --edit is the 76-bar radio edit (2:12). Both share
the section functions, so drop 1 - the one that got the keep - is the same audio in each.

The "Waterfalls" formula (138, minor, kick+bass first, build/gap/drop) built from the packs in
~/Downloads, kept to drop 1's palette: two basses, two chord loops, two tops, the choir only as drop
chops. A 29-sound version was binned as too many samples, the full choir as annoying. Bb minor because the DARBY 138 chord family and the
Deeper bass live there, and the 138 choir loop (labelled D#m) is the iv chord - it sits in Bb minor
untransposed.

Arrangement automation has no write API, so every move is baked here: filter sweeps, kick-keyed
ducking, gated choir chops, snare rolls, the one-beat gaps, risers and impacts. Every sound is its
own lane (Bass Deeper, Bass Hide, ...), never summed with another, and a lane only gets clips in the
bars it actually plays - so one sound can be muted or deleted without touching the rest.
stage-cascade.ts puts one Live track per lane, Warp off.
Writes project-files/Cascade - Bb minor 138/: Source/, Samples/<stamp> <version>/ (clips),
score-<version>.json (every clip), and "Cascade (Extended Mix).wav" / "(Radio Edit).wav" - every lane summed at
the planned faders through a soft clipper and a 4x-oversampled 1.5 ms lookahead limiter to -1 dBTP.

  extended: 1-16 DJ intro | 17-32 groove | 33-40 build | 41-56 drop 1 | 57-64 break | 65-72 build
            73-88 drop 2 | 89-92 break | 93-96 build | 97-112 drop 3 | 113-124 DJ outro
  edit:     1-8 intro | 9-16 groove | 17-24 build | 25-40 drop 1 | 41-44 break | 45-48 build
            49-64 drop 2 | 65-72 outro | 73-76 tail
"""
from __future__ import annotations
import argparse, json, shutil, subprocess, zipfile
from datetime import datetime
from pathlib import Path
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt, resample_poly, fftconvolve

args = argparse.ArgumentParser()
args.add_argument('--kick', default='kick-tight.wav', help='file from [99Sounds] 99 Drum Samples')
args.add_argument('--drive', type=float, default=9.0, help='dB into the master clipper')
args.add_argument('--edit', action='store_true', help='the 76-bar radio edit instead of the 124-bar extended mix')
opts = args.parse_args()

VERSION = 'edit' if opts.edit else 'extended'
BPM, SR, BARS = 138.0, 44100, 76 if opts.edit else 124
BEAT_S = 60 / BPM
BAR_S = 4 * BEAT_S
N = round(BARS * BAR_S * SR)
ROOT = Path(__file__).resolve().parent.parent
DL = Path.home() / 'Downloads'
DRUMZIP = DL / '[99Sounds] 99 Drum Samples.zip'
PROJ = ROOT / 'project-files' / 'Cascade - Bb minor 138'
SRC = PROJ / 'Source'
OUT = PROJ / 'Samples' / (datetime.now().strftime('%Y-%m-%d %H%M%S') + ' ' + VERSION)
OUT.mkdir(parents=True)
SRC.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(138)

# name: (download file, source bpm, semitones to Bb minor, bars at 138)
# Fragments says 138 but is 8.00 bars only at 140, like its pack mates.
LOOPS = {
    'choir':       ('AU_WD_138_choir_loop_yard_universal_D#min.wav', 138, 0, 8),
    'ch_break':    ('DARBY_138_chords_Bbmin_BREAKDOWN_16bar.wav', 138, 0, 16),
    'ch_dub':      ('DARBY_138_chords_Bbmin_DUB.wav', 138, 0, 8),
    'b_deeper':    ('STCR2_SG3_137_Synth_Bass_Deeper_A#min.wav', 137, 0, 4),
    'b_hide':      ('STCR2_SG2_138_Synth_Bass_Hide_DRY_Amin.wav', 138, +1, 4),
    'fragments':   ('STCR2_SG2_138_FX_Atmosphere_Fragments_A#.wav', 140, 0, 8),
    'd_goodtime':  ('DS_SG_140_drum_full_good_time.wav', 140, 0, 4),
    'top_respect': ('STCR2_SG2_136_Toploop_Respect.wav', 136, 0, 4),
    'laser':       ('DS_DARBY_138_synth_fill_control_laser.wav', 138, 0, 1),
}

def load(p: Path) -> np.ndarray:
    y, sr = sf.read(p, dtype='float32', always_2d=True)
    if sr != SR: y = resample_poly(y, SR // 100, sr // 100, axis=0).astype(np.float32)
    return y if y.shape[1] == 2 else np.repeat(y, 2, 1)

def fit(y: np.ndarray, bars: float) -> np.ndarray:
    n = round(bars * BAR_S * SR)
    y = y[:n] if len(y) >= n else np.pad(y, ((0, n - len(y)), (0, 0)))
    return fade(y.copy(), 64)

def fade(y: np.ndarray, f: int) -> np.ndarray:
    f = min(f, len(y) // 2)
    if f: y[:f] *= np.linspace(0, 1, f)[:, None]; y[-f:] *= np.linspace(1, 0, f)[:, None]
    return y

def norm(y: np.ndarray, rms_db=-18.0, ceiling_db=-1.0) -> np.ndarray:
    """Common reference so faders mean something: RMS of the audible part to -18, peak capped."""
    a = np.abs(y).max(1); loud = y[a > a.max() * 0.05] if a.max() > 0 else y
    g = 10 ** (rms_db / 20) / max(np.sqrt((loud ** 2).mean()), 1e-9)
    return y * min(g, 10 ** (ceiling_db / 20) / max(np.abs(y).max(), 1e-9))

def idx(bar: float, beat: float = 0) -> int:
    return round(((bar - 1) * 4 + beat) * BEAT_S * SR)

def stretch(src: Path, bpm: float, semi: float, crisp: bool) -> np.ndarray:
    tmp = OUT / f'_{src.stem}.wav'
    af = f'rubberband=tempo={BPM / bpm:.6f}:pitch={2 ** (semi / 12):.6f}:pitchq=quality' + (':transients=crisp' if crisp else '')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(src), '-af', af, '-ar', str(SR), '-c:a', 'pcm_f32le', str(tmp)], check=True)
    y = load(tmp); tmp.unlink(); return y

# ---- sources ----
L: dict[str, np.ndarray] = {}
sources = {}
for name, (f, bpm, semi, bars) in LOOPS.items():
    shutil.copy2(DL / f, SRC / f)
    L[name] = norm(fit(stretch(SRC / f, bpm, semi, name.startswith(('d_', 'top'))), bars))
    sources[name] = {'source': f, 'src_bpm': bpm, 'semitones': semi, 'bars': bars}

with zipfile.ZipFile(DRUMZIP) as z:
    def shot(name: str) -> np.ndarray:
        m = next(m for m in z.namelist() if m.endswith('/' + name))
        (SRC / name).write_bytes(z.read(m)); return load(SRC / name)
    kick = fade(shot(opts.kick)[: int(0.30 * SR)].copy(), 400)  # short tail: room for the bass
    snare, clap2 = shot('snare-punch.wav'), shot('clap-fat.wav')
    chat, ohat, crash = shot('hihat-plain.wav'), shot('openhat-tight.wav'), shot('crash-noise.wav')
for f in ('STCR_SG2_Clap_Inside.wav', 'STCR_SG2_Hat_Desire.wav', 'AB_HYP2_ravepuppy_fx_riser_risers.wav'):
    shutil.copy2(DL / f, SRC / f)
clap = load(SRC / 'STCR_SG2_Clap_Inside.wav')
n = min(len(clap), len(clap2)); clap = clap.copy(); clap[:n] += 0.6 * clap2[:n]
desire = load(SRC / 'STCR_SG2_Hat_Desire.wav')
riser = load(SRC / 'AB_HYP2_ravepuppy_fx_riser_risers.wav')

# ---- DSP ----
def filt(y: np.ndarray, kind: str, f0: float, f1: float | None = None, order=2, block=256) -> np.ndarray:
    """Butterworth whose cutoff moves log from f0 to f1 across y. Static if f1 is None."""
    if f1 is None: return sosfilt(butter(order, f0, kind, fs=SR, output='sos'), y, axis=0).astype(np.float32)
    out = np.empty_like(y); zi = None
    for s in range(0, len(y), block):
        fc = f0 * (f1 / f0) ** (s / max(len(y) - 1, 1))
        sos = butter(order, min(fc, SR * 0.45), kind, fs=SR, output='sos')
        if zi is None: zi = np.zeros((sos.shape[0], 2, y.shape[1]))
        out[s:s + block], zi = sosfilt(sos, y[s:s + block], axis=0, zi=zi)
    return out

def reverb(y: np.ndarray, secs=2.2, mix=0.35) -> np.ndarray:
    t = np.arange(int(secs * SR)) / SR
    ir = rng.standard_normal((len(t), 2)).astype(np.float32) * np.exp(-6.9 * t / secs)[:, None]
    ir = filt(ir, 'lowpass', 6000) / np.sqrt((ir ** 2).sum(0))
    wet = np.stack([fftconvolve(y[:, c], ir[:, c])[: len(y) + len(ir)] for c in range(2)], 1)
    dry = np.pad(y, ((0, len(wet) - len(y)), (0, 0)))
    return (dry * (1 - mix) + wet * mix * 3).astype(np.float32)

def echo(y: np.ndarray, beats=0.75, fb=0.45, taps=6) -> np.ndarray:
    d = round(beats * BEAT_S * SR); out = np.pad(y, ((0, d * taps), (0, 0)))
    for k in range(1, taps + 1):
        tap = y * fb ** k
        if k % 2: tap = tap[:, ::-1]  # ping-pong
        out[d * k:d * k + len(y)] += filt(tap, 'lowpass', 5000 / k ** 0.3)
    return out

def noise(bars: float) -> np.ndarray:
    return rng.standard_normal((round(bars * BAR_S * SR), 2)).astype(np.float32)

class Lane:
    """One sound, one track. Remembers where it was put so only those bars become clips."""
    def __init__(self, group: str): self.y = np.zeros((N, 2), np.float32); self.group = group; self.spans: list[tuple[int, int]] = []
    def put(self, y: np.ndarray, bar: float, beat: float = 0, g: float = 1.0):
        i = idx(bar, beat)
        if i < 0: y, i = y[-i:], 0
        seg = y[: N - i]; self.y[i:i + len(seg)] += seg * g; self.spans.append((i, i + len(seg)))
    def loop(self, y: np.ndarray, first: int, last: int, g: float = 1.0):
        step = len(y) / (BAR_S * SR); b = first
        while b <= last:
            self.put(y[: idx(last + 1) - idx(b)], b, 0, g); b += round(step)
    def region(self, first: float, last: float) -> slice:
        return slice(idx(first), idx(last + 1))
    def sweep(self, first: float, last: float, kind: str, f0: float, f1: float | None = None):
        r = self.region(first, last); self.y[r] = filt(self.y[r], kind, f0, f1)
    def ramp(self, first: float, last: float, g0: float, g1: float):
        r = self.region(first, last); n = r.stop - r.start
        self.y[r] *= np.linspace(g0, g1, n, dtype=np.float32)[:, None]
    def regions(self) -> list[tuple[int, int]]:
        """Bars this sound plays in, merged into contiguous (first, last) runs - one clip each."""
        bar_n = BAR_S * SR; on = set()
        for a, b in self.spans: on.update(range(int(a / bar_n + 0.05) + 1, int(np.ceil(b / bar_n - 0.05)) + 1))  # 0.05 bar: sample rounding and short tails don't claim a bar
        runs, start = [], None
        for bar in range(1, BARS + 2):
            if bar in on and start is None: start = bar
            if bar not in on and start is not None: runs.append((start, bar - 1)); start = None
        return runs

def bars_of(y: np.ndarray, a: int, b: int) -> np.ndarray:
    """Bars a..b (1-based, inclusive) of a rendered loop."""
    return y[idx(a):idx(b + 1)]

def hits(sample: np.ndarray, beats: list[float], bars: float, vel=None) -> np.ndarray:
    y = np.zeros((round(bars * BAR_S * SR), 2), np.float32)
    for k, bt in enumerate(beats):
        i = round(bt * BEAT_S * SR); seg = sample[: len(y) - i] * (vel[k] if vel else 1.0); y[i:i + len(seg)] += seg
    return y

def gate(y: np.ndarray, pattern: str) -> np.ndarray:
    """Speed-garage chop: 16th-grid gate over a sustained loop. 'x' open, '-' hold, '.' closed."""
    step = BEAT_S / 4 * SR; env = np.zeros(len(y), np.float32); f = int(0.004 * SR)
    for s in range(int(len(y) / step)):
        ch = pattern[s % len(pattern)]
        if ch == '.': continue
        a, b = round(s * step), round((s + 1) * step)
        env[a:b] = 1
        if ch == 'x': env[a:a + f] = np.linspace(0, 1, f)  # retrigger click-free
        nxt = pattern[(s + 1) % len(pattern)]
        if nxt != '-': env[max(b - f, a):b] *= np.linspace(1, 0, b - max(b - f, a))
    return y * env[:, None]

def stutter(y: np.ndarray, start_beat: float, slice_beats: float, bars: float, pitch_rise=0.0) -> np.ndarray:
    """Repeat one slice of y to fill `bars`, optionally rising in pitch across the run."""
    a = round(start_beat * BEAT_S * SR); sl = fade(y[a:a + round(slice_beats * BEAT_S * SR)].copy(), 80)
    out = np.zeros((round(bars * BAR_S * SR), 2), np.float32); reps = int(bars * 4 / slice_beats)
    for k in range(reps):
        s = sl
        if pitch_rise:
            ratio = 2 ** (pitch_rise * k / reps / 12)
            s = resample_poly(sl, 1000, round(1000 * ratio), axis=0).astype(np.float32)[: len(sl)]
        i = round(k * slice_beats * BEAT_S * SR); out[i:i + len(s)] += s[: len(out) - i]
    return out

def duck_env(kick_beats: list[float], depth_db=-14.0, release_beats=0.45) -> np.ndarray:
    """Volume shaper keyed to kick positions (song beats, 0-based), Hype's bass ducking baked in."""
    env = np.ones(N, np.float32); d = 1 - 10 ** (depth_db / 20)
    rel = round(release_beats * BEAT_S * SR); shape = 1 - d * (1 - np.linspace(0, 1, rel) ** 0.6)
    for b in kick_beats:
        i = round(b * BEAT_S * SR); seg = shape[: N - i]; env[i:i + len(seg)] = np.minimum(env[i:i + len(seg)], seg)
    return env[:, None]

def roll(bars: int) -> np.ndarray:
    """Snare roll over `bars`: quarters -> 8ths -> 16ths -> 32nds, velocity climbing."""
    plan = {8: [4, 2, 1, 1], 4: [1, 1, 1, 1]}[bars]
    divs, beats, t = [1, 2, 4, 8], [], 0.0
    for nb, dv in zip(plan, divs):
        beats += [t + k / dv for k in range(nb * 4 * dv)]; t += nb * 4
    vel = list(np.linspace(0.35, 1.0, len(beats)))
    sn = snare.copy(); m = min(len(sn), len(clap)); sn[:m] += 0.5 * clap[:m]
    return filt(hits(sn, beats, bars, vel), 'highpass', 180)

# ---- lanes: one per sound, grouped for ducking and faders ----
GROUPS = {
    'drums': ['Kick', 'Clap', 'Hats', 'Snare Roll'],
    'tops': ['Top Goodtime', 'Top Respect'],
    'bass': ['Bass Deeper', 'Bass Hide'],
    'chords': ['Chords Breakdown', 'Chords Dub', 'Reverse Stab'],
    'choir': ['Choir Chops'],
    'atmos': ['Fragments'],
    'fx': ['Riser', 'Noise Riser', 'Downlifter', 'Impact', 'Laser'],
}
lanes = {name: Lane(g) for g, names in GROUPS.items() for name in names}
kick_beats: list[float] = []
gaps: list[int] = []

# hats: swung closed 16ths (MPC 58%), open on the offbeat, Desire as the garage top
sw = 0.04
c16 = [k / 4 + (sw if k % 2 else 0) for k in range(16)]
v16 = [0.55 if k % 2 else (0.85 if k % 4 == 0 else 0.7) for k in range(16)]
open_hats = hits(ohat, [0.5, 1.5, 2.5, 3.5], 1)
bar_hats = filt(hits(chat, c16, 1, v16) * 0.6 + open_hats + 0.5 * hits(desire, [0.75, 2.75], 1), 'highpass', 300)
bar_clap = hits(clap, [1, 3], 1)
gt = filt(L['d_goodtime'], 'highpass', 250)  # goodtime has its own kick, so keep only above 250 Hz
rev_dub = fade(bars_of(L['ch_dub'], 1, 1)[::-1].copy(), 200)  # Hype's reversed chord before the riff
CHOP = 'x-.x-.x-x-.x-.x.'  # 3-3-2 garage skip with a pickup - the drop that got the keep
CHOP2 = 'x-.x-.x.x.x-.xx.'

def noise_riser(bars: int) -> np.ndarray:
    y = filt(noise(bars), 'highpass', 200, 8000)
    return y * np.linspace(0.05, 1, len(y), dtype=np.float32)[:, None] ** 2

def downlifter(bars: int) -> np.ndarray:
    y = filt(noise(bars), 'lowpass', 9000, 150)
    return y * np.linspace(1, 0, len(y), dtype=np.float32)[:, None] ** 1.5

sub_drop = resample_poly(kick[: int(0.25 * SR)], 3, 1, axis=0).astype(np.float32)  # kick an octave+ down
boom = np.zeros((2 * SR, 2), np.float32); boom[: len(sub_drop)] += norm(sub_drop); c = crash[: 2 * SR]; boom[: len(c)] += 0.5 * norm(c)
impact = reverb(boom, 3.0, 0.4)
rlen = len(riser) / (BAR_S * SR)
two = lambda y: np.concatenate([y, y])
X = lanes  # short alias for the section code

def kicks(a: int, e: int, skips=()):
    X['Kick'].loop(hits(kick, [0, 1, 2, 3], 1), a, e)
    kick_beats.extend((b - 1) * 4 + q for b in range(a, e + 1) for q in range(4))
    for bar in skips:  # kick on the and-of-4, the garage skip into the next phrase
        X['Kick'].put(kick, bar, 3.5, 0.8); kick_beats.append((bar - 1) * 4 + 3.5)

# ---- sections. Each takes its first bar; bars inside are relative to it ----
# One palette for the whole song: drop 1's. Everything outside the drops is drums, the DARBY
# breakdown chords and fragments. The choir appears only as the drop chops (the full choir got binned).
def intro(s: int, n: int):
    """n=8: filtered chords only. n=16: the DJ intro - drums alone first, then the chords."""
    if n == 16:
        kicks(s, s + 15, (s + 7, s + 15)); X['Hats'].loop(open_hats, s + 4, s + 7); X['Hats'].loop(bar_hats, s + 8, s + 15)
        X['Clap'].loop(bar_clap, s + 8, s + 15); X['Top Goodtime'].loop(gt, s + 4, s + 15, 0.7); s += 8
    X['Chords Breakdown'].put(bars_of(L['ch_break'], 1, 8), s); X['Chords Breakdown'].sweep(s, s + 7, 'lowpass', 350, 2500)
    X['Fragments'].put(L['fragments'], s); X['Fragments'].ramp(s, s + 1, 0.0, 1.0)

def groove(s: int, n: int):
    """Kick and chords, the bass creeping in filtered at the end. No hook yet - the drop is the hook."""
    e = s + n - 1
    kicks(s, e, (e,)); X['Impact'].put(impact, s, 0, 0.5)
    X['Hats'].loop(open_hats, s, s + 3); X['Hats'].loop(bar_hats, s + 4, e)
    X['Clap'].loop(bar_clap, e - 3 if n == 8 else s + 4, e)
    X['Top Goodtime'].loop(gt, s, e, 0.8)
    X['Chords Breakdown'].put(bars_of(L['ch_break'], 1, n), s); X['Chords Breakdown'].sweep(s, e, 'lowpass', 1200, 6000)
    X['Bass Deeper'].loop(L['b_deeper'], e - 3, e); X['Bass Deeper'].sweep(e - 3, e, 'lowpass', 300, 2500)

def build(s: int, n: int):
    """No kick. Roll accelerates, the drop chords high-pass upward, one beat of silence."""
    e = s + n - 1
    X['Hats'].loop(bar_hats, s, e, 0.6); X['Hats'].sweep(s, e, 'highpass', 300, 6000)
    X['Chords Dub'].put(bars_of(L['ch_dub'], 1, n), s); X['Chords Dub'].sweep(s, e, 'highpass', 80, 1500)
    X['Snare Roll'].put(roll(n), s); X['Snare Roll'].ramp(s, e, 0.5, 1.0)
    X['Reverse Stab'].put(filt(rev_dub, 'highpass', 200), e, 0, 0.9)
    X['Riser'].put(riser, e + 1, -rlen * 4); X['Noise Riser'].put(noise_riser(n), s, 0, 0.35)
    gaps.append(e)

def drop(s: int, kind: str):
    """16 bars. d1 is the kept drop and d3 repeats it exactly. d2 is the same sounds with the
    basses swapped round and the second chop rhythm - variation without a new sample."""
    e = s + 15
    kicks(s, e, (s + 7, e)); X['Impact'].put(impact, s, 0, 0.9)
    X['Clap'].loop(bar_clap, s, e); X['Clap'].put(hits(clap, [3.75], 1, [0.7]), e)  # ghost before the turn
    X['Hats'].loop(bar_hats, s, e)
    for bar in (s + 7, e): X['Laser'].put(L['laser'], bar, 0, 0.6)
    X['Top Goodtime'].loop(gt, s, e, 0.8); X['Top Respect'].loop(L['top_respect'], s + 8, e, 0.7)
    X['Chords Dub'].loop(L['ch_dub'], s, e)
    first, second = ('b_hide', 'b_deeper') if kind == 'd2' else ('b_deeper', 'b_hide')
    X['Bass ' + first[2:].title()].loop(L[first], s, s + 7); X['Bass ' + second[2:].title()].loop(L[second], s + 8, e)
    X['Choir Chops'].put(gate(two(L['choir']), CHOP2 if kind == 'd2' else CHOP), s)

def brk(s: int, n: int):
    """Drums out: the breakdown chords and fragments, a downlifter off the drop."""
    X['Chords Breakdown'].put(bars_of(L['ch_break'], 9, 8 + n), s)
    X['Fragments'].put(bars_of(L['fragments'], 1, n), s); X['Downlifter'].put(downlifter(4), s, 0, 0.5)

def outro(s: int, n: int):
    """Music leaves over 8 bars; drums run the whole n so a DJ has something to mix out of."""
    e = s + n - 1
    kicks(s, e); X['Clap'].loop(bar_clap, s, e); X['Hats'].loop(bar_hats, s, e)
    X['Top Goodtime'].loop(gt, s, e, 0.7); X['Downlifter'].put(downlifter(4), s, 0, 0.5)
    X['Bass Deeper'].loop(L['b_deeper'], s, s + 3); X['Bass Deeper'].sweep(s, s + 3, 'lowpass', 4000, 200)
    X['Chords Breakdown'].put(bars_of(L['ch_break'], 1, 8), s); X['Chords Breakdown'].sweep(s, s + 7, 'lowpass', 6000, 300)
    X['Fragments'].put(L['fragments'], s + 4)
    if n > 8:
        for k in ('Kick', 'Clap', 'Hats', 'Top Goodtime'): X[k].ramp(e - 3, e, 1.0, 0.0)

def tail(s: int, n: int):
    X['Fragments'].ramp(s, s + n - 1, 1.0, 0.0)

PLANS = {
    'edit': [('intro', intro, 8), ('groove', groove, 8), ('build 1', build, 8), ('drop 1', drop, 'd1'), ('break', brk, 4),
             ('build 2', build, 4), ('drop 2', drop, 'd2'), ('outro', outro, 8), ('tail', tail, 4)],
    'extended': [('intro', intro, 16), ('groove', groove, 16), ('build 1', build, 8), ('drop 1', drop, 'd1'),
                 ('break 1', brk, 8), ('build 2', build, 8), ('drop 2', drop, 'd2'), ('break 2', brk, 4),
                 ('build 3', build, 4), ('drop 3', drop, 'd3'), ('outro', outro, 12)],
}
sections, s = {}, 1
for label, fn, arg in PLANS[VERSION]:
    n = 16 if fn is drop else arg
    fn(s, arg); sections[label] = (s, s + n - 1); s += n
assert s - 1 == BARS, (s - 1, BARS)

# ---- kick-keyed ducking: bass hard, chords and atmos lighter ----
DUCK = {'bass': -14, 'chords': -6, 'atmos': -4}
envs = {g: duck_env(kick_beats, d) for g, d in DUCK.items()}
for ln in lanes.values():
    if ln.group in envs: ln.y *= envs[ln.group]

# ---- the gaps: one beat of silence before each drop ----
for bar in gaps:
    g = slice(idx(bar, 3), idx(bar + 1)); f = int(0.003 * SR); i = idx(bar, 3)
    for name, ln in lanes.items():
        if name == 'Riser': ln.y[g] *= 0.15; continue  # riser tail survives faintly
        if ln.group != 'fx': ln.y[g] *= 0.0
        ln.y[i - f:i] *= np.linspace(1, 0, f, dtype=np.float32)[:, None]  # 3 ms edge so the cut does not click

# ---- write clips: one file per run of bars a sound plays in ----
# Fader in dB against the -18 RMS reference. Starting balance only - Justin mixes by ear.
GROUP_DB = {'tops': -12, 'bass': -4, 'chords': -10, 'atmos': -15, 'fx': -12}
FADER_DB = {name: GROUP_DB.get(ln.group, 0.0) for name, ln in lanes.items()}
FADER_DB.update({'Kick': -1, 'Clap': -9, 'Hats': -15, 'Snare Roll': -12, 'Choir Chops': -6})
files, clips, mixdown = {}, [], {}
for name, ln in lanes.items():
    runs = ln.regions()
    if not runs: continue
    y = np.clip(ln.y, -4, 4)
    pk = float(np.abs(y).max())
    trim = 20 * np.log10(pk / 0.89) if pk > 0.89 else 0.0
    if trim: y = y * (0.89 / pk)  # clips leave -1 dBFS; the gain moves into the fader
    FADER_DB[name] += trim
    slug = name.lower().replace(' ', '-')
    for a, b in runs:
        part = f'{slug}-{a:03d}'
        seg = fade(y[idx(a):idx(b + 1)].copy(), 32)
        p = OUT / f'{part}.wav'; sf.write(p, seg, SR, subtype='PCM_24')
        files[part] = {'file': str(p), 'seconds': len(seg) / SR, 'beats': len(seg) / SR * BPM / 60, 'bars': b - a + 1}
        clips.append({'track': name, 'group': ln.group, 'part': part, 'bar': a, 'beat': (a - 1) * 4})
    mixdown[name] = y

# ---- offline preview at the planned faders ----
mix = sum(y * 10 ** (FADER_DB[k] / 20) for k, y in mixdown.items())
peak = float(np.abs(mix).max())
sec = {k: round(float(20 * np.log10(np.abs(mix[idx(a):idx(b + 1)]).max() + 1e-9)), 1) for k, (a, b) in sections.items()}
trim_db = float(min(0.0, -1.0 - 20 * np.log10(peak)))

# ---- master: clipper then limiter, not a squashed limiter alone (Waterfalls reads hot) ----
def limit(y: np.ndarray, ceiling_db=-1.0, look_ms=1.5, release_ms=80.0, block=32) -> np.ndarray:
    from scipy.ndimage import maximum_filter1d
    look = int(look_ms / 1000 * SR); ceil = 10 ** (ceiling_db / 20)
    up = np.abs(resample_poly(y, 4, 1, axis=0).astype(np.float32)).max(1)  # 4x: true peak, not sample peak
    det = up[: len(y) * 4].reshape(len(y), 4).max(1); del up
    need = np.minimum(1.0, ceil / np.maximum(maximum_filter1d(det, 2 * look + 1), 1e-9))
    nb = -(-len(need) // block); g = np.pad(need, (0, nb * block - len(need)), constant_values=1).reshape(nb, block).min(1)
    a = np.exp(-block / (release_ms / 1000 * SR)); out = np.empty(nb); cur = 1.0
    for k in range(nb):  # instant attack (the lookahead already sees it), exponential release
        cur = g[k] if g[k] < cur else g[k] + (cur - g[k]) * a; out[k] = cur
    out = np.minimum(out, np.minimum(np.roll(out, 1), np.roll(out, -1)))  # interp must never exceed a block's need
    gain = np.interp(np.arange(len(y)), np.arange(nb) * block + block / 2, out)
    return (np.roll(y, look, 0) * gain[:, None]).astype(np.float32)

pre = filt(mix * 10 ** ((trim_db + opts.drive) / 20), 'highpass', 25)
clipped = np.tanh(pre * 1.5) / 1.5  # soft clip shaves the transients the limiter would otherwise pump on
master = limit(np.clip(clipped * 10 ** (opts.drive / 4 / 20), -1.5, 1.5), -1.0)  # true-peak detection, so -1 means -1 dBTP
MASTER = PROJ / f"Cascade ({'Radio Edit' if opts.edit else 'Extended Mix'}).wav"
sf.write(MASTER, master, SR, subtype='PCM_24')

score = {'bpm': BPM, 'key': 'Bb minor', 'bars': BARS, 'version': VERSION, 'folder': str(OUT), 'sources': sources, 'files': files,
         'clips': clips, 'fader_db': {k: round(v + trim_db, 2) for k, v in FADER_DB.items()}, 'sections': sections,
         'master': {'file': str(MASTER), 'drive_db': opts.drive},
         'mix': {'raw_peak_dbfs': round(20 * np.log10(peak), 2), 'trim_db': round(trim_db, 2), 'section_peaks_dbfs_pre_trim': sec}}
(PROJ / f'score-{VERSION}.json').write_text(json.dumps(score, indent=2))
print(json.dumps({'folder': str(OUT), 'tracks': len(mixdown), 'clips': len(clips), 'seconds': round(N / SR, 1), 'master': str(MASTER), **score['mix']}, indent=2))
