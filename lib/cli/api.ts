import { counts, coverage, memberKinds, members, patches, snapshot } from "../api.js";
import { oneOf, parseArgs } from "./args.js";
import type { Command } from "./types.js";

export const api: Command = {
  summary: "offline Live API map, versioned bindings and gaps",
  usage: "able api [Class.member|search] [--python] [--kind property|child|function] [--gaps] [--classes]",
  help: [
    "Default is the published Live Object Model. --python selects the separate Python runtime reference.",
    "--gaps filters out typed bindings and direct calls. --classes groups by class.",
    "Use --kind function --gaps to see missing calls. Python groups children with properties.",
    "Examples: able api Track.create_take_lane, able api RackDevice --gaps, able api Envelope --python",
    "Counts come from a file scan. A candidate still needs a host test. See docs/api-map.md.",
  ].join("\n"),
  async run(args) {
    const options = ["python", "gaps", "classes"];
    if (args.some((s) => s.startsWith("--") && !options.includes(s.slice(2)) && !/^--kind(?:=|$)/.test(s))) throw new Error(this.usage);
    const parsed = parseArgs(args, options);
    const { flags, pos } = parsed;
    const kind = oneOf(parsed, "kind", memberKinds);
    if (pos.length > 1) throw new Error(this.usage);
    const data = snapshot();
    const surface = flags.python ? "python" : "lom";
    let rows = members(data, surface);
    const q = pos[0]?.toLowerCase();
    if (q) {
      const exact = rows.filter((r) => r.object.toLowerCase() === q || (r.object + "." + r.name).toLowerCase() === q);
      rows = exact.length ? exact : rows.filter((r) => (r.object + "." + r.name).toLowerCase().includes(q));
    }
    if (kind) rows = rows.filter((r) => r.kind === kind);
    if (flags.gaps) rows = rows.filter((r) => r.status !== "typed" && r.status !== "direct");
    const summary = {
      reference: surface === "lom" ? "Live Object Model " + data.reference.version : "Live 12 Python runtime reference",
      sourceDate: data.reference.date,
      client: "ableton-js " + data.clientVersion,
      evidence: "Static snapshot. No host tests.",
      ...coverage(rows),
    };
    if (flags.classes) {
      const classes = [...new Set(rows.map((r) => r.object))].map((object) => ({
        object, ...counts(rows.filter((r) => r.object === object)),
      }));
      return { ...summary, classes };
    }
    if (q || flags.gaps || kind) return { ...summary, members: rows };
    return { ...summary, patches: patches(data), extraHandlers: data.extraHandlers, usage: this.usage };
  },
};
