"""Stage groove, Session envelopes and rack/sample/lane inspection on a copy.
Default is a dry run. Use --apply to back up and update the installed AbletonJS files.
"""
import argparse
import ast
import contextlib
import datetime
import importlib.util
import io
import os
from pathlib import Path
import shutil
import tempfile

HERE = Path(__file__).resolve().parent
DEFAULT = Path.home() / "Documents/Ableton/User Library/Remote Scripts/AbletonJS"
OUT = HERE.parent / "out"
IMPORT = "from .Inspect import Inspect  # able inspection"
ROUTE = '            "inspect": Inspect(c_instance, self.socket),  # able inspection'


def sources(folder):
    return {p.name: p.read_bytes() for p in folder.glob("*.py")}


def stage(folder):
    # Reuse both existing installers, including their anchor and completeness checks.
    # Their backup folders are temporary. Only the final staged source files are installed.
    for name in ("patch", "patch-automation"):
        spec = importlib.util.spec_from_file_location(name, HERE / (name + ".py"))
        patch = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(patch)
        patch.RS = str(folder)
        with contextlib.redirect_stdout(io.StringIO()):
            patch.main()

    entry = folder / "AbletonJS.py"
    src = entry.read_text(encoding="utf-8-sig")
    inspect = folder / "Inspect.py"
    if IMPORT not in src:
        if inspect.exists() or "import Inspect" in src or '"inspect"' in src:
            raise ValueError("Unknown inspection module or registration. Nothing installed.")
        anchors = [("from .Clip import Clip", IMPORT),
                   ('            "clip": Clip(c_instance, self.socket),', ROUTE)]
        for anchor, addition in anchors:
            if src.count(anchor + "\n") != 1:
                raise ValueError("Unexpected AbletonJS.py layout at " + anchor)
            src = src.replace(anchor + "\n", anchor + "\n" + addition + "\n")
        entry.write_text(src, encoding="utf8")
    elif not inspect.is_file():
        raise ValueError("Incomplete inspection installation")
    if src.count(IMPORT) != 1 or src.count(ROUTE) != 1:
        raise ValueError("Incomplete inspection registration")
    shutil.copyfile(HERE / "Inspect.py", inspect)
    for file in folder.glob("*.py"):
        compile(file.read_bytes(), file.name, "exec")
    for cls, required in {
        "Groove": {"serialize_groove"}, "Song": {"get_groove_pool"},
        "Clip": {"get_groove", "set_groove", "insert_envelope_step", "clear_envelope_for_param"},
        "Inspect": {"get_prop", "set_prop", "get_ns", "describe"},
    }.items():
        tree = ast.parse((folder / (cls + ".py")).read_bytes())
        methods = {fn.name for c in tree.body if isinstance(c, ast.ClassDef) and c.name == cls
                   for fn in c.body if isinstance(fn, ast.FunctionDef)}
        if required - methods:
            raise ValueError(f"Incomplete {cls} handlers: {required - methods}")


def replace(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(content)
    try:
        os.replace(f.name, path)
    finally:
        Path(f.name).unlink(missing_ok=True)


def install(remote, apply=False, out=OUT):
    remote = remote.resolve(strict=True)
    if not (remote / "AbletonJS.py").is_file():
        raise ValueError("Expected the AbletonJS Remote Script directory")
    before = sources(remote)
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        copy = Path(tmp) / "AbletonJS"
        copy.mkdir()
        for name, content in before.items():
            (copy / name).write_bytes(content)
        stage(copy)
        after = sources(copy)
        stage(copy)
        if sources(copy) != after:
            raise ValueError("Second installation changed files")
    # Install the registry last so its imports already exist.
    changed = [name for name in ("Groove.py", "Song.py", "Clip.py", "Inspect.py", "AbletonJS.py")
               if before.get(name) != after[name]]
    if not changed:
        print("Already installed. No changes.")
        return
    print("Staged and checked " + ", ".join(changed))
    if not apply:
        print("Dry run only.")
        return
    backup = out / ("AbletonJS-before-" + datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f"))
    backup.mkdir()
    for name, content in before.items():
        (backup / name).write_bytes(content)
    if sources(backup) != before or sources(remote) != before:
        raise ValueError("Backup mismatch or source changed while staging")
    print("Original Python files backed up in " + str(backup))
    written = []
    try:
        for name in changed:
            replace(remote / name, after[name])
            written.append(name)
        if sources(remote) != after:
            raise ValueError("Installed files differ from the staged copy")
    except BaseException:
        for name in reversed(written):
            target = remote / name
            if target.read_bytes() == after[name]:
                if name in before:
                    replace(target, before[name])
                else:
                    target.unlink()
        raise
    print("Verified installed files. Live loads the changes on the next script start.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--remote", type=Path, default=DEFAULT)
    parser.add_argument("--apply", action="store_true")
    options = parser.parse_args()
    install(options.remote, options.apply)
