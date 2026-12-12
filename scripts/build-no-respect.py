"""Render "No Respect" - an 82-bar D minor track at 128 from Justin's downloaded samples.

Usage: python -I scripts/build-no-respect.py [--kick kick-classic.wav]

Every loop is stretched and transposed offline (ffmpeg rubberband) to 128 BPM / D minor and cut to
an exact bar length, so Live plays it with Warp off. The vocal sets the grid: 112.44 s = 59.97 bars
at 128, D minor, so it is copied untouched. The DS_DARBY lead (Bb minor, 138) is the ear candy.
Writes project-files/No Respect - D minor 128/: Source/ (originals), Samples/<stamp>/ (renders),
score.json (every clip placement), preview.wav (offline mix at the planned faders) and its peaks.
Always a new timestamped Samples folder - Live holds a handle on any wav a clip references.
"""
from __future__ import annotations
import argparse, json, shutil, subprocess, zipfile
from datetime import datetime
from pathlib import Path
import numpy as np
import soundfile as sf

args = argparse.ArgumentParser()
args.add_argument('--kick', default='kick-classic.wav', help='file from [99Sounds] 99 Drum Samples')
opts = args.parse_args()

BPM, SR, BARS = 128.0, 44100, 82
BAR_S = 240 / BPM
ROOT = Path(__file__).resolve().parent.parent
DL = Path.home() / 'Downloads'
PROJ = ROOT / 'project-files' / 'No Respect - D minor 128'
SRC = PROJ / 'Source'
OUT = PROJ / 'Samples' / datetime.now().strftime('%Y-%m-%d %H%M%S')
OUT.mkdir(parents=True)
SRC.mkdir(parents=True, exist_ok=True)

# name: (download file, source bpm, semitones to D minor, bars at 128)
# Fragments is labelled 138 but measures 32.0 beats only at 140, like its pack mates.
LOOPS = {
    'lead':        ('DS_DARBY_138_synth_chords_lost_alt_Bbmin (2).wav', 138, +4, 8),
    'chords':      ('DS_BLINDERS_135_synth_chords_fall_F#min.wav', 135, -4, 16),
    'pad':         ('SSL_110_pad_pumping_iron_Dm.wav', 110, 0, 8),
    'amb_bumpa':   ('STCR2_SG2_140_FX_Ambience_Bumpa_D#m.wav', 140, -1, 8),
    'amb_lessons': ('STCR2_SG2_135_FX_Ambience_Lessons_Emin.wav', 135, -2, 8),
    'fragments':   ('STCR2_SG2_138_FX_Atmosphere_Fragments_A#.wav', 140, +4, 8),
    'starter':     ('TSP_UKB_135_songstarter_sick_intro_phrygian_E.wav', 135, -2, 8),
    'bass_evolver':('91V_SGR_135_bass_synth_frontline_intro_evolver_C#m.wav', 135, +1, 8),
    'bass_guns':   ('STCR2_SGE2_139_Synth_Bass_guns_WET_D#m.wav', 139, -1, 4),
    'bass_hide':   ('STCR2_SG2_138_Synth_Bass_Hide_DRY_Amin.wav', 138, -7, 4),
    'bass_bumpa':  ('STCR2_SG2_140_Synth_Bass_Bumpa_D#m.wav', 140, -1, 8),
    'top_klub':    ('STCR2_SG2_137_Toploop_Klub.wav', 137, 0, 4),
    'top_respect': ('STCR2_SG2_136_Toploop_Respect.wav', 136, 0, 4),
    'fill_beams':  ('DS_BLINDERS_126_drum_fill_beams.wav', 126, 0, 0.5),
}
ONESHOTS = {'clap': 'STCR_SG2_Clap_Inside.wav', 'hat': 'STCR_SG2_Hat_Desire.wav',
            'gunshots': 'STCR2_SG2_FX_GunShots_Lessons.wav'}
VOCAL = 'No Respect (Vocals).wav'

def load(p: Path) -> np.ndarray:
    y, sr = sf.read(p, dtype='float32', always_2d=True)
    assert sr == SR, f'{p.name} is {sr} Hz'
    return y if y.shape[1] == 2 else np.repeat(y, 2, 1)

