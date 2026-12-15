// Read-only views of the set: status, track, params, clips. Everything is batched - names, ids, class
// names and clip times already ride along with each list (.raw), so these cost 2-3 round trips total.
import { getOp, batch, results, getProps, deviceParams } from "../batch.js";
import { NOTE_NAMES, isOurClip, OWN_MARK } from "../midi.js";
import { padsFor } from "../kits.js";
import { parseArgs, str } from "./args.js";
import { parsePath, resolve } from "./path.js";
import { resolveDevice, resolveTrack } from "./refs.js";
import type { Command } from "./types.js";

const clean = (n: string) => n.replace(OWN_MARK, "");

export const inspect: Command = {
  summary: "read settings and option labels for a song, track, scene, clip, device or nested object",
  usage: "able inspect [object-path] [field ...]",
  help: [
    "Defaults to song. Omit fields to read the object's available settings in one report.",
    "Also accepts parameters, samples, rack chains, pads, take lanes, song.tuning and Max I/O. See able help paths.",
    "Values retain numeric indices. Labels resolve option names. Unavailable lists individual read errors.",
    'able inspect "track[Keys].device[Drift]" voice_mode_index voice_count_index',
    'able inspect "track[0].device[0].chain[0].device[0]"',
    "Requires the inspection patch and a running Live instance.",
  ].join("\n"),
  async run([path = "song", ...fields], ctx) {
    const steps = parsePath(path);
    if (fields.some((f) => !/^[a-z][a-z0-9_]*$/.test(f)) || new Set(fields).size !== fields.length) {
      throw new Error(this.usage);
    }
    const live = await ctx.live();
    const { node, prop } = await resolve(live, steps);
    if (prop) throw new Error("Use an object path and separate field names with spaces. " + this.usage);
    if (node.raw === null) throw new Error(path + " is empty");
    if (["mixer", "chainMixer", "slot", "groove"].includes(node.kind)) {
      throw new Error("Use able get for " + node.kind + " paths");
    }
    return live.sendCommand({ ns: "inspect", nsid: node.nsid, name: "describe", args: { kind: node.kind, fields } });
  },
};

export const status: Command = {
  summary: "tempo, transport, every track with its devices",
  usage: "able status",
  async run(_args, ctx) {
    const live = await ctx.live();
    const ops = [getOp("song", undefined, "tempo"), getOp("song", undefined, "is_playing"), getOp("song", undefined, "tracks"), getOp("song", undefined, "return_tracks"), getOp("song", undefined, "scenes")];
    const [tempo, playing, tracks, returns, scenes] = results(ops, await batch(live, ops));
    const per: ReturnType<typeof getOp>[] = [];
    for (const t of tracks) per.push(getOp("track", t.id, "has_midi_input"), getOp("track", t.id, "devices"));
    const info = results(per, await batch(live, per));
    return {
      tempo,
      playing,
      scenes: scenes.length,
      tracks: tracks.map((t: any, i: number) => ({ i, name: t.name, type: info[i * 2] ? "midi" : "audio", mute: t.mute, solo: t.solo, devices: info[i * 2 + 1].map((d: any) => d.name) })),
      returns: returns.map((t: any) => t.name),
    };
  },
};

export const track: Command = {
  summary: "one track: devices, session clips, arrangement clips",
  usage: "able track <ref>",
  async run(args, ctx) {
    if (!args[0]) throw new Error(this.usage);
    const live = await ctx.live();
    const { track: t, index, name } = await resolveTrack(live, args[0]);
    const [devices, slots, arr] = await getProps(live, [
      { ns: "track", nsid: t.raw.id, prop: "devices" },
      { ns: "track", nsid: t.raw.id, prop: "clip_slots" },
      { ns: "track", nsid: t.raw.id, prop: "arrangement_clips" },
    ]);
    const full = slots.map((s: any, slot: number) => ({ s, slot })).filter(({ s }: any) => s.has_clip);
    const ops = full.map(({ s }: any) => getOp("clip_slot", s.id, "clip"));
    const clips = results(ops, await batch(live, ops));
    return {
      track: name,
      index,
      devices: devices.map((d: any) => ({ name: d.name, class: d.class_name })),
      session: full.map(({ slot }: any, i: number) => {
        const c = clips[i];
        return { slot, name: clean(c.name), length: c.end_time - c.start_time, ours: isOurClip(c.name) };
      }),
      arrangement: arr.map((c: any) => ({ start: c.start_time, end: c.end_time, bar: c.start_time / 4 + 1, name: clean(c.name), ours: isOurClip(c.name) })),
    };
  },
};

