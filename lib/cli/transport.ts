// Transport and scenes: fire, play, stop, tempo, levels.
import { fireScene, peakLevels, stopTransport } from "../song.js";
import { parseArgs, num } from "./args.js";
import { pick } from "./refs.js";
import type { Command } from "./types.js";

export const fire: Command = {
  summary: "fire a scene (stops everything else first, starts the transport)",
  usage: "able fire <scene>   (1-based number as in scripts/, or exact scene name)",
  async run(args, ctx) {
    if (!args[0]) throw new Error(this.usage);
    const live = await ctx.live();
    const scenes = await live.song.get("scenes");
    const numeric = /^\d+$/.test(args[0].trim());
    const index = numeric ? Number(args[0]) - 1 : pick(scenes, args[0], (s) => s.raw.name, "scene").index;
    if (!scenes[index]) throw new Error(`no scene ${args[0]} (the set has ${scenes.length})`);
    await fireScene(live, index);
    return { fired: index + 1, name: scenes[index].raw.name };
  },
};

export const play: Command = {
  summary: "start the transport",
  usage: "able play",
  async run(_a, ctx) {
    const live = await ctx.live();
    await live.song.startPlaying();
    return { playing: true };
  },
};

export const stop: Command = {
  summary: "stop the transport and all clips",
  usage: "able stop",
  async run(_a, ctx) {
    await stopTransport(await ctx.live());
    return { playing: false };
  },
};

export const tempo: Command = {
  summary: "read or set the tempo",
  usage: "able tempo [bpm]",
  async run(args, ctx) {
    const live = await ctx.live();
    if (args[0] !== undefined) {
      const bpm = Number(args[0]);
      if (!(bpm >= 20 && bpm <= 999)) throw new Error(`tempo must be 20-999, got "${args[0]}"`);
      await live.song.set("tempo", bpm);
    }
    return { tempo: await live.song.get("tempo") };
  },
};

export const levels: Command = {
  summary: "peak level per track + master while playing; always stops the transport after",
  usage: "able levels [--scene N] [--ms 4000]",
  async run(args, ctx) {
    const p = parseArgs(args);
    const scene = num(p, "scene");
    const ms = num(p, "ms", 4000)!;
    const live = await ctx.live();
    const tracks = await live.song.get("tracks");
    try {
      if (scene !== undefined) await fireScene(live, scene - 1);
      else if (!(await live.song.get("is_playing"))) await live.song.startPlaying();
      const peaks = await peakLevels(live, tracks, ms);
      return peaks.map((x) => ({ track: x.name, peak: Number(x.peak.toFixed(3)), db: x.peak > 0 ? Number((20 * Math.log10(x.peak)).toFixed(1)) : null, flag: x.peak >= 0.999 ? "CLIPPING" : x.peak >= 0.9 ? "hot" : undefined }));
    } finally {
      await stopTransport(live);
    }
  },
};
