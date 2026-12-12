"""Melody bank collector (spec 08): public note data -> learn/melodies/<id>.yaml, key-independent.

usage: python scripts/melody-fetch.py artist <hooktheory-artist-slug>         # songs Hooktheory has for an artist
       python scripts/melody-fetch.py song <artist-slug>/<song-slug>           # its sections: key, bpm, chords (Roman)
       python scripts/melody-fetch.py song <artist>/<song> --fetch chorus,verse # + pull those sections' note JSON
       python scripts/melody-fetch.py show <artist>/<song> <section-url> [--bars 1-8]  # notes + chords per bar
       python scripts/melody-fetch.py pianoroll <png> --name <n> --bar1 X --bar2 X --rows 100:G#2,117:G2 --page <url> [--rgb r,g,b]
       python scripts/melody-fetch.py page <url> --name <n> [--ext mid]         # cache any other public page/file
       python scripts/melody-fetch.py build [--only <id>] [--force]            # learn/melodies/picks.tsv -> yaml
       python scripts/melody-fetch.py budget                                    # network fetches used so far

Adding a melody: find it (`artist`, `song`), pull the section (`song --fetch`), choose a 1-8 bar window
with `show`, add a row to learn/melodies/picks.tsv, then `build --only <id>`. Then check every file:
node_modules/.bin/tsx scripts/melody-check.ts

How Hooktheory exposes the notes (worked out in the 12-02 study, out/learn/theory-sites/): the public
TheoryTab view page carries one `data-hash="..." data-section-url="..."` per section, and
https://api.hooktheory.com/v1/songs/public/<hash> returns that section's full record. Its `jsonData`
holds `notes` (scale degree `sd` like "5" or "#1", `octave`, 1-based `beat`, `duration` in quarter
beats) and `chords` (scale-degree `root`, `type` 5/7/9/11/13, `inversion`, `borrowed` mode, `applied`,
`omits`, `adds`, `suspensions`, `alterations`). Notes become st = semitones above the tonic.

Politeness, enforced here rather than remembered: one request at a time, >= 3 s apart, a hard cap of
150 network fetches across runs (FETCH_CAP), and every raw response cached under
out/learn/melodies/raw/ (gitignored) so nothing is fetched twice. fetch-log.tsv there is the ledger;
each yaml records the sha256 of the cached response it came from.

What it will not do: invent notes. Hooktheory's accompaniment presets generate a bass part from the
chords - that is not a transcribed bassline, so this never emits one. A bass excerpt needs a source
whose notes are an actual bass part (a tab whose melody IS the bass riff, a piano roll, a MIDI file).
"""
import argparse, csv, datetime, hashlib, html, json, os, re, shutil, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out" / "learn" / "melodies"
RAW = OUT / "raw"
LOG = OUT / "fetch-log.tsv"
BANK = ROOT / "learn" / "melodies"
PICKS = BANK / "picks.tsv"
FETCH_CAP = 150
GAP_S = 3.0
UA = "Mozilla/5.0 (compatible; able-melody-bank/1.0; personal study cache)"

# ---------------------------------------------------------------- fetching


def _log_rows():
    if not LOG.exists():
        return []
    with LOG.open(encoding="utf-8") as f:
        return [r for r in csv.reader(f, delimiter="\t") if r and r[0] != "time"]


