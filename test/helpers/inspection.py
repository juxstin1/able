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


class DriftDevice(Obj):
    @property
    def pitch_bend_range(self):
        raise RuntimeError("mode not available")

    @property
    def not_declared(self):
        raise AssertionError("inspected outside the profile")


def verify_profiles(inspect, ids):
    module = importlib.import_module("fixture.Inspect")
    ref = json.loads((ROOT / "lib/api-snapshot.json").read_text())["reference"]
    for profile, fields in module.DEVICE_FIELDS.items():
        assert fields and len(set(fields)) == len(fields)
        assert set(fields) <= set(ref["python"][profile]["properties"])
        obj = type(profile, (Obj,), {})(name="Renamed", class_name="Other", type="instrument")
        for field in fields:
            spec = ref["lom"].get(profile, {}).get(field, {})
            if "access" in spec:
                assert "get" in spec["access"] and spec["kind"] == "property"
            vector = spec.get("type") == "StringVector" or field.endswith("_list")
            value = ("First", "Second") if vector else 1
            if "routing_channel" in field or "routing_type" in field:
                port = Obj(display_name="Port", category=1, layout=2)
                value = (port,) if field.startswith("available") else port
            if field == "macros_mapped":
                value = (False, True)
            setattr(obj, field, value)
        result = inspect.describe(ids.save_obj(obj), "device", list(fields))
        assert result["profile"] == profile
        assert result["unavailable"] == {}, result
        assert set(result["values"]) == set(fields)
        json.dumps(result, allow_nan=False)
    class Enum:
        def __int__(self):
            return 0
    plugin = Obj(class_name="PluginDevice", presets=("One", "Two"), selected_preset_index=Enum())
    key = ids.save_obj(plugin)
    assert inspect.describe(key, "device", ["selected_preset_index"])["labels"] == {"selected_preset_index": "One"}
    plugin.presets = "broken"
    plugin.latency_in_ms = float("nan")
    plugin.latency_in_samples = lambda: 1
    bad = inspect.describe(key, "device", ["presets", "latency_in_ms", "latency_in_samples"])
    assert not bad["values"] and len(bad["unavailable"]) == 3
    generic = Obj(name="Drift", class_name="Unknown", voice_mode_index=0)
    result = inspect.describe(ids.save_obj(generic), "device")
    assert result["profile"] == "Device" and "voice_mode_index" not in result["values"]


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

    param = Obj(name="Gain", value=0.7, min=0, max=1, is_quantized=False, display_value=-3.1)
    mixer = Obj(volume=param, panning=param, sends=[param], chain_activator=param)
    marker = Obj(beat_time=1.5, sample_time=22050)
    sample = Obj(file_path="Kick.wav", sample_rate=44100, length=88200, slices=(5, 109, 2000),
                 warp_markers=[marker], texture_flux=0.4, beats_transient_loop_mode=1)
    simpler = Obj(name="Simpler", class_name="OriginalSimpler", type="instrument", sample=sample, parameters=[param],
                  retrigger=False, voices=8)
    drift = DriftDevice(name="Keys", class_name="Drift", type="instrument", voice_mode_index=0,
                        voice_mode_list=("Poly", "Mono"), mod_matrix_source_1_index=2,
                        mod_matrix_source_1_list=("None", "Env", "LFO"), voice_count_index=-1,
                        voice_count_list=("4", "8"), mod_matrix_target_1_list=(), mod_matrix_target_1_index=3)
    wave = Obj(name="Bass", class_name="InstrumentVector", type="instrument",
               oscillator_1_wavetable_index=1, oscillator_1_wavetables=("Sine", "Saw"),
               oscillator_1_wavetable_category=0, oscillator_wavetable_categories=("Basic",))
    channel = Obj(display_name="Post FX", layout=2)
    compressor = Obj(name="Comp", class_name="Compressor2", type="audio_effect",
                     available_input_routing_channels=(channel,), input_routing_type=Obj(display_name="Kit", category=1))
    empty = Obj(name="Empty", class_name="OriginalSimpler", type="instrument", sample=None)
    route = Obj(display_name="Bass", category=4)
    bus = Obj(routing_type=route, routing_channel=channel, available_routing_channels=(channel,),
              available_routing_types=(route,), default_external_routing_channel_is_none=False)
    unassigned = Obj(routing_type=None, routing_channel=None, available_routing_channels=())
    max_device = Obj(name="Router", class_name="MaxAudioEffect", type="audio_effect",
                     audio_inputs=(Obj(routing_type=None), bus), audio_outputs=(bus,),
                     midi_inputs=(), midi_outputs=(unassigned,))
    inner = Obj(name="Layer", devices=[simpler, empty, wave, max_device], mixer_device=mixer)
    rack = Obj(name="Layers", class_name="InstrumentGroupDevice", type="instrument", chains=[inner])
    kick = Obj(name="Kick chain", devices=[rack], mixer_device=mixer, in_note=36)
    clap = Obj(name="Clap chain", devices=[empty], mixer_device=mixer)
    pads = [Obj(name=n, note=i, chains=chains) for n, i, chains in [
        ("Kick", 36, [kick]), ("Clap", 39, [clap]), ("Clap", 40, []), ("Kick 2", 41, [])]]
    kit = Obj(name="Kit", type="instrument", class_name="DrumGroupDevice", drum_pads=pads,
              visible_drum_pads=pads[:2], chains=[kick, clap], return_chains=[inner], chain_selector=param)
    clip = Obj(name="Take", start_time=4, end_time=8, is_audio_clip=True, is_midi_clip=False, file_path="Take.wav",
               is_take_lane_clip=True, sample_rate=44100, color=0, color_index=0, muted=False)
    track = Obj(name="Drums", devices=[kit, simpler, empty, drift, compressor, max_device], color=0, color_index=0,
                is_foldable=False, is_grouped=False, performance_impact=0.05, arrangement_clips=[clip],
                take_lanes=[Obj(name="A", arrangement_clips=[]), Obj(name="B", arrangement_clips=[clip])])
    groove = Obj(name="Swing", base=1, timing_amount=0.6, quantization_amount=0, random_amount=0, velocity_amount=0)
    scene = Obj(name="Intro", color=1, time_signature_enabled=True, time_signature_numerator=3)
    tuning = Obj(name="Test scale", pseudo_octave_in_cents=1200.0, number_of_notes_in_pseudo_octave=3,
                 lowest_note=(0, -2), highest_note=Obj(index_in_octave=2, octave=8),
                 reference_pitch=Obj(index_in_octave=1, octave=4, frequency=442.0), note_tunings=(0, 386.31, 701.96))
    song = Obj(tracks=[track], scenes=[scene], tuning_system=tuning, groove_pool=Obj(grooves=[groove]),
               scale_intervals=(0, 2, 4, 5, 7, 9, 11))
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
    verify_profiles(inspect, ids)
    key = inspect.get_prop(ids.save_obj(kit), "device", "drum_pads")[0]["id"]
    assert key not in ids.obj_ids
    for op in (lambda: inspect.set_prop(key, "name", "bad"),
               lambda: inspect.describe(key, "device", ["name"]),
               lambda: inspect.describe(ids.save_obj(drift), "device", ["not_declared"]),
               lambda: inspect.describe(ids.save_obj(drift), "device", ["name", "name"]),
               lambda: inspect.describe(ids.save_obj(drift), "device", "name"),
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
                handler = handlers[request["ns"]]
                obj = handler.get_ns(request.get("nsid"))
                if request["name"] == "describe" and request["ns"] == "inspect":
                    value = handler.describe(obj, **request["args"])
                    json.dumps(value, allow_nan=False)
                else:
                    assert request["name"] == "get_prop"
                    value = handler.get_prop(obj, **request["args"])
                result = json.dumps({"value": value}, default=list)
            except Exception as exc:
                result = json.dumps({"error": str(exc)})
            print(result, flush=True)


if __name__ == "__main__":
    serve()
