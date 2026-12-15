// Rebuild after changes to the registry, path grammar or API snapshot.
// npm run map:api also refreshes the local bridge and installed client evidence.
import fs from "node:fs";
import path from "node:path";
import { counts, coverage, members, patches, snapshot, type Member } from "../lib/api.js";
import { COMMANDS } from "../lib/cli/index.js";
import { ROOT, OUT } from "../lib/paths.js";

const data = snapshot();
const ref = data.reference;
const lom = members(data, "lom");
const python = members(data, "python");
const commands = Object.entries(COMMANDS).map(([name, { usage, summary }]) => ({ name, usage, summary }));
const info = {
  date: ref.date, version: ref.version, client: data.clientVersion,
  namespaces: Object.keys(data.handlers), patches: patches(data), extraHandlers: data.extraHandlers,
  coverage: { lom: coverage(lom), python: coverage(python) },
  commands, lom, python,
};
fs.mkdirSync(OUT, { recursive: true });
const json = JSON.stringify(info);
fs.writeFileSync(path.join(OUT, "able-api.json"), json + "\n");
const template = fs.readFileSync(path.join(ROOT, "scripts/api-map.html"), "utf8");
fs.writeFileSync(path.join(OUT, "able-api.html"), template.replace("/*DATA*/", () => json.replaceAll("<", "\\u003c")));

const section = (name: string, c: ReturnType<typeof counts>) =>
  `| ${name} | ${c.total} | ${c.matched} | ${c.gaps} | ${c.typed} | ${c.direct} | ${c.candidate} | ${c.bridge} | ${c.unknown} |`;
const heading = [
  "| Reference | Total | Matched | Gaps | Typed | Direct | Candidate | Bridge | Unknown |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
];
const published = info.coverage.lom;
const table = [
  "## Coverage by class",
  "",
  `Reference snapshot from ${ref.date}. The local scan found ableton-js ${data.clientVersion} and ${info.namespaces.length} registered Python namespaces.`,
  "",
  ...heading,
  section(`Live Object Model ${ref.version}`, published),
  section(`Python Live 12 · ${ref.modules.length} modules`, info.coverage.python),
  "",
  `The published model has **${published.matched} of ${published.total} members matched (${(100 * published.matched / published.total).toFixed(1)}%)**. Of those, ${published.inspectionReads} are covered through read-only inspection. Match counts include partial bindings. The Python reference overlaps and is counted separately.`,
  "",
  "| Published member | Matched | Total | Gaps |",
  "| --- | ---: | ---: | ---: |",
  ...published.byKind.map((c) => `| ${c.kind} | ${c.matched} | ${c.total} | ${c.gaps} |`),
  "",
  `Of the typed matches in the published model, ${lom.filter((r) => r.typed.length && r.typed.length < r.access.length).length} lack at least one documented operation. ${lom.filter((r) => r.path).length} members have an example CLI path, including candidates.`,
  "",
  "| Published operation | Typed matches | Documented |",
  "| --- | ---: | ---: |",
  ...["get", "set", "observe", "call"].map((op) =>
    `| ${op} | ${lom.filter((r) => r.typed.includes(op)).length} | ${lom.filter((r) => r.access.includes(op)).length} |`),
  "",
  "### Installed script checks",
  "",
  ...Object.entries(info.patches).map(([k, v]) => `- ${k} handlers ${v ? "present" : "missing or incomplete"}`),
  "",
  "Additional handlers compared with the dependency’s MIDI script",
  "",
  ...Object.entries(info.extraHandlers).map(([ns, ops]) => "- `" + ns + "` — " + ops.map((op) => "`" + op + "`").join(", ")),
  "",
  "### Live Object Model",
  "",
  ...heading,
  ...Object.entries(ref.pages).filter(([c]) => Object.keys(ref.lom[c]).length).map(([c, slug]) =>
    section(`[${c}](${ref.lomUrl}${slug}/)`, counts(lom.filter((r) => r.object === c)))),
  "",
  `### Able commands (${commands.length})`,
  "",
  "The registry includes offline helpers and help itself. The client handles daemon management separately. The browser map includes command usage.",
  "",
  commands.map((c) => "`" + c.name + "`").join(" · "),
  "",
].join("\n");

const doc = path.join(ROOT, "docs/api-map.md");
const marker = "<!-- generated -->";
const [intro, old] = fs.readFileSync(doc, "utf8").split(marker);
if (old === undefined) throw new Error("Missing API map section marker");
fs.writeFileSync(doc, intro + marker + "\n" + table);
console.log("Updated docs/api-map.md, out/able-api.json and out/able-api.html", counts(lom));
