"""Offline bridge fixture. Only imports handlers from a patched copy of the npm package."""
import contextlib
import importlib
import io
import json
import runpy
import shutil
import sys
import tempfile
from pathlib import Path
from types import ModuleType, SimpleNamespace as Obj
from unittest.mock import MagicMock

ROOT = Path(__file__).resolve().parents[2]


def fixture(folder):
    src = ROOT / "node_modules/ableton-js/midi-script"
    for f in src.glob("*.py"):
        shutil.copyfile(f, folder / f.name)
    installer = runpy.run_path(str(ROOT / "remote-script/install-inspection.py"))
    install, sources = installer["install"], installer["sources"]
    original = sources(folder)
    with contextlib.redirect_stdout(io.StringIO()):
        install(folder, False, folder.parent)
        assert sources(folder) == original
        install(folder, True, folder.parent)
        patched = sources(folder)
        install(folder, True, folder.parent)
        assert sources(folder) == patched
        assert sources(next(folder.parent.glob("AbletonJS-before-*"))) == original
    assert patched["Device.py"] == original["Device.py"]
    assert b'"inspect": Inspect(' in patched["AbletonJS.py"]
    assert b'"groove": Groove(' in patched["AbletonJS.py"]

    # Do not run the package startup code, create sockets or import the real Live module.
    sys.modules["Live"] = MagicMock()
    package = ModuleType("fixture")
    package.__path__ = [str(folder)]
    sys.modules["fixture"] = package

    def handler(name):
        return getattr(importlib.import_module("fixture." + name), name)

    param = Obj(name="Gain", value=0.7, min=0, max=1, is_quantized=False)
    mixer = Obj(volume=param, panning=param, sends=[param], chain_activator=param)
    marker = Obj(beat_time=1.5, sample_time=22050)
    sample = Obj(file_path="Kick.wav", sample_rate=44100, length=88200, slices=(5, 109, 2000), warp_markers=[marker])
    simpler = Obj(name="Simpler", class_name="OriginalSimpler", type="instrument", sample=sample, parameters=[param])
    empty = Obj(name="Empty", class_name="OriginalSimpler", type="instrument", sample=None)
    inner = Obj(name="Layer", devices=[simpler, empty], mixer_device=mixer)
    rack = Obj(name="Layers", class_name="InstrumentGroupDevice", type="instrument", chains=[inner])
    kick = Obj(name="Kick chain", devices=[rack], mixer_device=mixer, in_note=36)
    clap = Obj(name="Clap chain", devices=[empty], mixer_device=mixer)
    pads = [Obj(name=n, note=i, chains=chains) for n, i, chains in [
        ("Kick", 36, [kick]), ("Clap", 39, [clap]), ("Clap", 40, []), ("Kick 2", 41, [])]]
    kit = Obj(name="Kit", type="instrument", class_name="DrumGroupDevice", drum_pads=pads,
              visible_drum_pads=pads[:2], chains=[kick, clap], return_chains=[inner], chain_selector=param)
    clip = Obj(name="Take", start_time=4, end_time=8, is_audio_clip=True, is_midi_clip=False, file_path="Take.wav")
    track = Obj(name="Drums", devices=[kit, simpler, empty], color=0, color_index=0, is_foldable=False, is_grouped=False,
                take_lanes=[Obj(name="A", arrangement_clips=[]), Obj(name="B", arrangement_clips=[clip])])
    groove = Obj(name="Swing", base=1, timing_amount=0.6, quantization_amount=0, random_amount=0, velocity_amount=0)
    song = Obj(tracks=[track], groove_pool=Obj(grooves=[groove]))
    host = Obj(song=lambda: song)
    handlers = {name.lower(): handler(name)(host, None) for name in ("Song", "Track", "Device", "Inspect", "Groove")}

    # Exercise the patched Session step builder against the parameter ID table.
    ids = handler("Interface")
    session = MagicMock()
    session.automation_envelope.return_value = None
    env = session.create_automation_envelope.return_value
    patch = handler("Clip")(host, None)
    assert patch.insert_envelope_step(session, ids.save_obj(param), 1, 2, 0.4)
    session.create_automation_envelope.assert_called_once_with(param)
    env.insert_step.assert_called_once_with(1, 2, 0.4)
    patch.clear_envelope_for_param(session, ids.save_obj(param))
    session.clear_envelope.assert_called_once_with(param)

    inspect = handlers["inspect"]
    key = inspect.get_prop(ids.save_obj(kit), "device", "drum_pads")[0]["id"]
    assert key not in ids.obj_ids
    for op in (lambda: inspect.set_prop(key, "name", "bad"),
               lambda: inspect.get_prop(key, "chain", "name"),
               lambda: inspect.get_prop(key, "pad", "delete_all_chains"),
               lambda: inspect.get_prop("expired", "pad", "name")):
        try:
            op()
        except ValueError:
            continue
        raise AssertionError("Invalid inspection request accepted")
    assert pads[0].name == "Kick"
    return handlers


def serve():
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp) / "fixture"
        folder.mkdir()
        handlers = fixture(folder)
        for line in sys.stdin:
            request = json.loads(line)
            try:
                assert request["name"] == "get_prop"
                handler = handlers[request["ns"]]
                obj = handler.get_ns(request.get("nsid"))
                value = handler.get_prop(obj, **request["args"])
                result = json.dumps({"value": value}, default=list)
            except Exception as exc:
                result = json.dumps({"error": str(exc)})
            print(result, flush=True)


if __name__ == "__main__":
    serve()
