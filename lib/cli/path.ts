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
//   device.param[ref]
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

type Kind = "song" | "track" | "scene" | "slot" | "clip" | "device" | "param" | "mixer";
const NS: Record<Kind, string> = { song: "song", track: "track", scene: "scene", slot: "clip_slot", clip: "clip", device: "device", param: "device-parameter", mixer: "mixer-device" };

interface Child {
  kind: Kind;
  prop: string; // the LOM property that holds it
  list?: boolean; // needs [ref]
  indexOnly?: boolean;
}
const CHILDREN: Partial<Record<Kind, Record<string, Child>>> = {
  song: {
    track: { kind: "track", prop: "tracks", list: true },
    return: { kind: "track", prop: "return_tracks", list: true },
    scene: { kind: "scene", prop: "scenes", list: true },
    master: { kind: "track", prop: "master_track" },
  },
  track: {
    device: { kind: "device", prop: "devices", list: true },
    slot: { kind: "slot", prop: "clip_slots", list: true, indexOnly: true },
    arr: { kind: "clip", prop: "arrangement_clips", list: true },
    mixer: { kind: "mixer", prop: "mixer_device" },
  },
  scene: { slot: { kind: "slot", prop: "clip_slots", list: true, indexOnly: true } },
  slot: { clip: { kind: "clip", prop: "clip" } },
  device: { param: { kind: "param", prop: "parameters", list: true } },
  mixer: {
    volume: { kind: "param", prop: "volume" },
    panning: { kind: "param", prop: "panning" },
    send: { kind: "param", prop: "sends", list: true, indexOnly: true },
  },
};

export interface Node {
  kind: Kind;
  nsid?: string;
  raw?: any;
}
export interface Resolved {
  node: Node;
  prop?: string; // set when the path ends on a property
}

const call = (live: Ableton, node: Node, prop: string) => live.sendCommand({ ns: NS[node.kind], nsid: node.nsid, name: "get_prop", args: { prop } });

/** Walk the path against Live: one list/prop read per step. */
export async function resolve(live: Ableton, steps: Step[]): Promise<Resolved> {
  let node: Node = { kind: "song" };
  const rest = steps[0]?.name === "song" && !steps[0].ref ? steps.slice(1) : steps;
  for (let i = 0; i < rest.length; i++) {
    const { name, ref } = rest[i];
    const child = CHILDREN[node.kind]?.[name];
    if (!child) {
      if (i !== rest.length - 1) throw new Error(`"${name}" is not a child of ${node.kind}; children: ${Object.keys(CHILDREN[node.kind] ?? {}).join(", ") || "(none)"}`);
      if (ref) throw new Error(`property "${name}" takes no [ref]`);
      return { node, prop: name };
    }
    if (child.list && ref === undefined) throw new Error(`${node.kind}.${name} needs a [ref] (name or index)`);
    if (!child.list && ref !== undefined) throw new Error(`${node.kind}.${name} takes no [ref]`);
    const got = await call(live, node, child.prop);
    if (child.list) {
      const { item } = pick(got as any[], ref!, (x) => x?.name, name, child.indexOnly);
      node = { kind: child.kind, nsid: item.id, raw: item };
    } else {
      if (got == null) throw new Error(`${node.kind} has no ${name} (empty)`);
      node = { kind: child.kind, nsid: got.id, raw: got };
    }
  }
  return { node };
}

export async function getPath(live: Ableton, src: string): Promise<unknown> {
  const { node, prop } = await resolve(live, parsePath(src));
  if (prop) return call(live, node, prop);
  if (node.kind === "param") {
    const [min, max, value] = await Promise.all(["min", "max", "value"].map((p) => call(live, node, p)));
    return { name: node.raw.name?.trim(), value, min, max, is_quantized: node.raw.is_quantized };
  }
  return node.raw ?? { kind: node.kind };
}

export async function setPath(live: Ableton, src: string, rawValue: string): Promise<unknown> {
  const { node, prop } = await resolve(live, parsePath(src));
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
