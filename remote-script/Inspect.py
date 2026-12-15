"""Read approved properties. Never hand a Live object to generic method dispatch."""
from collections import OrderedDict
from math import isfinite
from .Interface import Interface


# The offline map reads these literals. Child values are (kind, is_list).
CHILDREN = {
    "song": {"tuning_system": ("tuning", False)},
    "track": {"take_lanes": ("lane", True)},
    "lane": {"arrangement_clips": ("clip", True)},
    "device": {
        "chains": ("chain", True),
        "return_chains": ("chain", True),
        "drum_pads": ("pad", True),
        "visible_drum_pads": ("pad", True),
        "chain_selector": ("param", False),
        "sample": ("sample", False),
        "audio_inputs": ("deviceIO", True),
        "audio_outputs": ("deviceIO", True),
        "midi_inputs": ("deviceIO", True),
        "midi_outputs": ("deviceIO", True),
        "parameters": ("param", True),
    },
    "pad": {"chains": ("chain", True)},
    "chain": {"devices": ("device", True), "mixer_device": ("chainMixer", False)},
    "chainMixer": {
        "volume": ("param", False), "panning": ("param", False),
        "chain_activator": ("param", False), "sends": ("param", True),
    },
}

FIELDS = {
    "song": ("name", "file_path", "tempo", "start_time", "signature_numerator", "signature_denominator",
             "scale_mode", "scale_name", "root_note", "scale_intervals", "is_ableton_link_enabled",
             "is_ableton_link_start_stop_sync_enabled"),
    "scene": ("name", "tempo", "tempo_enabled", "time_signature_enabled", "time_signature_numerator",
              "time_signature_denominator"),
    "track": ("name", "mute", "solo", "back_to_arranger", "performance_impact"),
    "tuning": ("name", "pseudo_octave_in_cents", "number_of_notes_in_pseudo_octave",
               "lowest_note", "highest_note", "reference_pitch", "note_tunings"),
    "deviceIO": ("routing_type", "routing_channel", "available_routing_types", "available_routing_channels",
                 "default_external_routing_channel_is_none"),
    "lane": ("name",),
    "pad": ("name", "note", "mute", "solo"),
    "chain": ("name", "color", "color_index", "is_auto_colored", "mute", "solo", "muted_via_solo",
              "has_audio_input", "has_audio_output", "has_midi_input", "has_midi_output",
              "in_note", "out_note", "choke_group"),
    "device": ("name", "class_name", "class_display_name", "type", "is_active", "can_have_chains",
               "can_have_drum_pads", "latency_in_samples", "latency_in_ms", "can_compare_ab",
               "is_using_compare_preset_b"),
    "param": ("name", "original_name", "value", "display_value", "min", "max", "default_value",
              "is_enabled", "is_quantized", "value_items"),
    "sample": ("file_path", "length", "sample_rate", "start_marker", "end_marker", "gain",
               "slices", "slicing_style", "slicing_beat_division", "slicing_region_count",
               "slicing_sensitivity", "warping", "warp_mode", "warp_markers", "beats_granulation_resolution",
               "beats_transient_envelope", "beats_transient_loop_mode", "complex_pro_envelope",
               "complex_pro_formants", "texture_flux", "texture_grain_size", "tones_grain_size"),
    "clip": ("name", "start_time", "end_time", "length", "muted", "is_midi_clip", "is_audio_clip",
             "is_session_clip", "is_take_lane_clip", "has_groove", "legato", "file_path",
             "sample_rate", "sample_length", "start_marker",
             "end_marker", "warping", "warp_markers", "pitch_coarse", "pitch_fine", "gain"),
}


