"""Organise the loose samples into Live's User Library, by role, without moving anything.

Usage: python -I scripts/sample-library.py [--dry-run]

Sources: loose audio in ~/Downloads (top level), the 99Sounds pack zips there, and Justin's own
~/Documents/Sound Recordings. Destination: Documents/Ableton/User Library/Samples/, so it all shows
up under User Library in Live's browser.

Loose files are HARD-LINKED, not copied or moved: zero extra disk, and every script, Live set and
download path that points at ~/Downloads keeps working. Deleting the Downloads copy later leaves the
library copy intact. Byte-identical duplicates ("x (1).wav") are linked once. Zips are extracted
under Packs/ with their own folder layout. Anything over 60 s (bar an acapella) is a full track, not a sample, and is
listed but not linked. Splice's folder is left alone - the Splice app tracks its own files.

Rerunnable: existing links are skipped. Writes index.csv (role, bpm, key, length, source, verdict)
next to the library and prints a per-role count.
"""
from __future__ import annotations
import argparse, csv, hashlib, os, re, zipfile
from pathlib import Path
import soundfile as sf

args = argparse.ArgumentParser()
args.add_argument('--dry-run', action='store_true')
opts = args.parse_args()

HOME = Path.home()
DL = HOME / 'Downloads'
REC = HOME / 'Documents' / 'Sound Recordings'
LIB = HOME / 'Documents' / 'Ableton' / 'User Library' / 'Samples'
ROOT = Path(__file__).resolve().parent.parent
AUDIO = ('.wav', '.aif', '.aiff', '.flac', '.mp3')
PACKS = ['[99Sounds] 99 Drum Samples.zip', '99S007_Bass_City.zip', '99S011_Sound_Design_Tools.zip',
         '99S018_Punching_Percussion.zip', '99S026_Radiophonic_Atmospheres.zip']

# Order matters: first match wins. Session renders first so they never pass for pack loops.
RULES = [
    ('Renders & Experiments', r'^(next8_|mild_gated|wet_echo_only|preview_|lead_viral|riptide_chop|bass_emin_140_1_mild|\d\d_keyshift|darby_138_chords)'),
    ('Song Starters', r'songstarter'),
    ('Vocals', r'choir|vocal|vox|acapella'),
    ('Drums/Loops', r'drum_full|full_loop|toploop|drum_top|drum_fill'),
    ('Drums/One-Shots', r'(^|_)(clap|hat|kick|snare|perc|crash)(_|\.|$)'),
    ('Bass', r'bass|(^|_)bss'),
    ('Chords & Keys', r'chord|keys'),
    ('Pads', r'(^|_)pad(_|$)'),
    ('Atmos & FX', r'(^|_)fx(_|$)|ambience|atmos|riser|radio|static|background|blip|gunshot'),
    ('Synths & Leads', r'synth|lead'),
]
KEY = re.compile(r'^([A-G](?:#|b)?)(m|min|maj)?$')

def role(name: str) -> str:
    n = name.lower()
    return next((r for r, pat in RULES if re.search(pat, n)), 'Unsorted')

def tags(name: str) -> tuple[str, str]:
    stem = Path(name).stem.replace(' (1)', '').replace(' (2)', '')
    bpm = next((t for t in re.split(r'[_ ]', stem) if t.isdigit() and 70 <= int(t) <= 180), '')
    toks = re.split(r'[_ ]', stem); key = ''
    for i, t in enumerate(toks):  # a lone letter only counts as a key when it is the last token
        m = KEY.match(t)
        if m and (m.group(2) or len(m.group(1)) == 2 or i == len(toks) - 1):
            key = m.group(1) + ('m' if m.group(2) in ('m', 'min') else '')
    return bpm, key

