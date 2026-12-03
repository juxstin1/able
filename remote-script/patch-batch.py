"""Idempotently patch the installed AbletonJS Remote Script with a "batch" namespace.

Adds:
  "batch" namespace, command run(ops) -> [{ok: true, result} | {ok: false, error}, ...]
    ops = [{ns, nsid, name, args}, ...]; all of them execute inside ONE Remote Script tick and come
    back in ONE reply. Each op is dispatched exactly like AbletonJS.command_handler + Interface.handle
    would (the handler's own method first, then the Live API fallback), so anything the normal
    protocol can do, a batch can. One failing op does not fail the rest.

Why: Live answers on its tick (~12ms per round trip). A 195-parameter Operator dump was ~585
sequential round trips; as one batch it is one.

Run:  python remote-script/patch-batch.py   then toggle the AbletonJS control surface off/on in Live
prefs (or restart Live). Until then lib/batch.ts falls back to parallel single commands (slower).

Test hook: ABLE_RS_DIR=<copy of the Remote Script folder> patches that copy instead of Live's.
"""
import os
import shutil
import sys
import time

RS = os.environ.get("ABLE_RS_DIR") or os.path.join(os.path.expanduser("~"), "Documents", "Ableton", "User Library", "Remote Scripts", "AbletonJS")
MARK = "# --- able batch patch"


class PatchError(Exception):
    pass


BATCH_PY = '''from __future__ import absolute_import
import json

from .Interface import Interface
from .Logging import logger


def _json_replace(o):
    # Same fallback Socket.send uses, so a batch result serialises exactly like a normal one.
    try:
        return list(o)
    except Exception:
        pass
    return str(o)


def _plain(result):
    """Force lazy results (get_parameters returns a map object) to real data NOW, inside the op's
    own try/except. Left lazy, a bad element would blow up later in Socket.send and drop the whole reply."""
    return json.loads(json.dumps(result, default=_json_replace, ensure_ascii=False))


class Batch(Interface):
    def __init__(self, c_instance, socket, handlers):
        super(Batch, self).__init__(c_instance, socket)
        # The AbletonJS handlers dict itself (not a copy), so namespaces added later are visible.
        self.handlers = handlers

    def get_ns(self, nsid=None):
        # Interface.get_ns would KeyError on the missing nsid a batch command carries.
        return self

    def run(self, ns, ops):
        return [self._run_one(op) for op in ops]

    def _run_one(self, op):
        try:
            return {"ok": True, "result": _plain(self._dispatch(op))}
        except Exception as e:
            logger.error("Batch op failed: " + str(op))
            logger.exception(e)
            return {"ok": False, "error": str(e.args[0]) if e.args else str(e)}

    def _dispatch(self, op):
        namespace = op.get("ns")
        handler = self.handlers.get(namespace)
        if handler is None or handler is self:
            raise Exception("No handler for namespace " + str(namespace))
        name = op.get("name")
        if not name:
            raise Exception("Batch op has no name: " + str(op))
        args = op.get("args")
        if args is None:
            args = {}
        # Mirrors Interface.handle, minus the socket sends.
        target = handler.get_ns(op.get("nsid"))
        if hasattr(handler, name) and callable(getattr(handler, name)):
            return getattr(handler, name)(ns=target, **args)
        if hasattr(target, name) and callable(getattr(target, name)):
            if isinstance(args, dict):
                return getattr(target, name)(**args)
            if isinstance(args, list):
                return getattr(target, name)(*args)
            raise Exception("Function call failed: " + str(args) + " are invalid arguments")
        raise Exception("Function call failed: " + str(name) + " doesn't exist or isn't callable")
'''

IMPORT_LINE = "from .Batch import Batch"
REGISTER = (
    "        %s: run many ops in one tick. Registered after the dict because it needs the whole dict.\n"
    '        self.handlers["batch"] = Batch(c_instance, self.socket, self.handlers)\n\n' % MARK
)


def _read(path):
    with open(path, encoding="utf-8", newline="") as f:  # newline="": keep the file's own line endings
        return f.read()


def _write(path, text):
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(text)


def _patch_abletonjs(raw):
    """Two independent edits, each checked on its own so a half-applied file gets finished, not skipped.
    Edited on LF-normalised text and converted back, since the installed file is CRLF."""
    crlf = "\r\n" in raw
    src = raw.replace("\r\n", "\n")
    has_import = IMPORT_LINE in src
    has_register = 'self.handlers["batch"]' in src
    if has_import and has_register:
        return raw, "already"
    if not has_import:
        anchor = "from .Clip import Clip\n"
        if src.count(anchor) != 1:
            raise PatchError("AbletonJS.py: import anchor %r matched %d times, expected 1" % (anchor.strip(), src.count(anchor)))
        src = src.replace(anchor, anchor + "%s  %s\n" % (IMPORT_LINE, MARK), 1)
    if not has_register:
        anchor = "        self._last_tick = time.time() * 1000\n"
        if src.count(anchor) != 1:
            raise PatchError("AbletonJS.py: registration anchor %r matched %d times, expected 1" % (anchor.strip(), src.count(anchor)))
        if src.count("self.handlers = {") != 1 or src.index("self.handlers = {") > src.index(anchor):
            raise PatchError("AbletonJS.py: expected the handlers dict to be built before the _last_tick line")
        src = src.replace(anchor, REGISTER + anchor, 1)
    return (src.replace("\n", "\r\n") if crlf else src), "patched"


def main():
    if not os.path.isdir(RS):
        sys.exit("Remote Script not found at " + RS)
    # Plan every edit in memory first. If any anchor misses, nothing is written: a half-patched Remote
    # Script that says "patched" is worse than an unpatched one that says why.
    plan = {}  # filename -> (new text or None, status)
    try:
        for needed in ("Interface.py", "Logging.py"):
            if not os.path.exists(os.path.join(RS, needed)):
                raise PatchError("%s missing; this is not an AbletonJS Remote Script folder" % needed)
        bp = os.path.join(RS, "Batch.py")
        if not os.path.exists(bp):
            plan["Batch.py"] = (BATCH_PY, "created")
        elif _read(bp) != BATCH_PY:
            plan["Batch.py"] = (BATCH_PY, "updated")
        else:
            plan["Batch.py"] = (None, "already")
        new, status = _patch_abletonjs(_read(os.path.join(RS, "AbletonJS.py")))
        plan["AbletonJS.py"] = (new if status == "patched" else None, status)
    except PatchError as e:
        sys.exit("NOT patched, nothing written: %s\n(ableton-js was probably upgraded; the patch needs updating for the new layout)" % e)

    backup = RS + "_backup_pre_batch"
    if any(text is not None for text, _ in plan.values()) and not os.path.isdir(backup):
        shutil.copytree(RS, backup, ignore=shutil.ignore_patterns("__pycache__"))  # pristine copy, made once
    stamp = time.strftime("%Y%m%d-%H%M%S")
    for fname, (text, status) in plan.items():
        if text is None:
            continue
        target = os.path.join(RS, fname)
        if os.path.exists(target):  # a fresh copy of each file about to change, so a later upgrade is never rolled back to an old one
            shutil.copy2(target, os.path.join(backup, "%s.%s" % (fname, stamp)))
        _write(target, text)
    for k, (_, v) in plan.items():
        print("%-14s %s" % (k, v))
    print("backup: " + backup)
    if all(text is None for text, _ in plan.values()):
        print("nothing to do")
    else:
        print("now: Live > Preferences > Link, Tempo & MIDI > set AbletonJS control surface to None, then back to AbletonJS (or restart Live)")


if __name__ == "__main__":
    main()
