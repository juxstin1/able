// The path grammar behind `able get` / `able set`: Live Object Model access by a short string.
//
//   path   := step ("." step)*
//   step   := name | name "[" ref "]"          ref ends at the first unescaped "]"; write \] or \\ for literals
//   ref    := a name (exact, trimmed, ownership mark ignored) or a 0-based index; "name wins, else integer index"
//   Setting a clip's .name keeps the ownership mark on a clip the tools made, so renaming never disowns it.
//
//   song                                   root (optional - "track[0]" means "song.track[0]")
//   song.track[ref]  return[ref]  scene[ref]  master
//   track.device[ref]  slot[N]  arr[ref]  mixer        (arr = Arrangement clip, by name or index)
//   scene.slot[N]
//   slot.clip
//   device.param[ref]   Read-only descendants include racks, Simpler samples and take lanes.
//   mixer.volume  panning  send[N]                      (these are params)
//   clip: no children. Any LAST step that is not a child is a property: song.tempo, track[Bass].mute,
//   track[0].device[Operator].param[Filter Freq].value, scene[2].name, track[Bass].slot[3].clip.name
//
// A path ending on an object (track, device, param...) returns a summary instead of a property.
// For set, a param's .value accepts "40%" = 40% of its min..max.
import type { Ableton } from "ableton-js";
import { isOurClip, OWN_MARK, tagOwned } from "../midi.js";
import { pick, parseNumeric, visible } from "./refs.js";

export interface Step {
  name: string;
  ref?: string;
}

/** Pure. Throws with the offending position. */
export function parsePath(src: string): Step[] {
  const steps: Step[] = [];
  let i = 0;
  const fail = (msg: string): never => {
    throw new Error(`bad path "${src}": ${msg} (at ${i})`);
  };
  if (!src.trim()) fail("empty");
  while (i < src.length) {
    const start = i;
    while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) i++;
    const name = src.slice(start, i);
    if (!name) fail(`expected a name, found "${src[i]}"`);
    if (/^\d/.test(name)) fail(`name "${name}" cannot start with a digit`);
    const step: Step = { name };
    if (src[i] === "[") {
      i++;
      let ref = "";
      for (;;) {
        if (i >= src.length) fail("missing ]");
        const c = src[i];
        if (c === "\\" && i + 1 < src.length) {
          ref += src[i + 1];
          i += 2;
        } else if (c === "]") {
          i++;
          break;
        } else {
          ref += c;
          i++;
        }
      }
      if (!ref.trim()) fail("empty []");
      step.ref = ref;
    }
    steps.push(step);
    if (i < src.length) {
      if (src[i] !== ".") fail(`expected "." or end, found "${src[i]}"`);
      i++;
      if (i >= src.length) fail("trailing .");
    }
  }
  return steps;
}