# Use the Python class, never the user-editable name or localized display name.
DEVICE_FIELDS = {
    "CompressorDevice": ("available_input_routing_channels", "available_input_routing_types",
                         "input_routing_channel", "input_routing_type"),
    "DriftDevice": (
        "mod_matrix_filter_source_1_index", "mod_matrix_filter_source_1_list",
        "mod_matrix_filter_source_2_index", "mod_matrix_filter_source_2_list",
        "mod_matrix_lfo_source_index", "mod_matrix_lfo_source_list",
        "mod_matrix_pitch_source_1_index", "mod_matrix_pitch_source_1_list",
        "mod_matrix_pitch_source_2_index", "mod_matrix_pitch_source_2_list",
        "mod_matrix_shape_source_index", "mod_matrix_shape_source_list",
        "mod_matrix_source_1_index", "mod_matrix_source_1_list",
        "mod_matrix_source_2_index", "mod_matrix_source_2_list",
        "mod_matrix_source_3_index", "mod_matrix_source_3_list",
        "mod_matrix_target_1_index", "mod_matrix_target_1_list",
        "mod_matrix_target_2_index", "mod_matrix_target_2_list",
        "mod_matrix_target_3_index", "mod_matrix_target_3_list",
        "pitch_bend_range", "voice_count_index", "voice_count_list", "voice_mode_index", "voice_mode_list"),
    "DrumCellDevice": ("gain",),
    "Eq8Device": ("edit_mode", "global_mode", "oversample"),
    "HybridReverbDevice": ("ir_attack_time", "ir_category_index", "ir_category_list", "ir_decay_time",
                           "ir_file_index", "ir_file_list", "ir_size_factor", "ir_time_shaping_on"),
    "LooperDevice": ("loop_length", "overdub_after_record", "record_length_index", "record_length_list", "tempo"),
    "MeldDevice": ("mono_poly", "poly_voices", "selected_engine", "unison_voices"),
    "PluginDevice": ("presets", "selected_preset_index"),
    "RackDevice": ("can_show_chains", "has_drum_pads", "has_macro_mappings", "is_showing_chains",
                   "macros_mapped", "variation_count", "selected_variation_index", "visible_macro_count"),
    "RoarDevice": ("routing_mode_index", "routing_mode_list", "env_listen"),
    "ShifterDevice": ("pitch_bend_range", "pitch_mode_index", "pitch_mode_list"),
    "SimplerDevice": ("can_warp_as", "can_warp_double", "can_warp_half", "multi_sample_mode",
                      "note_pitch_bend_range", "pad_slicing", "pitch_bend_range", "playback_mode",
                      "playing_position", "playing_position_enabled", "retrigger", "slicing_playback_mode", "voices"),
    "SpectralResonatorDevice": ("frequency_dial_mode", "frequency_dial_mode_list", "midi_gate", "midi_gate_list",
                                "mod_mode", "mod_mode_list", "mono_poly", "mono_poly_list", "pitch_mode",
                                "pitch_mode_list", "pitch_bend_range", "polyphony"),
    "WavetableDevice": ("filter_routing", "mono_poly", "oscillator_1_effect_mode", "oscillator_2_effect_mode",
                        "oscillator_1_wavetable_category", "oscillator_2_wavetable_category",
                        "oscillator_1_wavetable_index", "oscillator_2_wavetable_index", "oscillator_1_wavetables",
                        "oscillator_2_wavetables", "oscillator_wavetable_categories", "poly_voices",
                        "unison_mode", "unison_voice_count", "visible_modulation_target_names"),
}

DEVICE_ALIASES = {
    "OriginalSimpler": "SimplerDevice", "InstrumentVector": "WavetableDevice",
    "InstrumentGroupDevice": "RackDevice", "AudioEffectGroupDevice": "RackDevice",
    "MidiEffectGroupDevice": "RackDevice", "DrumGroupDevice": "RackDevice",
    "Compressor2": "CompressorDevice", "Drift": "DriftDevice",
}

OPTIONS = {
    "selected_preset_index": "presets",
    "oscillator_1_wavetable_category": "oscillator_wavetable_categories",
    "oscillator_2_wavetable_category": "oscillator_wavetable_categories",
    "oscillator_1_wavetable_index": "oscillator_1_wavetables",
    "oscillator_2_wavetable_index": "oscillator_2_wavetables",
}


def device_profile(obj):
    for base in type(obj).__mro__:
        if base.__name__ in DEVICE_FIELDS:
            return base.__name__
    name = getattr(obj, "class_name", "")
    for key in (name, name + "Device", DEVICE_ALIASES.get(name)):
        if key in DEVICE_FIELDS:
            return key
    return "Device"


def scalar(value):
    if isinstance(value, float) and not isfinite(value):
        raise ValueError("Non-finite number")
    if isinstance(value, (int, float, str, type(None))):
        return value
    # Live enums can be Boost.Python values with an integer conversion.
    if hasattr(type(value), "__int__"):
        return int(value)
    raise ValueError("Expected a scalar")


def routing(value, detail):
    if value is None:
        return None
    return {"display_name": scalar(value.display_name), detail: scalar(getattr(value, detail))}


def pitch(value, reference):
    # Live.TuningSystem.PitchClassAndOctave and ReferencePitch share the first two fields.
    names = ("index_in_octave", "octave", "frequency") if reference else ("index_in_octave", "octave")
    if isinstance(value, (tuple, list)):
        if len(value) != len(names):
            raise ValueError("Unexpected tuning pitch length")
        return dict(zip(names, map(scalar, value)))
    return {key: scalar(value[key] if isinstance(value, dict) else getattr(value, key)) for key in names}


def read_field(obj, prop):
    value = getattr(obj, prop)
    if prop == "warp_markers":
        return [{"beat_time": scalar(m.beat_time), "sample_time": scalar(m.sample_time)} for m in value]
    if prop in ("lowest_note", "highest_note", "reference_pitch"):
        return pitch(value, prop == "reference_pitch")
    if prop == "note_tunings" and isinstance(value, dict) and len(value) == 1:
        value = next(iter(value.values()))
    if prop in ("input_routing_channel", "input_routing_type", "routing_channel", "routing_type"):
        return routing(value, "layout" if prop.endswith("channel") else "category")
    if prop in ("available_input_routing_channels", "available_input_routing_types",
                "available_routing_channels", "available_routing_types"):
        return [routing(item, "layout" if prop.endswith("channels") else "category") for item in value]
    if prop == "type":
        return str(value)
    if prop.endswith(("_list", "_wavetables")) or prop in (
            "slices", "value_items", "scale_intervals", "note_tunings", "macros_mapped", "presets",
            "oscillator_wavetable_categories", "visible_modulation_target_names"):
        if isinstance(value, (str, bytes, dict)):
            raise ValueError("Expected a vector")
        return [scalar(item) for item in value]
    return scalar(value)


