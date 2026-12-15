// Offline comparison. No Live calls, even for methods whose names appear in the map.
import fs from "node:fs";
import { CHILDREN, NS } from "./cli/path.js";

type Binding = {
  namespace: string;
  get: string[];
  set: string[];
  observe: string[];
  calls: Record<string, string>;
};
type PythonClass = { module: string; base: string; properties: string[]; functions: string[]; listeners: string[] };
export interface Snapshot {
  reference: {
    date: string;
    version: string;
    lomUrl: string;
    pythonUrl: string;
    pages: Record<string, string>;
    lom: Record<string, Record<string, { kind: string; access: string[]; type?: string }>>;
    modules: string[];
    python: Record<string, PythonClass>;
  };
  clientVersion: string;
  client: Record<string, Binding>;
  handlers: Record<string, string[]>;
  extraHandlers: Record<string, string[]>;
  direct: Record<string, string>;
  inspection: {
    children?: Record<string, Record<string, [string, boolean]>>;
    fields?: Record<string, string[]>;
    devices?: Record<string, string[]>;
  };
}

export function snapshot(): Snapshot {
  return JSON.parse(fs.readFileSync(new URL("./api-snapshot.json", import.meta.url), "utf8"));
}

export type Surface = "lom" | "python";
export type Status = "typed" | "direct" | "candidate" | "bridge" | "unknown";
export interface Member {
  object: string;
  name: string;
  kind: string;
  type?: string;
  status: Status;
  access: string[];
  typed: string[];
  method?: string;
  getter?: string;
  namespace?: string;
  path?: string;
  command?: string;
  direct?: string;
  handler?: string;
  note?: string;
  url: string;
}

type Kind = keyof typeof NS;
const inspectKinds: Record<string, Kind> = {
  Chain: "chain", DrumChain: "chain", ChainMixerDevice: "chainMixer",
  DrumPad: "pad", Sample: "sample", TakeLane: "lane",
  TuningSystem: "tuning", DeviceIO: "deviceIO",
};
const reportKinds: Record<string, Kind> = {
  Song: "song", Scene: "scene", Track: "track", Clip: "clip", Device: "device", DeviceParameter: "param",
};

// Follow each kind once, even when a rack contains another rack. The inspect
// namespace handles several distinct kinds, each with a separate allowlist.
function paths({ handlers, inspection }: Snapshot) {
  const objects = new Map<Kind, string>([["song", "song"]]);
  const edges = new Map<string, { example: string; inspect: boolean }>();
  for (const [parent, path] of objects) {
    for (const [alias, child] of Object.entries(CHILDREN[parent] ?? {})) {
      const inspect = NS[parent] === "inspect" || !!child.inspect;
      if (inspect) {
        const spec = inspection.children?.[parent]?.[child.prop];
        if (!handlers.inspect?.includes("get_prop") || !spec || spec[0] !== child.kind || spec[1] !== !!child.list) continue;
      } else if (!handlers[NS[parent]]?.includes("get_" + child.prop) || !handlers[NS[child.kind]]) continue;
      const example = path + "." + alias + (child.list ? "[0]" : "");
      edges.set(parent + "." + child.prop, { example, inspect });
      // A device reached through a chain has an inspection ID, never a normal device ID.
      if (!objects.has(child.kind) && (!inspect || NS[child.kind] === "inspect")) objects.set(child.kind, example);
    }
  }
  return { edges, objects };
}

// These routes use a root or an existing object's ID. A registered namespace alone
// cannot produce IDs for nested objects, e.g. Sample or Chain.
const viaGetter: Record<string, [string, string]> = {
  "cue-point": ["song", "get_cue_points"],
  "browser-item": ["browser", "get_instruments"],
};
const roots = new Set(["application", "application-view", "browser", "song", "song-view"]);

