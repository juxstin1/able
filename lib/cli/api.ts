import { counts, members, patches, snapshot } from "../api.js";
import { parseArgs } from "./args.js";
import type { Command } from "./types.js";

export const api: Command = {
  summary: "offline Live API map, versioned bindings and gaps",
  usage: "able api [Class.member|search] [--python] [--gaps] [--classes]",
  help: [
    "Default is the published Live Object Model. --python selects the separate Python runtime reference.",
    "--gaps filters out typed bindings and direct calls. --classes groups by class.",
    "Examples: able api Track.create_take_lane, able api RackDevice --gaps, able api Envelope --python",
    "Counts come from a file scan. A candidate still needs a host test. See docs/api-map.md.",
  ].join("\n"),
  async run(args) {
    const options = ["python", "gaps", "classes"];
    if (args.some((s) => s.startsWith("--") && !options.includes(s.slice(2)))) throw new Error(this.usage);
    const { flags, pos } = parseArgs(args, options);
    if (pos.length > 1) throw new Error(this.usage);
    const data = snapshot();
    const surface = flags.python ? "python" : "lom";
    let rows = members(data, surface);
    const q = pos[0]?.toLowerCase();
    if (q) {
      const exact = rows.filter((r) => r.object.toLowerCase() === q || (r.object + "." + r.name).toLowerCase() === q);
      rows = exact.length ? exact : rows.filter((r) => (r.object + "." + r.name).toLowerCase().includes(q));
    }
    if (flags.gaps) rows = rows.filter((r) => r.status !== "typed" && r.status !== "direct");
    const summary = {
      reference: surface === "lom" ? "Live Object Model " + data.reference.version : "Live 12 Python runtime reference",
      sourceDate: data.reference.date,
      client: "ableton-js " + data.clientVersion,
      evidence: "Static snapshot. No host tests.",
      ...counts(rows),
    };
    if (flags.classes) {
      const classes = [...new Set(rows.map((r) => r.object))].map((object) => ({
        object, ...counts(rows.filter((r) => r.object === object)),
      }));
      return { ...summary, classes };
    }
    if (q || flags.gaps) return { ...summary, members: rows };
    return { ...summary, patches: patches(data), extraHandlers: data.extraHandlers, usage: this.usage };
  },
};
