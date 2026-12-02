// Load a catalog entry (or a raw browser path) onto a track, creating the track if asked.
// usage: node_modules/.bin/tsx scripts/live-load.ts <catalog-id | root:Seg/Seg/Seg> --track "<name|index>" [--new-midi | --new-audio]
import { withLive, track as findTrack, print } from "../lib/live.js";
import { loadAndConfirm, ROOTS, type Root } from "../lib/browser.js";
import { loadEntry } from "../lib/catalog.js";

const args = process.argv.slice(2);
// A flag's value is the next arg, but only if it isn't itself a flag. indexOf = -1 must not read args[0].
const flag = (n: string) => {
  const i = args.indexOf(`--${n}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) throw new Error(`--${n} needs a value`);
  return v;
};
const trackRef = flag("track");
const newMidi = args.includes("--new-midi");
const newAudio = args.includes("--new-audio");
const what = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--track");
const usage = "usage: live-load <catalog-id | root:Seg/Seg> --track <name|index> [--new-midi|--new-audio]";
if (!what) throw new Error(usage);
if (!trackRef && !newMidi && !newAudio) throw new Error(`no --track given. ${usage}`);

let root: Root;
let segs: string[];
let uri: string | undefined;
if (what.includes(":")) {
  const c = what.indexOf(":"); // split on the first ":" only; later ones belong to the path
  const r = what.slice(0, c);
  if (!(ROOTS as readonly string[]).includes(r)) throw new Error(`unknown root "${r}"; roots are ${ROOTS.join(", ")}`);
  root = r as Root;
  segs = what.slice(c + 1).split("/");
} else {
  const e = loadEntry(what) as { load?: { root: Root; path: string[]; uri?: string } };
  if (!e.load) throw new Error(`catalog entry "${what}" has no load path yet; run scripts/browser-dump.ts`);
  root = e.load.root;
  segs = e.load.path;
  uri = e.load.uri; // tiebreak when sibling names repeat
}

print(
  await withLive(async (live) => {
    let t;
    if (newMidi || newAudio) {
      t = newMidi ? await live.song.createMidiTrack(-1) : await live.song.createAudioTrack(-1);
      if (trackRef) await t.set("name", trackRef);
    } else {
      const ref = /^\d+$/.test(trackRef ?? "") ? Number(trackRef) : trackRef!;
      t = await findTrack(live, ref);
      if (!t) throw new Error(`no track at index ${ref}`);
    }
    const loaded = await loadAndConfirm(live, t, root, segs, uri); // waits for the device, so the list below is current
    const devices = await t.get("devices");
    return { track: await t.get("name"), loaded, devices: await Promise.all(devices.map((d) => d.get("name"))) };
  }),
);
