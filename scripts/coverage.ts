// npm run test:coverage. Merge Node's source-mapped line hits across test/helpers/sandbox.ts
// copies. Function and branch offsets differ between builds, so only combine source lines.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { dot, type TestEvent } from "node:test/reporters";

type Hits = { path: string; lines: { line: number; count: number }[] };
const root = path.resolve(import.meta.dirname, "..");
const slash = (p: string) => p.split(path.sep).join("/");

export function combine(sizes: Map<string, number>, files: Hits[]) {
  const hits = new Map([...sizes.keys()].map((name) => [name, new Set<number>()]));
  for (const file of files) {
    let name = slash(path.relative(root, file.path));
    const copy = /^able-test-[^/]+\/(lib\/.+)$/.exec(slash(path.relative(os.tmpdir(), file.path)));
    if (copy) {
      name = copy[1];
      // The sandbox rewrites installation paths and the daemon fixture substitutes connect().
      if (name === "lib/paths.ts" || name === "lib/live.ts") continue;
    }
    const seen = hits.get(name);
    if (!seen) continue;
    for (const { line, count } of file.lines) {
      if (count > 0 && line > 0 && line <= sizes.get(name)!) seen.add(line);
    }
  }
  const rows = [...sizes].map(([file, total]) => {
    const seen = hits.get(file)!;
    const missed = Array.from({ length: total }, (_, i) => i + 1).filter((n) => !seen.has(n));
    return { file, total, covered: seen.size, missed };
  });
  return {
    total: rows.reduce((n, row) => n + row.total, 0),
    covered: rows.reduce((n, row) => n + row.covered, 0),
    files: rows,
  };
}

export default async function* report(source: AsyncIterable<TestEvent>) {
  let files: Hits[] = [];
  let passed = 0;
  async function* collect() {
    for await (const event of source) {
      if (event.type === "test:coverage") files = event.data.summary.files;
      if (event.type === "test:pass" && !event.data.skip && !event.data.todo) passed++;
      yield event;
    }
  }
  yield* dot(collect());
  if (!files.length) throw new Error("No coverage data. Run npm run test:coverage.");
  const sizes = new Map<string, number>();
  for (const file of fs.globSync("lib/**/*.ts", { cwd: root }).map(slash).sort()) {
    if (file === "lib/cli/types.ts") continue; // interfaces only
    const text = fs.readFileSync(path.join(root, file), "utf8");
    sizes.set(file, text.split("\n").length - Number(text.endsWith("\n")));
  }
  const summary = combine(sizes, files);
  const out = path.join(root, "out");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "test-coverage.json"), JSON.stringify(summary, null, 2) + "\n");
  const format = ({ covered, total }: { covered: number; total: number }) =>
    (total ? (100 * covered / total).toFixed(2) : "—").padStart(6) + "%   " + covered + "/" + total;
  yield "\n" + passed + " tests passed. TypeScript line coverage\n";
  for (const row of summary.files) yield row.file.padEnd(28) + format(row) + "\n";
  yield "All lib files".padEnd(28) + format(summary) + "\nMissed lines in out/test-coverage.json\n";
}