export function members(data: Snapshot, surface: Surface): Member[] {
  const { reference: ref, handlers, client } = data;
  const { edges, objects } = paths(data);
  const reachable = new Set([...roots].filter((ns) => handlers[ns]));
  const byNamespace = new Map<string, Kind>();
  for (const kind of objects.keys()) {
    reachable.add(NS[kind]);
    if (NS[kind] !== "inspect") byNamespace.set(NS[kind], kind);
  }
  if (reachable.has("track") && handlers["track-view"]) reachable.add("track-view");
  for (const [ns, [parent, fn]] of Object.entries(viaGetter)) {
    if (handlers[ns] && reachable.has(parent) && handlers[parent].includes(fn)) reachable.add(ns);
  }

  const rows: Member[] = [];
  const installed = patches(data);
  function add(object: string, name: string, kind: string, access: string[]) {
    const py = ref.python[object];
    const binding = client[object];
    const device = py?.base === "Device";
    const inspectKind = inspectKinds[object];
    let namespace = inspectKind ? "inspect" : device ? client.Device.namespace : binding?.namespace ?? (object === "Groove" ? "groove" : undefined);
    const viaEnvelope = installed.sessionEnvelope && callInEnvelope(object, name);
    if (viaEnvelope) namespace = "clip";
    const pathKind = inspectKind ?? (namespace ? byNamespace.get(namespace) : undefined);
    const parent = pathKind && objects.get(pathKind);
    const edge = edges.get(pathKind + "." + name);
    const call = kind === "function";
    const inspected = !call && parent && (edge?.inspect || (inspectKind && data.inspection.fields?.[inspectKind]?.includes(name)));
    const profile = device ? "device" : reportKinds[object];
    const report = installed.reports && parent && profile && profile === pathKind && kind === "property" &&
      (surface === "python" || access.includes("get")) && (device
        ? data.inspection.devices?.[object]?.includes(name)
        : data.inspection.fields?.[profile]?.includes(name));
    const command = report ? `able inspect "${parent}" ${name}` : undefined;
    if (inspected) namespace = "inspect";
    const routed = namespace && reachable.has(namespace);
    const method = call ? binding?.calls[name] : undefined;
    const pooled = installed.groove && ((object === "Song" && name === "groove_pool") ||
      (object === "Clip" && name === "groove") || (object === "Groove" && name !== "canonical_parent"));
    const direct = inspected || report ? "remote-script/Inspect.py" : pooled ? "remote-script/patch.py" : viaEnvelope ? "lib/envelope.ts"
      : call ? data.direct[namespace + "." + name] : undefined;
    let handler = inspected ? "get_prop" : viaEnvelope ? "insert_envelope_step"
      : namespace && handlers[namespace]?.find((fn) => call ? fn === name : fn === "get_" + name);
    // Application's version methods arrive via get_prop, whose dispatch looks up get_<prop>.
    const getter = call && handler?.startsWith("get_") && binding?.get.includes(name.slice(4)) ? name.slice(4) : undefined;
    const typed = call ? (method || getter ? ["call"] : []) : (["get", "set", "observe"] as const)
      .filter((op) => binding?.[op].includes(name) && (surface === "python" || access.includes(op)));
    const pythonName = call ? py?.functions.includes(name) : py?.properties.includes(name);
    const eventOnly = surface === "lom" && access.length === 1 && access[0] === "observe";
    const type = ref.lom[object]?.[name]?.type;
    const child = type && Object.hasOwn(ref.pages, type.replace(/^list of /, ""));
    const path = !routed || call || eventOnly || !parent || (inspectKind && !inspected) || (report && !typed.length) ? undefined :
      edge?.example ?? (child && !pooled ? undefined : parent + "." + name);
    let status: Status;
    let note: string | undefined;
    if (!routed || (inspectKind && !inspected)) {
      status = "bridge";
      note = inspectKind && parent ? "Outside the read-only inspection handler" : "No mapped object route";
    } else if (typed.length) {
      status = "typed";
      if (child && !handler && name !== "view") note = "Typed name only. Child ID conversion is missing";
    } else if (direct) {
      status = "direct";
      if (report) {
        namespace = "inspect";
        handler = "describe";
        note = device ? "Read-only. Requires this device class at the example index" : "Read-only inspection";
      }
      if (inspected) note = "Read-only inspection";
      if (pooled) note = "Groove patch. The pool returns a list of groove summaries";
      if (viaEnvelope) note = "Used inside the Session clip step writer. No standalone envelope ID";
    } else if (child && !handler) {
      status = "bridge";
      note = "No child ID conversion";
    } else if (!pythonName && !handler && !(eventOnly && py?.listeners.includes(name))) {
      status = "unknown";
      note = "No matching Python reference entry";
    } else {
      status = "candidate";
      note = device ? "Requires a matching device instance" : "Check arguments and result conversion in Live";
    }
    const url = surface === "lom" ? ref.lomUrl + ref.pages[object] + "/#" + name
      : ref.pythonUrl + "Live." + py.module + ".runtime/";
    rows.push({ object, name, kind, status, access, typed, method, getter, namespace, path, command, direct, handler, note, url,
      type: surface === "lom" ? type : undefined });
  }
  if (surface === "lom") {
    for (const [object, entries] of Object.entries(ref.lom)) {
      for (const [name, spec] of Object.entries(entries)) {
        add(object, name, spec.kind, spec.access);
      }
    }
  } else {
    for (const [object, py] of Object.entries(ref.python)) {
      for (const name of py.properties) add(object, name, "property", py.listeners.includes(name) ? ["observe"] : []);
      for (const name of py.functions) add(object, name, "function", ["call"]);
    }
  }
  return rows;
}

// The installed clip handler looks up or creates an envelope and inserts a step in one call.
function callInEnvelope(object: string, name: string): boolean {
  return (object === "Clip" && (name === "automation_envelope" || name === "create_automation_envelope"))
    || (object === "Envelope" && name === "insert_step");
}

export function counts(rows: Member[]) {
  const result = { total: rows.length, typed: 0, direct: 0, candidate: 0, bridge: 0, unknown: 0 };
  for (const row of rows) result[row.status]++;
  const matched = result.typed + result.direct;
  return { ...result, matched, gaps: result.total - matched };
}

// Every row belongs to one kind. The Python reference groups children with properties.
export const memberKinds = ["property", "child", "function"] as const;
export function coverage(rows: Member[]) {
  const byKind = memberKinds.map((kind) => ({
    kind, ...counts(rows.filter((r) => r.kind === kind)),
  })).filter((group) => group.total > 0);
  const inspectionReads = rows.filter((r) => r.status === "direct" && r.namespace === "inspect").length;
  return { ...counts(rows), byKind, inspectionReads };
}

export function patches({ handlers: h, direct }: Snapshot) {
  return {
    inspection: h.inspect?.includes("get_prop") ?? false,
    reports: !!(h.inspect?.includes("describe") && direct["inspect.describe"]),
    batch: !!h.batch?.includes("run"),
    groove: !!h.groove && h.song?.includes("get_groove_pool") && h.clip?.includes("get_groove") && h.clip?.includes("set_groove"),
    sessionEnvelope: h.clip?.includes("insert_envelope_step") && h.clip?.includes("clear_envelope_for_param"),
    sidechain: ["get", "set", "restore"].every((op) => h.device?.includes(op + "_sidechain_routing")),
  };
}
