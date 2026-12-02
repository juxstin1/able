// Refresh catalog stubs + index.yaml. Never overwrites an entry that already exists on disk, in any kind dir.
// The index is rebuilt from every entry file on disk, so hand-added entries stay in it.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { CATALOG, LIVE_CORE, FACTORY_PACKS, VST3_DIRS, VST2_DIRS } from "../lib/paths.js";
import { stub, KIND_DIR, type Entry, type Kind, type Format } from "../lib/catalog.js";
import { print } from "../lib/live.js";

const KNOWN_INSTRUMENTS = [/^surge xt$/i, /^fabfilter (one|twin)/i, /^k1v/i, /^speedrum/i, /^drumtraqs/i, /^serum ?\d*$/i, /^vital/i, /^massive/i];
const slug = (s: string) =>
  s.toLowerCase().replace(/\.(vst3|dll)$/i, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const clean = (s: string) => s.replace(/\.(vst3|dll)$/i, "").replace(/_x64$/i, "");
const ls = (dir: string) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

function plugin(file: string, format: Format, source: string): Entry {
  const name = clean(file);
  const isInst = KNOWN_INSTRUMENTS.some((r) => r.test(name));
  const isComponent = /^(nectar|neutron|ozone) \d+ .+/i.test(name);
  const e = stub({ id: slug(name), kind: isInst ? "instrument" : "effect", format, name, source });
  if (isComponent) e.tags.push("component");
  if (!isInst && !isComponent) e.unclassified = true;
  return e;
}

const found: Entry[] = [];
const native: [string, Kind][] = [
  ["Instruments", "instrument"],
  ["Audio Effects", "effect"],
  ["MIDI Effects", "midi-effect"],
];
for (const [folder, kind] of native)
  for (const d of ls(path.join(LIVE_CORE, "Devices", folder)))
    if (d.isDirectory() && !d.name.startsWith("Ableton Folder") && d.name !== "Legacy")
      found.push(stub({ id: slug(d.name), kind, format: "native", name: d.name, source: "core-library" }));
found.push(stub({ id: "drum-rack", kind: "instrument", format: "native", name: "Drum Rack", source: "core-library" }));
found.push(stub({ id: "instrument-rack", kind: "instrument", format: "native", name: "Instrument Rack", source: "core-library" }));

for (const root of VST3_DIRS) {
  const walk = (dir: string, depth: number) => {
    for (const d of ls(dir)) {
      const full = path.join(dir, d.name);
      if (/\.vst3$/i.test(d.name)) found.push(plugin(d.name, "vst3", full));
      else if (d.isDirectory() && depth < 1) walk(full, depth + 1);
    }
  };
  walk(root, 0);
}
for (const root of VST2_DIRS)
  for (const d of ls(root)) {
    if (/\.dll$/i.test(d.name) && !/^iZ/.test(d.name)) found.push(plugin(d.name, "vst2", path.join(root, d.name)));
    else if (d.isDirectory())
      for (const f of ls(path.join(root, d.name)))
        if (/\.dll$/i.test(f.name)) found.push(plugin(f.name, "vst2", path.join(root, d.name, f.name)));
  }
for (const d of ls(FACTORY_PACKS))
  if (d.isDirectory())
    found.push(
      stub({ id: `pack-${slug(d.name)}`, kind: "pack", format: "pack", name: d.name, source: path.join(FACTORY_PACKS, d.name) }),
    );

const seen = new Map<string, Entry>();
for (const e of found) if (!seen.has(e.id)) seen.set(e.id, e);

// Where every entry already lives, in ANY kind dir and whatever the filename. An entry hand-moved between
// dirs must be found here, not re-stubbed in the scanned kind's dir where the stub would shadow the edited file.
type OnDisk = { rel: string; entry: Entry };
const onDisk = new Map<string, OnDisk>();
const dupes: string[] = [];
for (const dir of Object.values(KIND_DIR))
  for (const f of ls(path.join(CATALOG, dir))) {
    if (!f.isFile() || !/\.ya?ml$/i.test(f.name)) continue;
    const rel = `${dir}/${f.name}`;
    const entry: Entry = YAML.parse(fs.readFileSync(path.join(CATALOG, rel), "utf8"));
    if (!entry?.id) continue;
    if (onDisk.has(entry.id)) dupes.push(`${entry.id}: ${onDisk.get(entry.id)!.rel} and ${rel}`);
    else onDisk.set(entry.id, { rel, entry });
  }

let created = 0;
let kept = 0;
for (const e of seen.values()) {
  if (onDisk.has(e.id)) {
    kept++;
    continue;
  }
  const rel = `${KIND_DIR[e.kind]}/${e.id}.yaml`;
  fs.writeFileSync(path.join(CATALOG, rel), YAML.stringify(e));
  onDisk.set(e.id, { rel, entry: e });
  created++;
}

// The index covers every entry file on disk, not just what this scan saw: a hand-added entry (or one for a
// device that is uninstalled right now) must not drop out of the index. Scanned ids first, to keep the order stable.
const index: Record<string, unknown> = {};
const orphans: string[] = [];
for (const id of [...seen.keys(), ...onDisk.keys()]) {
  if (index[id]) continue;
  const { rel, entry: final } = onDisk.get(id)!;
  if (!seen.has(id)) orphans.push(id);
  index[id] = {
    path: rel,
    id,
    kind: final.kind,
    format: final.format,
    name: final.name,
    tags: final.tags ?? [],
    good_for: final.good_for ?? "",
  };
}
fs.writeFileSync(path.join(CATALOG, "index.yaml"), YAML.stringify(index));
print({ created, kept, total: Object.keys(index).length, notScanned: orphans, duplicateIds: dupes });