def fetch(url: str, cache: Path) -> bytes:
    """Cached GET. Network only when the cache file is missing; a cached 404 marker is honoured too."""
    miss = cache.with_name(cache.name + ".404")
    if cache.exists():
        return cache.read_bytes()
    if miss.exists():
        raise FileNotFoundError(f"404 (cached) {url}")
    rows = _log_rows()
    if len(rows) >= FETCH_CAP:
        sys.exit(f"fetch cap reached ({FETCH_CAP}); not fetching {url}")
    if rows:
        last = datetime.datetime.fromisoformat(rows[-1][0]).timestamp()
        wait = GAP_S - (time.time() - last)
        if wait > 0:
            time.sleep(wait)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,application/json;q=0.9,*/*;q=0.8"})
    status, body = 0, b""
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            status, body = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, body = e.code, b""
    LOG.parent.mkdir(parents=True, exist_ok=True)
    new = not LOG.exists()
    with LOG.open("a", encoding="utf-8", newline="") as f:
        w = csv.writer(f, delimiter="\t")
        if new:
            w.writerow(["time", "status", "bytes", "sha256", "url", "cache"])
        w.writerow([datetime.datetime.now().isoformat(timespec="seconds"), status, len(body),
                    hashlib.sha256(body).hexdigest() if body else "", url, str(cache.relative_to(ROOT))])
    cache.parent.mkdir(parents=True, exist_ok=True)
    if status == 404:
        miss.write_text(url + "\n", encoding="utf-8")
        raise FileNotFoundError(f"404 {url}")
    if status != 200:
        sys.exit(f"HTTP {status} for {url} - stopping (not retrying)")
    cache.write_bytes(body)
    return body


def sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def retrieved(p: Path) -> str:
    """Date the cached file was fetched: the ledger when it has the file, else the file's mtime."""
    rel = str(p.relative_to(ROOT))
    for r in _log_rows():
        if len(r) > 5 and r[5] == rel and r[1] == "200":
            return r[0][:10]
    return datetime.date.fromtimestamp(p.stat().st_mtime).isoformat()


# ---------------------------------------------------------------- Hooktheory

HT = "https://www.hooktheory.com"
API = "https://api.hooktheory.com/v1/songs/public/"


def _safe(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", urllib.parse.unquote(s))


def view_url(artist: str, song: str) -> str:
    return f"{HT}/theorytab/view/{artist}/{urllib.parse.quote(urllib.parse.unquote(song), safe='-_.~')}"


def view_page(artist: str, song: str) -> str:
    return fetch(view_url(artist, song), RAW / "hooktheory" / "view" / f"{_safe(artist)}--{_safe(song)}.html").decode("utf-8", "replace")


def page_sections(page: str) -> list[dict]:
    """[{name, url, hash, key, scale, tempo, meter, rel}] from a view page (DOM ids + its embedded data)."""
    hashes = dict((u, h) for h, u in re.findall(r'data-hash="([^"]+)" data-section-url="([^"]+)"', page))
    meta = {}
    for blob in re.findall(r'\{\\"wikiHash\\":\\"[^\\]*\\",\\"editHref\\".*?\\"votedown\\":-?\d+\}', page):
        try:
            d = json.loads(blob.replace('\\"', '"').replace("\\\\", "\\"))
        except json.JSONDecodeError:
            continue
        meta[d.get("url")] = d
    out = []
    for u, h in hashes.items():
        m = meta.get(u, {})
        out.append(dict(name=m.get("name", u), url=u, hash=h, key=m.get("key"), scale=m.get("scale"),
                        tempo=m.get("tempo"), meter=m.get("meter"), rel=m.get("rel", "")))
    return out


def section_cache(h: str) -> Path:
    return RAW / "hooktheory" / "section" / f"{_safe(h)}.json"


def section_record(h: str) -> dict:
    return json.loads(fetch(API + urllib.parse.quote(h, safe="-_"), section_cache(h)).decode("utf-8"))


def tab_data(rec: dict, voice: int = 1) -> dict:
    """A section's jsonData in the classic Hookpad shape (1-based quarter `beat`, `duration`).
    Hookpad 2 records (`ppqn` + `score.sections`, ticks, a `voice` per note) are converted to it;
    only melody voice `voice` is kept (voices 1-4 are the four lead tracks)."""
    d = json.loads(rec["jsonData"])
    if "notes" in d:
        return d
    if "score" not in d:
        raise SystemExit(f"unknown TheoryTab format: {sorted(d)}")
    ppqn = float(d["ppqn"])
    secs = d["score"]["sections"]
    if len(secs) != 1:
        raise SystemExit(f"Hookpad 2 record with {len(secs)} sections - not handled")
    s = secs[0]
    b = lambda t: 1 + float(t) / ppqn
    conv = lambda xs: [dict(x, beat=b(x["startTick"]), **({"duration": float(x["durationTicks"]) / ppqn} if "durationTicks" in x else {})) for x in xs]
    return dict(notes=[n for n in conv(s["notes"]) if int(n.get("voice", 1)) == voice], chords=conv(s["chords"]),
                keys=conv(s["keys"]), tempos=conv(s["tempos"]),
                meters=[dict(m, beat=b(m["startTick"])) for m in s["meters"]],
                endBeat=b(s["endTick"]), format="hookpad2",
                swing=[dict(w, beat=b(w["startTick"])) for w in s.get("swings", [])])


def find_section(artist: str, song: str, url: str) -> dict:
    for s in page_sections(view_page(artist, song)):
        if s["url"] == url:
            return s
    raise SystemExit(f"no section '{url}' on {artist}/{song}")


# ---------------------------------------------------------------- theory: Hooktheory degrees -> semitones

MODES = {
    "major": [0, 2, 4, 5, 7, 9, 11], "dorian": [0, 2, 3, 5, 7, 9, 10], "phrygian": [0, 1, 3, 5, 7, 8, 10],
    "lydian": [0, 2, 4, 6, 7, 9, 11], "mixolydian": [0, 2, 4, 5, 7, 9, 10], "minor": [0, 2, 3, 5, 7, 8, 10],
    "locrian": [0, 1, 3, 5, 6, 8, 10], "harmonicMinor": [0, 2, 3, 5, 7, 8, 11],
    "phrygianDominant": [0, 1, 4, 5, 7, 8, 10], "melodicMinor": [0, 2, 3, 5, 7, 9, 11],
}
# parseKey (lib/harmony.ts) knows major/minor/dorian/mixolydian/phrygian. Others keep their tonic (so st
# does not move) and are labelled with the nearest mode it knows; build() says so in the remarks.
KEY_MODE = {"major": "major", "minor": "minor", "dorian": "dorian", "mixolydian": "mixolydian", "phrygian": "phrygian",
            "lydian": "major", "harmonicMinor": "minor", "melodicMinor": "minor", "phrygianDominant": "phrygian", "locrian": "phrygian"}
# lib/harmony.ts QUALITIES, as interval sets. Chord `quality` must be one of these keys.
QUALITIES = {
    "": [0, 4, 7], "m": [0, 3, 7], "dim": [0, 3, 6], "aug": [0, 4, 8], "sus2": [0, 2, 7], "sus4": [0, 5, 7],
    "7": [0, 4, 7, 10], "maj7": [0, 4, 7, 11], "m7": [0, 3, 7, 10], "m7b5": [0, 3, 6, 10], "dim7": [0, 3, 6, 9], "7sus4": [0, 5, 7, 10],
    "6": [0, 4, 7, 9], "m6": [0, 3, 7, 9], "add9": [0, 4, 7, 2], "madd9": [0, 3, 7, 2],
    "9": [0, 4, 7, 10, 2], "maj9": [0, 4, 7, 11, 2], "m9": [0, 3, 7, 10, 2],
    "11": [0, 4, 7, 10, 2, 5], "m11": [0, 3, 7, 10, 2, 5],
}
QSETS = {q: frozenset(v) for q, v in QUALITIES.items()}


def sd_to_st(sd: str, octave: int, scale: list[int]) -> int:
    m = re.fullmatch(r"([#b]*)([1-7])", str(sd))
    if not m:
        raise ValueError(f"bad scale degree {sd!r}")
    acc = m.group(1).count("#") - m.group(1).count("b")
    return scale[int(m.group(2)) - 1] + acc + 12 * int(octave or 0)


def deg_tone(scale: list[int], d: int) -> int:
    """Semitones above the tonic of 1-based scale degree d (d may exceed 7)."""
    return scale[(d - 1) % 7] + 12 * ((d - 1) // 7)


def chord_tones(c: dict, key_mode: str) -> dict:
    """One Hooktheory chord -> {root (st above tonic, 0..11), tones {member: st}, bass, flags}."""
    flags = []
    mode = c.get("borrowed") or key_mode
    if isinstance(mode, list) or mode not in MODES:
        raise ValueError(f"borrowed scale {mode!r} not handled")
    sc = MODES[mode]
    r = int(c["root"])
    if c.get("applied"):
        # V/x, vii/x, IV/x ...: degree `applied` of the major scale built on degree `root` of the key.
        target = deg_tone(sc, r)
        sc = [target + x for x in MODES["major"]]
        r = int(c["applied"])
        flags.append("applied")
    t = int(c.get("type") or 5)
    root_abs = deg_tone(sc, r)
    members = {1: 0, 3: deg_tone(sc, r + 2) - deg_tone(sc, r), 5: deg_tone(sc, r + 4) - deg_tone(sc, r)}
    for n in (7, 9, 11, 13):
        if t >= n:
            members[n] = deg_tone(sc, r + n - 1) - deg_tone(sc, r)
    sus = c.get("suspensions") or []
    if sus:
        members.pop(3, None)
        for s in sus:
            members[int(s)] = deg_tone(sc, r + int(s) - 1) - deg_tone(sc, r)
        flags.append("sus" + "".join(str(s) for s in sus))
    for a in c.get("adds") or []:
        n = int(a)
        members[n] = deg_tone(sc, r + n - 1) - deg_tone(sc, r)
    for alt in c.get("alterations") or []:
        m = re.fullmatch(r"([#b])(\d+)", str(alt))
        if not m:
            raise ValueError(f"alteration {alt!r} not handled")
        n = int(m.group(2))
        cur = members.get(n, deg_tone(sc, r + n - 1) - deg_tone(sc, r))
        members[n] = cur + (1 if m.group(1) == "#" else -1)
    omitted = [int(o) for o in (c.get("omits") or [])]
    if c.get("substitutions") or c.get("pedal") or c.get("alternate"):
        raise ValueError(f"substitution/pedal/alternate not handled: {c.get('substitutions')} {c.get('pedal')} {c.get('alternate')}")
    inv = int(c.get("inversion") or 0)
    order = [1, 3, 5, 7] if 3 in members else [1] + sorted(k for k in members if k in (2, 4)) + [5, 7]
    bass_member = order[inv] if inv < len(order) else 1
    sounding = {n: v for n, v in members.items() if n not in omitted}
    return dict(root=root_abs % 12, members=members, sounding=sounding, omitted=omitted, bass=(root_abs + members.get(bass_member, 0)) % 12,
                inversion=inv, flags=flags, type=t)


def name_quality(members: dict) -> tuple[str, bool]:
    """Full (un-omitted) member set -> (QUALITIES key, exact?)."""
    s = frozenset(v % 12 for v in members.values())
    for q, qs in QSETS.items():
        if qs == s:
            return q, True
    # nearest: most shared intervals, fewest extras; prefer the triad core matching
    best = max(QSETS.items(), key=lambda kv: (len(kv[1] & s) - len(kv[1] - s), -len(kv[1])))
    return best[0], False


# ---------------------------------------------------------------- yaml writing (by hand: no PyYAML needed)


def q(s: str) -> str:
    return '"' + str(s).replace("\\", "\\\\").replace('"', '\\"') + '"'


def num(x: float) -> str:
    x = round(float(x), 4)
    return str(int(x)) if x == int(x) else repr(x)


def write_yaml(path: Path, d: dict):
    L = [f"id: {d['id']}", f"artist: {q(d['artist'])}", f"title: {q(d['title'])}", f"section: {d['section']}",
         f"role: {d['role']}", f"genre: [{', '.join(d['genre'])}]", f"key: {q(d['key'])}", f"bpm: {num(d['bpm'])}",
         f"bars: {num(d['bars'])}", "source:", f"  kind: {d['source']['kind']}", f"  url: {q(d['source']['url'])}",
         f"  revision: {q(d['source']['revision'])}", f"  retrieved: {d['source']['retrieved']}",
         f"  sha256: {q(d['source']['sha256'])}", f"confidence: {d['confidence']}", "notes:"]
    for n in d["notes"]:
        L.append(f"  - {{ st: {n['st']}, start: {num(n['start'])}, len: {num(n['len'])} }}")
    if d.get("chords"):
        L.append("chords:")
        for c in d["chords"]:
            L.append(f"  - {{ root_st: {c['root_st']}, quality: {q(c['quality'])}, start: {num(c['start'])}, len: {num(c['len'])} }}")
    L.append(f"remarks: {q(d['remarks'])}")
    path.write_text("\n".join(L) + "\n", encoding="utf-8")


# ---------------------------------------------------------------- excerpting


def clip(events, w0, w1, key_start="beat", key_len="duration"):
    """Events overlapping [w0, w1) in 1-based tab beats -> (start, len) relative to w0, clipped to the window."""
    out = []
    for e in events:
        s, l = float(e[key_start]), float(e[key_len])
        if s + l <= w0 + 1e-9 or s >= w1 - 1e-9:
            continue
        s2, e2 = max(s, w0), min(s + l, w1)
        out.append((e, s2 - w0, e2 - s2, s < w0 - 1e-9))
    return out


def build_hooktheory(p: dict) -> dict:
    artist_slug, song_slug = p["src"].split("#")[0].split("/", 1)
    sec_url = p["src"].split("#")[1]
    sec = find_section(artist_slug, song_slug, sec_url)
    cache = section_cache(sec["hash"])
    rec = section_record(sec["hash"])
    data = tab_data(rec)
    meters = data.get("meters") or [{"beat": 1, "numBeats": 4}]
    beats_per_bar = int(meters[0].get("numBeats", 4))
    if len(meters) > 1 or beats_per_bar != 4:
        raise SystemExit(f"{p['id']}: meter {meters} - only steady 4/4 is excerpted")
    from_bar, bars = int(p["from_bar"]), int(p["bars"])
    if not 1 <= bars <= 8:
        raise SystemExit(f"{p['id']}: bars must be 1-8")
    w0 = 1 + (from_bar - 1) * 4
    w1 = w0 + bars * 4
    keys = [k for k in data["keys"] if k["beat"] < w1]
    k = keys[-1]
    if any(w0 < kk["beat"] < w1 for kk in data["keys"]):
        raise SystemExit(f"{p['id']}: key changes inside the window {data['keys']}")
    mode = k["scale"]
    if mode not in MODES:
        raise SystemExit(f"{p['id']}: scale {mode!r} not handled")
    scale = MODES[mode]
    tempos = [t for t in data["tempos"] if t["beat"] < w1]
    bpm = tempos[-1]["bpm"]
    remarks = [p["remarks"]] if p.get("remarks") else []
    remarks.append(f"Source window: bars {from_bar}-{from_bar + bars - 1} of the tab's '{rec.get('section')}' section (start = its 1-based beat {num(w0)}).")
    if KEY_MODE[mode] != mode:
        remarks.append(f"Tab key is {k['tonic']} {mode}; stored as {k['tonic']} {KEY_MODE[mode]} because parseKey has no {mode} - st is relative to the same tonic, so no note moves.")
    if any(w0 < t["beat"] < w1 for t in data["tempos"]):
        remarks.append("Tempo changes inside the excerpt; bpm is the one in force at its end.")
    swing = tempos[-1].get("swingFactor") or max([w.get("swingFactor") or 0 for w in data.get("swing", [])] or [0])
    if swing:
        remarks.append(f"Tab swing factor {swing} (start/len are the straight grid).")

    notes = []
    if p["role"] != "chords":
        held, cut = 0, 0
        for n, s, l, tied in clip([n for n in data["notes"] if not n.get("isRest")], w0, w1):
            if tied:  # its onset is outside the excerpt: not a note of this excerpt
                held += 1
                continue
            cut += float(n["beat"]) + float(n["duration"]) > w1 + 1e-9
            notes.append(dict(st=sd_to_st(n["sd"], n.get("octave", 0), scale), start=s, len=l))
        if not notes:
            raise SystemExit(f"{p['id']}: no notes in the window")
        if held:
            remarks.append(f"{held} note(s) held over from before the window are left out.")
        if cut:
            remarks.append(f"{cut} note(s) shortened at the window end.")
    chords, no3, approx, inv, notes_from_chords = [], 0, [], [], []
    for c, s, l, tied in clip([c for c in data["chords"] if not c.get("isRest")], w0, w1):
        ci = chord_tones(c, mode)
        if 3 in ci["omitted"] and (3 in ci["members"]):
            no3 += 1
        qual, exact = name_quality(ci["members"])
        if not exact:
            approx.append(f"root st {ci['root']} with intervals {{{','.join(str(x) for x in sorted(set(v % 12 for v in ci['members'].values())))}}} stored as {qual or 'major'}")
        if ci["inversion"]:
            inv.append(f"root st {ci['root']} ({qual or 'major'}) over st {ci['bass']} at {num(s)}")
        chords.append(dict(root_st=ci["root"], quality=qual, start=s, len=l))
        if p["role"] == "chords":
            # Close position from the entered bass, only the tones the tab actually sounds.
            pcs = [(ci["root"] + v) % 12 for n, v in sorted(ci["sounding"].items())]
            bass = ci["bass"]
            stack, prev = [bass], bass
            for pc in sorted(set(pcs) - {bass}, key=lambda x: (x - bass) % 12):
                nxt = prev + ((pc - prev) % 12 or 12)
                stack.append(nxt)
                prev = nxt
            for st in stack:
                notes_from_chords.append(dict(st=st, start=s, len=l))
    if p["role"] == "chords":
        notes = notes_from_chords
        remarks.append("notes = the tab's chord symbols spelled in close position from the entered bass note (inversions kept, omitted tones left out); the recording's actual voicing and register are not transcribed.")
    if no3:
        remarks.append(f"{no3} chord(s) are entered with the third omitted (power chords); `quality` gives the scale's triad there, so those thirds are inferred, not transcribed.")
    if inv:
        remarks.append("Inversions: " + "; ".join(inv) + ".")
    if approx:
        remarks.append("Chord qualities approximated to the nearest lib/harmony.ts quality: " + "; ".join(approx) + ".")
    url = view_url(artist_slug, song_slug)
    date = (rec.get("dateModified") or "")[:10]
    return dict(key=f"{k['tonic']} {KEY_MODE[mode]}", bpm=bpm, notes=notes, chords=chords,
                source=dict(kind="hooktheory", url=url, revision=f"rev {rec.get('revision')}, {date}, section {sec['url']} hash {sec['hash']}",
                            retrieved=retrieved(cache), sha256=sha256(cache)),
                confidence="community-transcription", remarks=" ".join(remarks))


NOTE_RE = re.compile(r"^([A-G])([#b]?)(-?\d)$")
PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def midi_of(name: str) -> int:
    """Live convention: C3 = 60."""
    m = NOTE_RE.match(name)
    return PC[m.group(1)] + (1 if m.group(2) == "#" else -1 if m.group(2) == "b" else 0) + 12 * (int(m.group(3)) + 2)


def build_pianoroll(p: dict) -> dict:
    j = RAW / "piano-roll" / f"{p['src']}.json"
    d = json.loads(j.read_text(encoding="utf-8"))
    img = ROOT / d["image"]
    tonic = p["key"].split()[0]
    tpc = PC[tonic[0]] + (1 if tonic[1:2] == "#" else -1 if tonic[1:2] == "b" else 0)
    mids = sorted(n["midi"] for n in d["notes"])
    med = mids[len(mids) // 2]
    t_midi = round((med - tpc) / 12) * 12 + tpc  # the tonic nearest the line's median, so st sits near 0
    from_bar, bars = int(p["from_bar"]), int(p["bars"])
    w0, w1 = (from_bar - 1) * 4, (from_bar - 1 + bars) * 4
    notes = [dict(st=n["midi"] - t_midi, start=n["start"] - w0, len=min(n["len"], w1 - n["start"]))
             for n in d["notes"] if w0 <= n["start"] < w1]
    rem = [p["remarks"]] if p.get("remarks") else []
    rem.append(f"Read from a screenshot of a third-party remake's piano roll ({d['page']}), {d['how']}.")
    return dict(key=p["key"], bpm=float(p["bpm"]), notes=notes, chords=[],
                source=dict(kind="piano-roll", url=d["page"], revision=d.get("revision", ""), retrieved=retrieved(img), sha256=sha256(img)),
                confidence="visual-estimate", remarks=" ".join(rem))


PICK_FIELDS = ["id", "artist", "title", "section", "role", "genre", "kind", "src", "from_bar", "bars", "key", "bpm", "remarks"]


def read_picks() -> list[dict]:
    with PICKS.open(encoding="utf-8", newline="") as f:
        rows = [r for r in csv.DictReader(f, delimiter="\t") if r.get("id") and not r["id"].startswith("#")]
    return rows


def cmd_build(a):
    picks = read_picks()
    if a.only:
        picks = [p for p in picks if p["id"] in a.only.split(",")]
        if not picks:
            sys.exit(f"no pick {a.only} in {PICKS}")
    seen = set()
    for p in picks:
        if p["id"] in seen:
            sys.exit(f"duplicate id {p['id']}")
        seen.add(p["id"])
        dest = BANK / f"{p['id']}.yaml"
        if dest.exists() and not a.force:
            print(f"keep  {p['id']} (exists; --force rebuilds)")
            continue
        body = build_hooktheory(p) if p["kind"] == "hooktheory" else build_pianoroll(p) if p["kind"] == "piano-roll" else sys.exit(f"kind {p['kind']}?")
        d = dict(id=p["id"], artist=p["artist"], title=p["title"], section=p["section"], role=p["role"],
                 genre=[g.strip() for g in p["genre"].split(",") if g.strip()], bars=int(p["bars"]), **body)
        write_yaml(dest, d)
        print(f"wrote {p['id']}: {d['key']}, {num(d['bpm'])} bpm, {len(d['notes'])} notes, {len(d['chords'])} chords")


# ---------------------------------------------------------------- commands


def cmd_artist(a):
    page = fetch(f"{HT}/theorytab/artist/{a.slug}", RAW / "hooktheory" / "artist" / f"{_safe(a.slug)}.html").decode("utf-8", "replace")
    songs = sorted(set(re.findall(rf'href="/theorytab/view/{re.escape(a.slug)}/([^"#?]+)"', page)))
    print(f"{a.slug}: {len(songs)} songs")
    for s in songs:
        print(f"  {a.slug}/{s}")


def cmd_song(a):
    artist, song = a.ref.split("/", 1)
    secs = page_sections(view_page(artist, song))
    want = set(a.fetch.split(",")) if a.fetch else set()
    for s in secs:
        line = f"  {s['url']:<16} {s['name']:<14} {s['key']} {s['scale']} {s['tempo']} bpm  {s['rel']}"
        if s["url"] in want or "all" in want:
            r = section_record(s["hash"])
            d = tab_data(r)
            notes = [n for n in d["notes"] if not n.get("isRest")]
            octs = sorted({n.get("octave", 0) for n in notes})
            line += f"\n      rev {r.get('revision')} {str(r.get('dateModified'))[:10]}  {len(notes)} notes, octaves {octs}, {len(d['chords'])} chords, end beat {d['endBeat']}, keys {d['keys']}"
        print(line)
    print(f"{artist}/{song}: {len(secs)} sections")


def cmd_show(a):
    artist, song = a.ref.split("/", 1)
    sec = find_section(artist, song, a.section)
    rec = section_record(sec["hash"])
    d = tab_data(rec)
    k = d["keys"][0]
    scale = MODES[k["scale"]]
    b0, b1 = (int(x) for x in a.bars.split("-"))
    print(f"{rec['song']} / {rec['section']}: {k['tonic']} {k['scale']}, {d['tempos'][0]['bpm']} bpm, end beat {d['endBeat']}")
    for bar in range(b0, b1 + 1):
        w0 = 1 + (bar - 1) * 4
        ns = [f"{sd_to_st(n['sd'], n.get('octave', 0), scale)}@{num(n['beat'] - w0)}:{num(n['duration'])}"
              for n in d["notes"] if not n.get("isRest") and w0 <= n["beat"] < w0 + 4]
        cs = []
        for c in d["chords"]:
            if not c.get("isRest") and w0 <= c["beat"] < w0 + 4:
                try:
                    ci = chord_tones(c, k["scale"])
                    qq, ex = name_quality(ci["members"])
                    cs.append(f"{ci['root']}{qq or 'M'}{'' if ex else '~'}{'/' + str(ci['bass']) if ci['inversion'] else ''}{'(no3)' if 3 in ci['omitted'] else ''}@{num(c['beat'] - w0)}:{num(c['duration'])}")
                except ValueError as e:
                    cs.append(f"?{e}")
        print(f"  bar {bar:>2}: {' '.join(ns) or '-':<70} | {' '.join(cs)}")


def cmd_pianoroll(a):
    """Pink note boxes in an Ableton piano-roll PNG -> notes on the 16th grid. Scans each pitch row's
    top-edge line (no text label there), so adjacent boxes stay separate."""
    from PIL import Image
    src = Path(a.png).resolve()
    im = Image.open(src).convert("RGB")
    ppb = (a.bar2 - a.bar1) / 4
    if a.rgb:
        ref = [int(v) for v in a.rgb.split(",")]
        pink = lambda px: all(abs(px[i] - ref[i]) < a.tol for i in range(3))
    else:  # Live's default pink clip colour
        pink = lambda px: px[0] > 200 and px[1] < 120 and px[2] > 150
    notes = []
    for spec in a.rows.split(","):
        y, name = spec.split(":")
        x, W = 0, im.size[0]
        while x < W:
            if pink(im.getpixel((x, int(y)))):
                x0 = x
                while x < W and pink(im.getpixel((x, int(y)))):
                    x += 1
                s, e = (x0 - a.bar1) / ppb, (x - a.bar1) / ppb
                if abs(s * 4 - round(s * 4)) > 0.15:
                    sys.exit(f"box at x={x0} is off the 16th grid ({s:.3f} beats) - check --bar1/--bar2")
                notes.append(dict(name=name, midi=midi_of(name), start=round(s * 4) / 4, len=max(0.25, round((e - s) * 4) / 4)))
            x += 1
    # A compression blemish can split one box into a sliver + the rest, both snapping to the same onset:
    # same pitch and onset is one note, keep the longer reading.
    best = {}
    for n in notes:
        k = (n["start"], n["midi"])
        if k not in best or n["len"] > best[k]["len"]:
            best[k] = n
    notes = sorted(best.values(), key=lambda n: (n["start"], n["midi"]))
    dest = RAW / "piano-roll" / f"{a.name}.json"
    dest.parent.mkdir(parents=True, exist_ok=True)
    img_rel = src.relative_to(ROOT) if src.is_relative_to(ROOT) else src
    dest.write_text(json.dumps(dict(image=str(img_rel).replace("\\", "/"), page=a.page, revision=a.revision or "",
                                    how=f"16th grid calibrated from bar 1 x={a.bar1} and bar 2 x={a.bar2}; box lengths rounded to 16ths, so short gaps between notes are not measured",
                                    notes=notes), indent=1), encoding="utf-8")
    print(f"{len(notes)} notes -> {dest.relative_to(ROOT)}")
    for n in notes:
        print(f"  {n['start']:>6} {n['len']:>5} {n['name']}")


def cmd_page(a):
    body = fetch(a.url, RAW / "pages" / f"{_safe(a.name)}.{a.ext}")
    print(f"{len(body)} bytes cached")


def cmd_budget(a):
    rows = _log_rows()
    print(f"{len(rows)} / {FETCH_CAP} network fetches logged in {LOG.relative_to(ROOT)}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("artist"); s.add_argument("slug"); s.set_defaults(f=cmd_artist)
    s = sub.add_parser("song"); s.add_argument("ref"); s.add_argument("--fetch", default=""); s.set_defaults(f=cmd_song)
    s = sub.add_parser("show"); s.add_argument("ref"); s.add_argument("section"); s.add_argument("--bars", default="1-8"); s.set_defaults(f=cmd_show)
    s = sub.add_parser("pianoroll"); s.add_argument("png"); s.add_argument("--name", required=True)
    s.add_argument("--bar1", type=float, required=True); s.add_argument("--bar2", type=float, required=True)
    s.add_argument("--rows", required=True); s.add_argument("--page", required=True); s.add_argument("--revision", default="")
    s.add_argument("--rgb", default="", help="note-box colour r,g,b (default: Live's pink)"); s.add_argument("--tol", type=int, default=30)
    s.set_defaults(f=cmd_pianoroll)
    s = sub.add_parser("page"); s.add_argument("url"); s.add_argument("--name", required=True); s.add_argument("--ext", default="html"); s.set_defaults(f=cmd_page)
    s = sub.add_parser("build"); s.add_argument("--only", default=""); s.add_argument("--force", action="store_true"); s.set_defaults(f=cmd_build)
    s = sub.add_parser("budget"); s.set_defaults(f=cmd_budget)
    a = ap.parse_args()
    a.f(a)


if __name__ == "__main__":
    main()
