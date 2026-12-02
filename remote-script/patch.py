"""Idempotently patch the installed AbletonJS Remote Script with groove pool support.

Adds:
  song.get("groove_pool")      -> [{id, name, base, timing_amount, quantization_amount, random_amount, velocity_amount}]
  clip.get("groove") / set     -> groove id or null
  "groove" namespace            -> generic get/set on a Groove object (timing_amount etc.)

Run:  python remote-script/patch.py   then toggle the AbletonJS control surface off/on in Live prefs (or restart Live).
"""
import os
import re
import shutil
import sys
import time

RS = os.path.join(os.path.expanduser("~"), "Documents", "Ableton", "User Library", "Remote Scripts", "AbletonJS")
MARK = "# --- able groove patch"


class PatchError(Exception):
    pass

GROOVE_PY = '''from __future__ import absolute_import
from .Interface import Interface


class Groove(Interface):
    @staticmethod
    def serialize_groove(g):
        if g is None:
            return None
        return {
            "id": Interface.save_obj(g),
            "name": g.name,
            "base": str(g.base),
            "timing_amount": g.timing_amount,
            "quantization_amount": g.quantization_amount,
            "random_amount": g.random_amount,
            "velocity_amount": g.velocity_amount,
        }

    def __init__(self, c_instance, socket):
        super(Groove, self).__init__(c_instance, socket)
'''

SONG_ADD = '''
    %s
    def get_groove_pool(self, ns):
        from .Groove import Groove
        return [Groove.serialize_groove(g) for g in ns.groove_pool.grooves]
''' % MARK

CLIP_ADD = '''
    %s
    def get_groove(self, ns):
        from .Groove import Groove
        return Groove.serialize_groove(ns.groove)

    def set_groove(self, ns, value):
        ns.groove = Interface.get_obj(value) if value else None
''' % MARK


def _read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def _append_to_class(name, src, addition):
    """Append methods to the end of the file, which must end inside the (last) class body.
    Anything else would put the new methods at module level, where Live never calls them."""
    if MARK in src:
        return src, "already"
    if not re.search(r"^class \w+", src, re.M):
        raise PatchError(name + ": no class found, so there is nowhere to add methods")
    last = [ln for ln in src.splitlines() if ln.strip()][-1]
    if not last[:1].isspace():
        raise PatchError(name + ": file does not end inside a class body (last line is %r); upstream layout changed" % last)
    return src.rstrip("\n") + "\n" + addition, "patched"


def _patch_abletonjs(src):
    """Two edits, each checked on its own so a half-applied file gets finished, not skipped."""
    import_line = "from .Groove import Groove"
    has_import = import_line in src
    has_entry = re.search(r'"groove":\s*Groove\(', src) is not None
    if has_import and has_entry:
        return src, "already"
    if not has_import:
        anchor = "from .Clip import Clip\n"
        if src.count(anchor) != 1:
            raise PatchError("AbletonJS.py: import anchor %r matched %d times, expected 1" % (anchor.strip(), src.count(anchor)))
        src = src.replace(anchor, anchor + "%s  %s\n" % (import_line, MARK), 1)
    if not has_entry:
        src, n = re.subn(r'(\n(\s*)"clip": Clip\(c_instance, self\.socket\),)', r'\1\n\2"groove": Groove(c_instance, self.socket),', src, count=1)
        if n != 1:
            raise PatchError('AbletonJS.py: could not find the "clip": Clip(...) namespace entry to add "groove" after')
    return src, "patched"


def main():
    if not os.path.isdir(RS):
        sys.exit("Remote Script not found at " + RS)
    # Plan every edit in memory first. If any anchor misses, nothing is written: a half-patched Remote
    # Script that says "patched" is worse than an unpatched one that says why.
    plan = {}  # filename -> (new text or None, status)
    try:
        gp = os.path.join(RS, "Groove.py")
        plan["Groove.py"] = (GROOVE_PY, "created") if not os.path.exists(gp) else (None, "exists")
        for fname, add in (("Song.py", SONG_ADD), ("Clip.py", CLIP_ADD)):
            new, status = _append_to_class(fname, _read(os.path.join(RS, fname)), add)
            plan[fname] = (new if status == "patched" else None, status)
        new, status = _patch_abletonjs(_read(os.path.join(RS, "AbletonJS.py")))
        plan["AbletonJS.py"] = (new if status == "patched" else None, status)
    except PatchError as e:
        sys.exit("NOT patched, nothing written: %s\n(ableton-js was probably upgraded; the patch needs updating for the new layout)" % e)

    backup = RS + "_backup_pre_groove"
    if not os.path.isdir(backup):
        shutil.copytree(RS, backup)  # pristine copy, made once
    stamp = time.strftime("%Y%m%d-%H%M%S")
    for fname, (text, status) in plan.items():
        if text is None:
            continue
        target = os.path.join(RS, fname)
        if os.path.exists(target):  # a fresh copy of each file about to change, so a later upgrade is never rolled back to an old one
            shutil.copy2(target, os.path.join(backup, "%s.%s" % (fname, stamp)))
        with open(target, "w", encoding="utf-8") as f:
            f.write(text)
    for k, (_, v) in plan.items():
        print("%-14s %s" % (k, v))
    print("backup: " + backup)
    print("now: Live > Preferences > Link, Tempo & MIDI > set AbletonJS control surface to None, then back to AbletonJS (or restart Live)")


if __name__ == "__main__":
    main()
