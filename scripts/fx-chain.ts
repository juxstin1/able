// Build a device chain onto a track: load each ref in order, in slot order.
// usage: node_modules/.bin/tsx scripts/fx-chain.ts <ref:slot[:note]> [ref:slot ...] --track "<name|i>"
//        node_modules/.bin/tsx scripts/fx-chain.ts --id <chain-id> --track "<name|i>"
// Devices append to the track in the order given - put source before shape before dynamics etc.
// Judge it after: tsx scripts/chain.ts add "<context>" <ref:slot> ... --keep|--bin|--meh
import { withLive, track as findTrack, print } from "../lib/live.js";
import { loadAndConfirm, type Root } from "../lib/browser.js";
import { loadEntry } from "../lib/catalog.js";
import { loadChains, validate, type ChainNode } from "../lib/graph.js";

const args = process.argv.slice(2);
const usage = 'usage: fx-chain.ts <ref:slot[:note]> ... --track "<name|i>"  OR  fx-chain.ts --id <chain-id> --track "<name|i>"';
// A flag's value is the next arg, but only if it isn't itself a flag. indexOf = -1 must not read args[0].
const flag = (n: string) => {
  const i = args.indexOf(`--${n}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) throw new Error(`--${n} needs a value. ${usage}`);
  return v;
};
const trackRef = flag("track");
if (!trackRef) throw new Error(usage);

let nodes: ChainNode[];
const id = flag("id");
if (id !== undefined) {
  const chain = loadChains().find((c) => c.id === id);
  if (!chain) throw new Error(`no chain "${id}"`);
  nodes = chain.nodes;
} else {
  nodes = args
    .filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--track")
    .map((s) => {
      const [ref, slot, ...note] = s.split(":");
      if (!slot) throw new Error(`node "${s}" needs ref:slot`);
      return { ref, slot: slot as ChainNode["slot"], note: note.length ? note.join(":") : undefined };
    });
  if (!nodes.length) throw new Error(`no chain nodes given. ${usage}`);
}
const err = validate(nodes);
if (err) throw new Error(err);

print(
  await withLive(async (live) => {
    const ref = /^\d+$/.test(trackRef) ? Number(trackRef) : trackRef;
    const t = await findTrack(live, ref);
    if (!t) throw new Error(`no track at index ${ref}`);
    const loaded: { ref: string; slot: string; note?: string; device: string }[] = [];
    const skipped: { ref: string; reason: string }[] = [];
    for (const n of nodes) {
      let entry;
      try {
        entry = loadEntry(n.ref) as { load?: { root: Root; path: string[]; uri?: string } };
      } catch {
        skipped.push({ ref: n.ref, reason: "not a catalog id" });
        continue;
      }
      if (!entry.load) {
        skipped.push({ ref: n.ref, reason: "no load path yet; run scripts/browser-dump.ts" });
        continue;
      }
      // Waits for the device to appear; throws if it never does, so a half-built chain stops here, not silently.
      const name = await loadAndConfirm(live, t, entry.load.root, entry.load.path, entry.load.uri);
      loaded.push({ ref: n.ref, slot: n.slot, note: n.note, device: name });
    }
    return { track: await t.get("name"), loaded, skipped };
  }),
);