def fit(y: np.ndarray, bars: float) -> np.ndarray:
    n = round(bars * BAR_S * SR)
    y = y[:n] if len(y) >= n else np.pad(y, ((0, n - len(y)), (0, 0)))
    f = min(64, n // 4)  # 1.5 ms edge fades: loop seams click otherwise
    y[:f] *= np.linspace(0, 1, f)[:, None]; y[-f:] *= np.linspace(1, 0, f)[:, None]
    return y

def level(y: np.ndarray, rms_db=-18.0, ceiling_db=-1.0) -> np.ndarray:
    """Common reference so faders mean something: RMS of the audible part to -18, peak capped."""
    a = np.abs(y).max(1); loud = y[a > a.max() * 0.05] if a.max() > 0 else y
    g = 10 ** (rms_db / 20) / max(np.sqrt((loud ** 2).mean()), 1e-9)
    g = min(g, 10 ** (ceiling_db / 20) / max(np.abs(y).max(), 1e-9))
    return y * g

def save(name: str, y: np.ndarray) -> dict:
    p = OUT / f'{name}.wav'; sf.write(p, y, SR, subtype='PCM_24')
    return {'file': str(p), 'seconds': len(y) / SR, 'beats': len(y) / SR * BPM / 60}

files: dict[str, dict] = {}
for name, (f, bpm, semi, bars) in LOOPS.items():
    shutil.copy2(DL / f, SRC / f)
    tmp = OUT / f'_{name}.wav'
    crisp = name.startswith(('top', 'fill'))
    af = f'rubberband=tempo={BPM / bpm:.6f}:pitch={2 ** (semi / 12):.6f}:pitchq=quality' + (':transients=crisp' if crisp else '')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(SRC / f), '-af', af, '-ar', str(SR), '-c:a', 'pcm_f32le', str(tmp)], check=True)
    y = load(tmp); tmp.unlink()
    files[name] = save(name, level(fit(y, bars))) | {'source': f, 'src_bpm': bpm, 'semitones': semi, 'bars': bars}

for f in [VOCAL, *ONESHOTS.values()]:
    shutil.copy2(DL / f, SRC / f)
voc_sr = sf.info(SRC / VOCAL).samplerate
# The vocal is the lead element: untouched, own sample rate, Live resamples it.
shutil.copy2(SRC / VOCAL, OUT / 'vocal.wav')
files['vocal'] = {'file': str(OUT / 'vocal.wav'), 'seconds': sf.info(SRC / VOCAL).duration, 'source': VOCAL, 'sr': voc_sr}

with zipfile.ZipFile(DL / '[99Sounds] 99 Drum Samples.zip') as z:
    member = next(m for m in z.namelist() if m.endswith('/' + opts.kick))
    (SRC / opts.kick).write_bytes(z.read(member))
kick = load(SRC / opts.kick)[: int(0.45 * SR)]
clap, hat = load(SRC / ONESHOTS['clap']), load(SRC / ONESHOTS['hat'])

def pattern(hits: list[tuple[np.ndarray, float, float]], bars: float) -> np.ndarray:
    y = np.zeros((round(bars * BAR_S * SR), 2), np.float32)
    for s, beat, g in hits:
        i = round(beat * 60 / BPM * SR); seg = s[: len(y) - i] * g; y[i:i + len(seg)] += seg
    return y

# Four-on-the-floor kick, clap on 2 and 4, open hat on every offbeat. Hat velocity alternates so
# the bar has a front and a back half rather than sixteen identical hits.
files['kick'] = save('kick', level(pattern([(kick, b, 1.0) for b in range(16)], 4), -14)) | {'source': opts.kick}
files['clap'] = save('clap', level(pattern([(clap, b, 1.0) for b in range(1, 16, 2)], 4))) | {'source': ONESHOTS['clap']}
files['hat'] = save('hat', level(pattern([(hat, b + 0.5, 1.0 if b % 2 else 0.8) for b in range(16)], 4))) | {'source': ONESHOTS['hat']}
# Justin's own sketch had claps on beats 3 and 4 of bar 8 into bar 9 - kept as the section fill.
files['clap_fill'] = save('clap_fill', level(pattern([(clap, 0, 0.8), (clap, 1, 0.9), (clap, 1.5, 1.0)], 0.5))) | {'source': ONESHOTS['clap']}
g = load(SRC / ONESHOTS['gunshots'])
files['gunshots'] = save('gunshots', level(g)) | {'source': ONESHOTS['gunshots']}