class Inspect(Interface):
    """Use a bounded, separate ID table. Inspection handles cannot be used as ordinary live_ IDs."""
    LIMIT = 2048

    def __init__(self, c_instance, socket):
        super(Inspect, self).__init__(c_instance, socket)
        self._reads = OrderedDict()

    def get_ns(self, nsid):
        # Interface.handle and Batch._dispatch both fall back to calling methods on this result.
        # Resolve only inside the explicit read handlers.
        return nsid

    def set_prop(self, ns, prop, value, **kwargs):
        raise ValueError("Inspection paths are read-only")

    def _summary(self, kind, obj):
        if obj is None:
            return None
        ptr = getattr(obj, "_live_ptr", None)
        key = "inspect_%s_%s" % (kind, ptr if ptr else id(obj))
        self._reads[key] = (kind, obj)
        self._reads.move_to_end(key)
        if len(self._reads) > self.LIMIT:
            self._reads.popitem(last=False)
        item = {"id": key}
        if kind in ("device", "param", "chain", "pad", "lane", "clip", "tuning"):
            item["name"] = obj.name
        if kind == "pad":
            item.update(note=obj.note, chain_count=len(obj.chains))
        elif kind == "device":
            item.update(class_name=obj.class_name, type=str(obj.type))
        elif kind == "param":
            item.update(value=obj.value, is_quantized=obj.is_quantized)
        elif kind == "sample":
            item.update(file_path=obj.file_path, length=obj.length, sample_rate=obj.sample_rate)
        elif kind == "deviceIO":
            # An unavailable channel on one bus must not hide the other buses.
            for field in ("routing_type", "routing_channel"):
                try:
                    item[field] = read_field(obj, field)
                except Exception as exc:
                    item.setdefault("unavailable", {})[field] = "%s: %s" % (type(exc).__name__, exc)
        elif kind == "clip":
            item.update(start_time=obj.start_time, end_time=obj.end_time,
                        is_audio_clip=obj.is_audio_clip, is_midi_clip=obj.is_midi_clip)
        return item

    def _resolve(self, handle, kind):
        if kind == "song" and handle is None:
            return self.ableton.song()
        if handle in self._reads:
            saved_kind, obj = self._reads[handle]
            if saved_kind != kind:
                raise ValueError("Wrong inspection object kind for " + kind)
            self._reads.move_to_end(handle)
            return obj
        if kind in ("track", "device", "scene", "clip", "param") and handle in Interface.obj_ids:
            return Interface.get_obj(handle)
        raise ValueError("Unknown or expired inspection ID. Resolve the path again.")

    def describe(self, ns, kind, fields=None):
        obj = self._resolve(ns, kind)
        profile = device_profile(obj) if kind == "device" else kind
        allowed = FIELDS.get(kind, ()) + DEVICE_FIELDS.get(profile, ())
        if not allowed:
            raise ValueError("Unsupported inspection kind " + kind)
        if fields is not None:
            if not isinstance(fields, list) or any(field not in allowed for field in fields):
                raise ValueError("Unsupported field for %s. Available: %s" % (profile, ", ".join(allowed)))
            if len(set(fields)) != len(fields):
                raise ValueError("Duplicate inspection field")

        # A mode-specific property can throw. Preserve other results and avoid reading a vector twice.
        values, labels, unavailable, cache = {}, {}, {}, {}

        def read(prop):
            if prop not in cache:
                try:
                    cache[prop] = read_field(obj, prop)
                except Exception as exc:
                    unavailable[prop] = "%s: %s" % (type(exc).__name__, exc)
                    cache[prop] = None
            return cache[prop]

        for prop in fields or allowed:
            value = read(prop)
            if prop in unavailable:
                continue
            values[prop] = value
            choices = OPTIONS.get(prop, (prop[:-6] if prop.endswith("_index") else prop) + "_list")
            if choices in allowed and isinstance(value, int) and not isinstance(value, bool):
                items = read(choices)
                labels[prop] = items[value] if items and 0 <= value < len(items) else None
        return {"profile": profile, "values": values, "labels": labels, "unavailable": unavailable}

    def get_prop(self, ns, kind, prop):
        obj = self._resolve(ns, kind)
        child = CHILDREN.get(kind, {}).get(prop)
        if not child and prop not in FIELDS.get(kind, ()) and not (
                kind == "device" and prop in DEVICE_FIELDS.get(device_profile(obj), ())):
            raise ValueError("Unsupported inspection property %s.%s" % (kind, prop))
        try:
            if child:
                value = getattr(obj, prop)
                target, many = child
                if many:
                    return [self._summary(target, item) for item in value]
                return self._summary(target, value)
            return read_field(obj, prop)
        except Exception as exc:
            raise ValueError("Cannot read %s.%s: %s" % (kind, prop, exc)) from exc
