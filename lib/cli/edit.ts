// Generic reads and writes: get/set by path, tune several params, raw ops. The anti-hard-coding primitives.
import { batch, deviceParams, setOp, type Op } from "../batch.js";
import { getPath, setPath } from "./path.js";
import { closest, parseNumeric, resolveDevice, resolveTrack } from "./refs.js";
import type { Command } from "./types.js";

export const get: Command = {
  summary: "read anything by path: song.tempo, track[Bass].device[Operator].param[Filter Freq].value",
  usage: "able get <path>   (grammar: able help paths)",
  async run(args, ctx) {
    if (args.length !== 1) throw new Error(this.usage);
    return getPath(await ctx.live(), args[0]);
  },
};

export const set: Command = {
  summary: 'write anything by path; param values accept "40%" of min..max',
  usage: "able set <path> <value>   (grammar: able help paths)",
  async run(args, ctx) {
    if (args.length !== 2) throw new Error(this.usage);
    return setPath(await ctx.live(), args[0], args[1]);
  },
};

export const tune: Command = {
  summary: 'set several device params at once: tune Bass Operator "Filter Freq=40%" "Ae Decay=0.5"',
  usage: "able tune <track> <device> Name=value ...",
  help: "An unknown param name fails the whole command (exit 1) and sets nothing; the error lists the 3 closest real names.\nOut-of-range values are clamped, applied, and listed as clamped: [{name, asked, set}].",
  async run(args, ctx) {
    if (args.length < 3) throw new Error(this.usage);
    const live = await ctx.live();
    const { track, name: tn } = await resolveTrack(live, args[0]);
    const { device, name: dn } = await resolveDevice(track, args[1]);
    const params = await deviceParams(live, device.raw.id);
    const byName = new Map(params.map((p) => [p.name, p]));
    const ops: Op[] = [];
    const sent: { name: string; value: number }[] = [];
    const unknown: string[] = [];
    const clamped: { name: string; asked: number; set: number }[] = [];
    // Everything is parsed and checked before anything is sent: a typo'd name must not leave the
    // device half-tuned, so one unknown name fails the whole command and changes nothing.
    for (const pair of args.slice(2)) {
      const eq = pair.lastIndexOf("=");
      if (eq < 1) throw new Error(`"${pair}" is not Name=value`);
      const p = byName.get(pair.slice(0, eq).trim());
      if (!p) {
        unknown.push(pair.slice(0, eq).trim());
        continue;
      }
      // Clamp like lib/song.ts setParams (one slightly-out value should not abort a chain), but say so.
      const asked = parseNumeric(pair.slice(eq + 1), p.min, p.max);
      const v = Math.max(p.min, Math.min(p.max, asked));
      if (v !== asked) clamped.push({ name: p.name, asked, set: v });
      ops.push(setOp("device-parameter", p.id, "value", v));
      sent.push({ name: p.name, value: v });
    }
    if (unknown.length) {
      const names = params.map((p) => p.name);
      const lines = unknown.map((u) => `"${u}" (closest: ${closest(u, names).join(", ")})`);
      throw new Error(`unknown param${unknown.length > 1 ? "s" : ""} on "${dn}": ${lines.join("; ")}. Nothing was set.`);
    }
    // Order matters when a mode switch gates other params: they go in argument order, in one tick.
    const res = await batch(live, ops);
    const disabled: string[] = [];
    const set: Record<string, number> = {};
    res.forEach((r, i) => {
      if (r.ok) set[sent[i].name] = sent[i].value;
      else disabled.push(`${sent[i].name} (${r.error})`); // present but inapplicable, e.g. Tremolo Shape in Pan mode
    });
    return { track: tn, device: dn, set, ...(clamped.length ? { clamped } : {}), ...(disabled.length ? { disabled } : {}) };
  },
};

export const raw: Command = {
  summary: "escape hatch: send ops straight to Live in one batch",
  usage: `able raw '[{"ns":"song","name":"get_prop","args":{"prop":"tempo"}}]'   (or pipe the JSON)`,
  async run(args, ctx) {
    const text = args[0] ?? ctx.stdin;
    if (!text) throw new Error(this.usage);
    const ops = JSON.parse(text) as Op[];
    if (!Array.isArray(ops)) throw new Error("ops must be a JSON array of {ns, nsid?, name, args?}");
    return batch(await ctx.live(), ops);
  },
};