/** Pure. A set value: JSON when it parses (numbers, true/false, null, "quoted"), else the bare text. `name` is always text. */
export function parseValue(raw: string, prop: string): unknown {
  if (prop === "name") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export const NS = {
  song: "song", track: "track", scene: "scene", slot: "clip_slot", clip: "clip", device: "device",
  param: "device-parameter", mixer: "mixer-device", groove: "groove",
  pad: "inspect", chain: "inspect", chainMixer: "inspect", sample: "inspect", lane: "inspect",
  tuning: "inspect", deviceIO: "inspect",
};
type Kind = keyof typeof NS;

interface Child {
  kind: Kind;
  prop: string; // the LOM property that holds it
  list?: boolean; // needs [ref]
  indexOnly?: boolean;
  inspect?: boolean; // switch to the read-only handler, including all descendants
}
export const CHILDREN: Partial<Record<Kind, Record<string, Child>>> = {
  song: {
    track: { kind: "track", prop: "tracks", list: true },
    return: { kind: "track", prop: "return_tracks", list: true },
    scene: { kind: "scene", prop: "scenes", list: true },
    master: { kind: "track", prop: "master_track" },
    groove: { kind: "groove", prop: "groove_pool", list: true },
    tuning: { kind: "tuning", prop: "tuning_system", inspect: true },
  },
  track: {
    device: { kind: "device", prop: "devices", list: true },
    slot: { kind: "slot", prop: "clip_slots", list: true, indexOnly: true },
    arr: { kind: "clip", prop: "arrangement_clips", list: true },
    mixer: { kind: "mixer", prop: "mixer_device" },
    lane: { kind: "lane", prop: "take_lanes", list: true, inspect: true },
  },
  scene: { slot: { kind: "slot", prop: "clip_slots", list: true, indexOnly: true } },
  slot: { clip: { kind: "clip", prop: "clip" } },
  device: {
    param: { kind: "param", prop: "parameters", list: true },
    chain: { kind: "chain", prop: "chains", list: true, inspect: true },
    returnChain: { kind: "chain", prop: "return_chains", list: true, inspect: true },
    pad: { kind: "pad", prop: "drum_pads", list: true, inspect: true },
    visiblePad: { kind: "pad", prop: "visible_drum_pads", list: true, inspect: true },
    selector: { kind: "param", prop: "chain_selector", inspect: true },
    sample: { kind: "sample", prop: "sample", inspect: true },
    audioInput: { kind: "deviceIO", prop: "audio_inputs", list: true, indexOnly: true, inspect: true },
    audioOutput: { kind: "deviceIO", prop: "audio_outputs", list: true, indexOnly: true, inspect: true },
    midiInput: { kind: "deviceIO", prop: "midi_inputs", list: true, indexOnly: true, inspect: true },
    midiOutput: { kind: "deviceIO", prop: "midi_outputs", list: true, indexOnly: true, inspect: true },
  },
  pad: { chain: { kind: "chain", prop: "chains", list: true } },
  chain: {
    device: { kind: "device", prop: "devices", list: true },
    mixer: { kind: "chainMixer", prop: "mixer_device" },
  },
  chainMixer: {
    volume: { kind: "param", prop: "volume" },
    panning: { kind: "param", prop: "panning" },
    activator: { kind: "param", prop: "chain_activator" },
    send: { kind: "param", prop: "sends", list: true, indexOnly: true },
  },
  lane: { arr: { kind: "clip", prop: "arrangement_clips", list: true } },
  mixer: {
    volume: { kind: "param", prop: "volume" },
    panning: { kind: "param", prop: "panning" },
    send: { kind: "param", prop: "sends", list: true, indexOnly: true },
  },
};

export interface Node {
  kind: Kind;
  inspect?: boolean;
  nsid?: string;
  raw?: any;
}
export interface Resolved {
  node: Node;
  prop?: string; // set when the path ends on a property
}

const call = (live: Ableton, node: Node, prop: string) => live.sendCommand({
  ns: node.inspect ? "inspect" : NS[node.kind], nsid: node.nsid, name: "get_prop",
  args: node.inspect ? { kind: node.kind, prop } : { prop },
});

/** Walk the path against Live: one list/prop read per step. */
export async function resolve(live: Ableton, steps: Step[]): Promise<Resolved> {
  let node: Node = { kind: "song" };
  const rest = steps[0]?.name === "song" && !steps[0].ref ? steps.slice(1) : steps;
  for (let i = 0; i < rest.length; i++) {
    const { name, ref } = rest[i];
    const children = CHILDREN[node.kind] ?? {};
    const child = Object.hasOwn(children, name) ? children[name] : undefined;
    // Terminal plural properties (e.g. drum_pads) list shallow summaries through the same handler.
    if (child?.inspect || Object.values(children).some((c) => c.inspect && c.prop === name)) node.inspect = true;
    if (!child) {
      if (i !== rest.length - 1) throw new Error(`"${name}" is not a child of ${node.kind}; children: ${Object.keys(CHILDREN[node.kind] ?? {}).join(", ") || "(none)"}`);
      if (ref) throw new Error(`property "${name}" takes no [ref]`);
      return { node, prop: name };
    }
    if (child.list && ref === undefined) throw new Error(`${node.kind}.${name} needs a [ref] (name or index)`);
    if (!child.list && ref !== undefined) throw new Error(`${node.kind}.${name} takes no [ref]`);
    const got = await call(live, node, child.prop);
    const inspect = node.inspect;
    let item = got;
    if (child.list) {
      if (!Array.isArray(got)) throw new Error(`${node.kind}.${name} did not return a list. Check the Remote Script installation.`);
      item = pick(got, ref!, (x) => x?.name, name, child.indexOnly).item;
    } else {
      if (got == null && (child.kind === "sample" || child.kind === "tuning") && i === rest.length - 1) {
        return { node: { kind: child.kind, inspect, raw: null } };
      }
      if (got == null) throw new Error(`${node.kind} has no ${name} (empty)`);
    }
    if (!item?.id) throw new Error(`${node.kind}.${name} returned no object ID. Check the Remote Script installation.`);
    node = { kind: child.kind, nsid: item.id, raw: item, inspect };
  }
  return { node };
}

export async function getPath(live: Ableton, src: string): Promise<unknown> {
  const { node, prop } = await resolve(live, parsePath(src));
  if (prop) return call(live, node, prop);
  if (node.raw === null) return null;
  if (node.kind === "param") {
    const [min, max, value] = await Promise.all(["min", "max", "value"].map((p) => call(live, node, p)));
    return { name: node.raw.name?.trim(), value, min, max, is_quantized: node.raw.is_quantized };
  }
  return node.raw ?? { kind: node.kind };
}

export async function setPath(live: Ableton, src: string, rawValue: string): Promise<unknown> {
  const { node, prop } = await resolve(live, parsePath(src));
  if (node.inspect || node.kind === "groove") throw new Error(`"${src}" is a read-only inspection path`);
  if (!prop) throw new Error(`"${src}" ends on a ${node.kind}, not a property; add e.g. .name or .value`);
  let value = parseValue(rawValue, prop);
  let owned = false;
  if (node.kind === "clip" && prop === "name") {
    // Renaming must not disown: a clip of ours keeps the mark, or every later write refuses it as foreign.
    const old = typeof node.raw?.name === "string" ? node.raw.name : ((await call(live, node, "name")) as string);
    owned = isOurClip(old ?? "");
    const text = (value as string).split(OWN_MARK).join("");
    value = owned ? tagOwned(text) : text;
  }
  if (node.kind === "param" && prop === "value") {
    const [min, max] = await Promise.all([call(live, node, "min"), call(live, node, "max")]);
    value = parseNumeric(rawValue, min, max);
    if ((value as number) < min || (value as number) > max) throw new Error(`${value} is outside ${node.raw.name?.trim()}'s range ${min}..${max}`);
  } else if (/^-?\d+(\.\d+)?%$/.test(rawValue)) throw new Error("percent values only apply to a parameter's .value");
  await live.sendCommand({ ns: NS[node.kind], nsid: node.nsid, name: "set_prop", args: { prop, value } });
  if (owned) return { set: src, value: visible(value as string), ours: true };
  return { set: src, value };
}