export const params: Command = {
  summary: "every parameter of a device: name, value, min, max",
  usage: "able params <track> <device> [--filter text]",
  async run(args, ctx) {
    const p = parseArgs(args);
    if (p.pos.length < 2) throw new Error(this.usage);
    const live = await ctx.live();
    const { track: t, name: tn } = await resolveTrack(live, p.pos[0]);
    const { device, name: dn } = await resolveDevice(t, p.pos[1]);
    const f = str(p, "filter")?.toLowerCase();
    const all = await deviceParams(live, device.raw.id);
    const rows = all.map((x, i) => ({ i, name: x.name, value: x.value, min: x.min, max: x.max, ...(x.is_quantized ? { quantized: true } : {}) }));
    return { track: tn, device: dn, class: (device.raw as any).class_name, count: all.length, params: f ? rows.filter((r) => r.name.toLowerCase().includes(f)) : rows };
  },
};

const noteName = (p: number) => `${NOTE_NAMES[p % 12]}${Math.floor(p / 12) - 2}`;

export const clips: Command = {
  summary: "read a track's clips back as rows or a bar/beat grid (Arrangement and Session)",
  usage: 'able clips <track> [--kit "X.adg"] [--grid]',
  async run(args, ctx) {
    const p = parseArgs(args, ["grid"]);
    if (!p.pos[0]) throw new Error(this.usage);
    const live = await ctx.live();
    const { track: t, name } = await resolveTrack(live, p.pos[0]);
    const kit = str(p, "kit");
    const pads: Record<string, number> = kit ? padsFor(kit).pads : {};
    const role = (n: number) => Object.entries(pads).find(([, v]) => v === n)?.[0];
    const [slots, arr] = await getProps(live, [
      { ns: "track", nsid: t.raw.id, prop: "clip_slots" },
      { ns: "track", nsid: t.raw.id, prop: "arrangement_clips" },
    ]);
    const full = slots.map((s: any, i: number) => ({ s, i })).filter(({ s }: any) => s.has_clip);
    const sOps = full.map(({ s }: any) => getOp("clip_slot", s.id, "clip"));
    const sessionClips = results(sOps, await batch(live, sOps));
    const all: { where: string; c: any }[] = [...arr.map((c: any) => ({ where: "arrangement", c })), ...sessionClips.map((c: any, k: number) => ({ where: `session scene ${full[k].i + 1}`, c }))];
    // One batch for every clip's notes (MIDI) - audio clips have none and asking throws.
    const midi = all.filter((x) => x.c.is_midi_clip);
    const nOps = midi.flatMap((x) => [getOp("clip", x.c.id, "notes"), getOp("clip", x.c.id, "length")]);
    const nRes = results(nOps, await batch(live, nOps));
    const out = all.map(({ where, c }) => {
      if (!c.is_midi_clip) return { where, name: clean(c.name), kind: "audio", startBeat: c.start_time, lengthBeats: c.end_time - c.start_time };
      const k = midi.findIndex((x) => x.c === c);
      const tuples: number[][] = nRes[k * 2];
      const len: number = nRes[k * 2 + 1];
      const rows = tuples
        .map(([pitch, time, dur, vel]) => ({ bar: Math.floor(time / 4) + 1, beat: Number((time % 4).toFixed(3)), step16: Number((time * 4).toFixed(2)), pitch: role(pitch) ?? noteName(pitch), vel, dur: Number(dur.toFixed(3)) }))
        .sort((a, b) => a.step16 - b.step16 || String(a.pitch).localeCompare(String(b.pitch)));
      const e: Record<string, unknown> = { where, name: clean(c.name), startBeat: c.start_time, lengthBeats: len, bars: len / 4, notes: rows.length };
      if (p.flags.grid) {
        // One line per sound, 16ths across the clip, so the pattern is visible instead of listed.
        const steps = Math.round(len * 4);
        const by = new Map<string, string[]>();
        for (const r of rows) {
          const key = String(r.pitch);
          if (!by.has(key)) by.set(key, Array(steps).fill("."));
          const idx = Math.round(r.step16);
          if (idx < steps) by.get(key)![idx] = Math.abs(r.step16 - idx) > 0.02 ? "~" : r.vel > 95 ? "X" : r.vel > 60 ? "x" : "o";
        }
        e.grid = Object.fromEntries([...by].map(([k, v]) => [k, v.join("").replace(/(.{16})/g, "$1|")]));
      } else e.rows = rows;
      return e;
    });
    return { track: name, kit: kit ?? "(none - note names)", clips: out, legend: p.flags.grid ? "X loud, x mid, o ghost, ~ off-grid, . rest; | = bar" : undefined };
  },
};
