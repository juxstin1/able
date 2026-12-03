"""Idempotently patch the installed AbletonJS Remote Script with clip automation-envelope writing.

CONFIRMED WORKING 2026-09-09 (scripts/test-envelope.ts, Live 12.4.5): `Live.Clip.Clip.
automation_envelope` / `create_automation_envelope` and `Live.Clip.AutomationEnvelope.insert_step`
ARE reachable from a standard Control Surface script - no Max for Live, no hacked LomTypes.pyc.
ableton-js ships `Clip.createAutomationEnvelope` as a private dead stub, but that never mattered:
`Clip.sendCommand()` is a generic passthrough, which is how this patch's methods get called at all.

Live.Clip.Clip.automation_envelope() returns None for Arrangement clips -
automation on an Arrangement clip lives on the track's automation lane, not in the clip, and
that lane has no write API at all (also confirmed on that same forum thread, as an open
feature request). So this only ever reaches Session-view clips.

Adds:
  clip.sendCommand("insert_envelope_step", {parameter_id, time, length, value}) -> true
  clip.sendCommand("clear_envelope_for_param", {parameter_id}) -> None
  (parameter_id is a DeviceParameter's raw.id, e.g. param.raw.id in ableton-js)

Run:  python remote-script/patch-automation.py   then toggle the AbletonJS control surface
off/on in Live prefs (or restart Live). Safe to run alongside patch.py (groove patch) - they
touch different, separately-marked blocks of the same files.
"""
import os
import re
import shutil
import sys
import time

RS = os.path.join(os.path.expanduser("~"), "Documents", "Ableton", "User Library", "Remote Scripts", "AbletonJS")
MARK = "# --- able automation-envelope patch"

CLIP_ADD = '''
    %s
    def insert_envelope_step(self, ns, parameter_id, time, length, value):
        param = self.get_obj(parameter_id)
        env = ns.automation_envelope(param)
        if env is None:
            env = ns.create_automation_envelope(param)
        if env is None:
            raise Exception(
                "no automation envelope for this parameter - Arrangement clips can't hold "
                "one (automation lives on the track's automation lane there, not the clip)"
            )
        env.insert_step(time, length, value)
        return True

    def clear_envelope_for_param(self, ns, parameter_id):
        param = self.get_obj(parameter_id)
        ns.clear_envelope(param)
''' % MARK


def main():
    if not os.path.isdir(RS):
        sys.exit("Remote Script not found at " + RS)
    clip = os.path.join(RS, "Clip.py")
    with open(clip, encoding="utf-8") as f:
        src = f.read()
    if MARK in src:
        # Check the parts, not just the marker: a half-applied block would otherwise read "already" forever.
        missing = [m for m in ("def insert_envelope_step(", "def clear_envelope_for_param(") if m not in src]
        if missing:
            sys.exit("Clip.py has the patch marker but is missing %s - half-applied. Restore Clip.py from %s_backup_pre_automation and rerun." % (missing, RS))
        print("%-14s already" % "Clip.py")
        return
    # The new methods go at the end of the file, which must end inside the Clip class body; anything else
    # would add them at module level, where Live never calls them. Assert instead of writing and hoping.
    if not re.search(r"^class Clip[(:]", src, re.M):
        sys.exit("NOT patched, nothing written: Clip.py has no `class Clip`; ableton-js layout changed")
    last = [ln for ln in src.splitlines() if ln.strip()][-1]
    if not last[:1].isspace():
        sys.exit("NOT patched, nothing written: Clip.py does not end inside a class body (last line %r); ableton-js layout changed" % last)
    backup = RS + "_backup_pre_automation"
    if not os.path.isdir(backup):
        shutil.copytree(RS, backup)  # pristine copy, made once
    # A fresh copy of the file about to change, so a later upgrade is never rolled back to an old one.
    shutil.copy2(clip, os.path.join(backup, "Clip.py.%s" % time.strftime("%Y%m%d-%H%M%S")))
    with open(clip, "w", encoding="utf-8") as f:
        f.write(src.rstrip("\n") + "\n" + CLIP_ADD)
    print("%-14s patched" % "Clip.py")
    print("backup: " + backup)
    print("now: Live > Preferences > Link, Tempo & MIDI > set AbletonJS control surface to None, then back to AbletonJS (or restart Live)")
    print("then try it and see if it throws AttributeError - that's the real answer here")


if __name__ == "__main__":
    main()