def digest(p: Path) -> str:
    h = hashlib.blake2b(digest_size=16)
    with p.open('rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''): h.update(chunk)
    return h.hexdigest()

def verdicts() -> dict[str, str]:
    """sound:<slug> verdicts from the taste graph, latest wins, matched by slug in the filename."""
    p = ROOT / 'graph' / 'verdicts.yaml'
    if not p.exists(): return {}
    import yaml
    out = {}
    for v in (yaml.safe_load(p.read_text(encoding='utf-8')) or {}).get('verdicts', []):
        s = str(v.get('subject', ''))
        if s.startswith('sound:'): out[s[6:]] = v.get('v', '')
    return out

def link(src: Path, dst: Path) -> str:
    if dst.exists(): return 'exists'
    if opts.dry_run: return 'would link'
    dst.parent.mkdir(parents=True, exist_ok=True)
    os.link(src, dst); return 'linked'

rows, seen, full_tracks, counts = [], {}, [], {}
V = verdicts()
loose = sorted(p for p in DL.iterdir() if p.is_file() and p.suffix.lower() in AUDIO)
recs = sorted(p for p in REC.iterdir() if p.is_file() and p.suffix.lower() in AUDIO) if REC.exists() else []
for p in loose + recs:
    try: secs = sf.info(p).duration
    except Exception: secs = 0.0
    if p.parent == DL and secs > 60 and not re.search(r'vocal|acapella', p.name, re.I): full_tracks.append(p.name); continue
    h = digest(p)
    if h in seen: continue  # same bytes as a file already linked
    seen[h] = p
    r = 'Vocals/My Recordings' if p.parent == REC else role(p.name)
    name = p.name if p.parent == REC else re.sub(r' \(\d\)(?=\.)', '', p.name)  # Recording (5) is a name, not a dupe
    if r == 'Unsorted' and re.match(r'^[0-9a-f]{8}-', name): name = f'unnamed-{name[:8]}{p.suffix}'
    dst = LIB / r / name
    if dst.exists() and not os.path.samefile(dst, p) and dst.stat().st_size != p.stat().st_size:
        dst = dst.with_stem(dst.stem + '-' + h[:6])
    status = link(p, dst)
    bpm, key = tags(name) if r != 'Vocals/My Recordings' else ('', '')
    slug = re.sub(r'[^a-z0-9]+', '-', Path(name).stem.lower()).strip('-')
    verdict = next((v for s, v in V.items() if all(w in slug.split('-') for w in s.split('-'))), '')
    rows.append({'role': r, 'file': dst.name, 'bpm': bpm, 'key': key, 'seconds': round(secs, 2),
                 'bars': round(secs * int(bpm) / 240, 2) if bpm else '', 'verdict': verdict, 'source': str(p), 'status': status})
    counts[r] = counts.get(r, 0) + 1

for z in PACKS:
    zp = DL / z
    if not zp.exists(): continue
    dest = LIB / 'Packs' / zp.stem.replace('[99Sounds] ', '')
    with zipfile.ZipFile(zp) as zf:
        members = [m for m in zf.namelist() if m.lower().endswith(AUDIO) and '__MACOSX' not in m]
        new = 0
        for m in members:
            parts = Path(m).parts
            out = dest.joinpath(*parts[1:]) if len(parts) > 1 else dest / parts[0]  # drop the zip's own top folder
            if out.exists(): continue
            new += 1
            if not opts.dry_run:
                out.parent.mkdir(parents=True, exist_ok=True); out.write_bytes(zf.read(m))
        counts['Packs/' + dest.name] = len(members)
        print(f'{dest.name}: {len(members)} files, {new} new')

if not opts.dry_run:
    with (LIB / 'index.csv').open('w', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(sorted(rows, key=lambda r: (r['role'], r['file'])))
for r, n in sorted(counts.items()): print(f'{n:4}  {r}')
print(f'\nlinked {sum(r["status"] == "linked" for r in rows)}, already there {sum(r["status"] == "exists" for r in rows)}, '
      f'duplicates skipped {len(loose) + len(recs) - len(full_tracks) - len(rows)}')
print('full tracks left in Downloads (not samples):', ', '.join(full_tracks))