# ---- the arrangement: (track, part, first bar, last bar inclusive, beat offset) ----
# Song bars:  1-8 intro A | 9-16 intro B (lead in) | 17-32 verse (vocal in at 17) | 33-34 lift
# 35-50 drop 1 (vocal's hottest bars 19-26 land on 35-42) | 51-58 breakdown | 59-74 drop 2 | 75-82 outro
PLAN = [
    ('Vocal', 'vocal', 17, 17, 0),
    ('Lead', 'lead', 9, 16, 0), ('Lead', 'lead', 35, 58, 0), ('Lead', 'lead', 67, 82, 0),
    ('Kick', 'kick', 17, 32, 0), ('Kick', 'kick', 35, 50, 0), ('Kick', 'kick', 59, 78, 0),
    ('Clap', 'clap', 25, 32, 0), ('Clap', 'clap', 35, 50, 0), ('Clap', 'clap', 59, 74, 0),
    ('Hat', 'hat', 17, 32, 0), ('Hat', 'hat', 35, 50, 0), ('Hat', 'hat', 59, 74, 0),
    ('Top Klub', 'top_klub', 9, 32, 0), ('Top Klub', 'top_klub', 35, 50, 0), ('Top Klub', 'top_klub', 59, 82, 0),
    ('Top Respect', 'top_respect', 35, 50, 0), ('Top Respect', 'top_respect', 67, 74, 0),
    ('Bass', 'bass_evolver', 25, 32, 0), ('Bass', 'bass_guns', 35, 42, 0), ('Bass', 'bass_hide', 43, 50, 0),
    ('Bass', 'bass_bumpa', 59, 66, 0), ('Bass', 'bass_evolver', 67, 74, 0),
    ('Chords', 'chords', 17, 32, 0), ('Pad', 'pad', 51, 58, 0), ('Pad', 'pad', 75, 82, 0),
    ('Amb Bumpa', 'amb_bumpa', 1, 32, 0), ('Amb Lessons', 'amb_lessons', 1, 8, 0), ('Amb Lessons', 'amb_lessons', 75, 82, 0),
    ('Fragments', 'fragments', 51, 58, 0), ('Fragments', 'fragments', 75, 82, 0),
    ('Starter', 'starter', 1, 8, 0),
]
FX = [('clap_fill', 8, 2), ('clap_fill', 16, 2), ('clap_fill', 58, 2), ('gunshots', 16, 0), ('gunshots', 34, 0), ('gunshots', 58, 0),
      ('fill_beams', 34, 2), ('fill_beams', 50, 2), ('fill_beams', 74, 2)]
# Fader in dB against the -18 RMS reference. Starting balance only - Justin mixes by ear.
FADER_DB = {'Vocal': 0, 'Lead': -5, 'Kick': -2, 'Clap': -8, 'Hat': -13, 'Top Klub': -9, 'Top Respect': -11, 'FX': -8,
            'Bass': -4, 'Chords': -11, 'Pad': -12, 'Amb Bumpa': -14, 'Amb Lessons': -20, 'Fragments': -15, 'Starter': -6}

clips = []
for trk, part, first, last, off in PLAN:
    step = files[part].get('bars') or (files[part]['beats'] / 4 if 'beats' in files[part] else BARS)
    b = first
    while b <= last:
        clips.append({'track': trk, 'part': part, 'bar': b, 'beat': (b - 1) * 4 + off}); b += step
for part, bar, off in FX:
    clips.append({'track': 'FX', 'part': part, 'bar': bar, 'beat': (bar - 1) * 4 + off})

# ---- offline preview at the planned faders: checks the plan before Live sees it ----
mix = np.zeros((round(BARS * BAR_S * SR), 2), np.float32)
cache = {}
for c in clips:
    if c['part'] not in cache:
        y, sr = sf.read(files[c['part']]['file'], dtype='float32', always_2d=True)
        if sr != SR:  # the 48 kHz vocal
            from scipy.signal import resample_poly
            y = resample_poly(y, SR // 100, sr // 100, axis=0).astype(np.float32)
        cache[c['part']] = y
    y = cache[c['part']] * 10 ** (FADER_DB[c['track']] / 20)
    i = round(c['beat'] * 60 / BPM * SR); seg = y[: len(mix) - i]; mix[i:i + len(seg)] += seg
peak = float(np.abs(mix).max())
sections = {'intro A': (1, 8), 'intro B': (9, 16), 'verse': (17, 32), 'lift': (33, 34), 'drop 1': (35, 50),
            'breakdown': (51, 58), 'drop 2': (59, 74), 'outro': (75, 82)}
sec_peaks = {k: round(float(20 * np.log10(np.abs(mix[round((a - 1) * BAR_S * SR):round(b * BAR_S * SR)]).max() + 1e-9)), 1) for k, (a, b) in sections.items()}
trim_db = float(min(0.0, -1.0 - 20 * np.log10(peak)))  # whole-mix trim to leave 1 dB; applied to every fader alike
sf.write(PROJ / 'preview.wav', mix * 10 ** (trim_db / 20), SR, subtype='PCM_24')

score = {'bpm': BPM, 'key': 'D minor', 'bars': BARS, 'folder': str(OUT), 'files': files, 'clips': clips,
         'fader_db': {k: round(v + trim_db, 2) for k, v in FADER_DB.items()}, 'sections': sections,
         'preview': {'raw_peak_dbfs': round(20 * np.log10(peak), 2), 'trim_db': round(trim_db, 2), 'section_peaks_dbfs_pre_trim': sec_peaks}}
(PROJ / 'score.json').write_text(json.dumps(score, indent=2))
print(json.dumps({'folder': str(OUT), 'clips': len(clips), 'files': len(files), **score['preview']}, indent=2))
