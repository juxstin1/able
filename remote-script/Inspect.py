"""Read one edge or scalar at a time. Never hand a Live object to generic method dispatch."""
from collections import OrderedDict
from .Interface import Interface


# The offline map reads these literals. Child values are (kind, is_list).
CHILDREN = {
    "track": {"take_lanes": ("lane", True)},
    "lane": {"arrangement_clips": ("clip", True)},
    "device": {
        "chains": ("chain", True),
        "return_chains": ("chain", True),
        "drum_pads": ("pad", True),
        "visible_drum_pads": ("pad", True),
        "chain_selector": ("param", False),
        "sample": ("sample", False),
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
    "lane": ("name",),
    "pad": ("name", "note", "mute", "solo"),
    "chain": ("name", "color", "color_index", "is_auto_colored", "mute", "solo", "muted_via_solo",
              "has_audio_input", "has_audio_output", "has_midi_input", "has_midi_output",
              "in_note", "out_note", "choke_group"),
    "device": ("name", "class_name", "class_display_name", "type", "is_active", "can_have_chains",
               "can_have_drum_pads", "has_drum_pads", "visible_macro_count", "has_macro_mappings",
               "playback_mode", "slicing_playback_mode", "multi_sample_mode"),
    "param": ("name", "original_name", "value", "display_value", "min", "max", "default_value",
              "is_enabled", "is_quantized", "value_items"),
    "sample": ("file_path", "length", "sample_rate", "start_marker", "end_marker", "gain",
               "slices", "slicing_style", "slicing_beat_division", "slicing_region_count",
               "slicing_sensitivity", "warping", "warp_mode", "warp_markers"),
    "clip": ("name", "start_time", "end_time", "length", "muted", "is_midi_clip", "is_audio_clip",
             "is_take_lane_clip", "file_path", "sample_rate", "sample_length", "start_marker",
             "end_marker", "warping", "warp_markers", "pitch_coarse", "pitch_fine", "gain"),
}


class Inspect(Interface):
    """Use a bounded, separate ID table. Inspection handles cannot be used as ordinary live_ IDs."""
    LIMIT = 2048

    def __init__(self, c_instance, socket):
        super(Inspect, self).__init__(c_instance, socket)
        self._reads = OrderedDict()

    def get_ns(self, nsid):
        # Interface.handle and Batch._dispatch both fall back to calling methods on this result.
        # Pass only an ID. Resolve it inside get_prop, where errors are also caught for the client.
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
        if kind in ("device", "param", "chain", "pad", "lane", "clip"):
            item["name"] = obj.name
        if kind == "pad":
            item.update(note=obj.note, chain_count=len(obj.chains))
        elif kind == "device":
            item.update(class_name=obj.class_name, type=str(obj.type))
        elif kind == "param":
            item.update(value=obj.value, is_quantized=obj.is_quantized)
        elif kind == "sample":
            item.update(file_path=obj.file_path, length=obj.length, sample_rate=obj.sample_rate)
        elif kind == "clip":
            item.update(start_time=obj.start_time, end_time=obj.end_time,
                        is_audio_clip=obj.is_audio_clip, is_midi_clip=obj.is_midi_clip)
        return item

    def get_prop(self, ns, kind, prop):
        if ns in self._reads:
            saved_kind, obj = self._reads[ns]
            if saved_kind != kind:
                raise ValueError("Wrong inspection object kind for " + kind)
            self._reads.move_to_end(ns)
        elif kind in ("track", "device") and ns in Interface.obj_ids:
            obj = Interface.get_obj(ns)
        else:
            raise ValueError("Unknown or expired inspection ID. Resolve the path again.")
        child = CHILDREN.get(kind, {}).get(prop)
        if not child and prop not in FIELDS.get(kind, ()):
            raise ValueError("Unsupported inspection property %s.%s" % (kind, prop))
        try:
            value = getattr(obj, prop)
            if child:
                target, many = child
                if many:
                    return [self._summary(target, item) for item in value]
                return self._summary(target, value)
            if prop in ("slices", "value_items"):
                return list(value)
            if prop == "warp_markers":
                return [{"beat_time": marker.beat_time, "sample_time": marker.sample_time} for marker in value]
            if prop == "type":
                return str(value)
            if not isinstance(value, (int, float, str, bool, type(None))):
                raise ValueError("Expected a scalar")
            return value
        except Exception as exc:
            raise ValueError("Cannot read %s.%s: %s" % (kind, prop, exc)) from exc
