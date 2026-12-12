// `able arrange`: song.yaml sections -> the Arrangement timeline. The work is lib/arrange.ts (shared
// with scripts/arrange-build.ts); this only parses flags and resolves the file against the client's cwd.
import path from "node:path";
import { arrangeSong, readSong } from "../arrange.js";
import { parseArgs, num } from "./args.js";
import type { Command } from "./types.js";

export const arrange: Command = {
  summary: "song.yaml -> Arrangement: each section's Session clips, back to back, tiled to length",
  usage: "able arrange <song.yaml> [--start 1] [--dry-run] [--force]",
  help: [
    "  song.yaml = sections: [{name, scene, bars}]; scene is 1-based. songs/ukg.yaml is the worked example.",
    "  --start B   1-based bar the first section lands on; sections follow back to back.",
    "  --dry-run   validate against the set and print the plan; writes nothing.",
    "  A clip shorter than its section is tiled (it must divide the section evenly); a longer one fails.",
    "  A track with no clip in a section's scene leaves a gap there. The yaml and every clip are checked",
    "  before anything is written. Our clips in the way are replaced; a foreign one aborts (--force).",
    "  After a write, Live shows the Arranger with the playhead on --start - only if the transport is stopped.",
    "  Output: {placed: [{section, track, clip, bar, bars, copies}], skipped, replaced, endBar}. Bars are 1-based.",
  ].join("\n"),
  async run(args, ctx) {
    const p = parseArgs(args, ["dry-run", "force"]);
    const [file] = p.pos;
    if (!file || p.pos.length > 1) throw new Error(this.usage);
    const startBar = num(p, "start", 1)!;
    if (!Number.isInteger(startBar) || startBar < 1) throw new Error(`--start must be a whole bar number >= 1, got "${startBar}"`);
    const sections = readSong(path.resolve(ctx.cwd, file), file); // a bad yaml fails before Live is touched
    const live = await ctx.live();
    return { song: file, ...(await arrangeSong(live, sections, { startBar, force: !!p.flags.force, dryRun: !!p.flags["dry-run"] })) };
  },
};
