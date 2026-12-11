// A throwaway copy of lib/ (and bin/) for tests that touch disk. Several lib modules write to fixed
// places under the repo root (out/, graph/, catalog/) and read Ableton's install folders, so testing
// them against the real repo would read or overwrite Justin's caches and taste data. A sandbox is a
// fresh directory with its own copy of lib/, where:
//   - ROOT (lib/paths.ts: import.meta.dirname/..) is the sandbox, so out/ graph/ catalog/ are its own
//   - LIVE_CORE, USER_LIBRARY and FACTORY_PACKS are rewritten to empty folders inside it, so nothing
//     reads the real Ableton install (on Windows those paths exist)
//   - node_modules is a link back to the repo's, so ableton-js / yaml / tsx resolve as usual
// Product code is untouched; only the copy's paths.ts constants are rewritten.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const REPO = path.resolve(import.meta.dirname, "..", "..");
const MARK = "able-test-";

export interface Sandbox {
  dir: string;
  /** Absolute path inside the sandbox. */
  p(...rel: string[]): string;
  /** Write a file inside the sandbox (dirs created). Objects are written as JSON. */
  write(rel: string, data: string | Buffer | object): string;
  /** Import a module from the sandbox copy, e.g. sb.import("lib/graph.ts"). */
  import<T = any>(rel: string): Promise<T>;
  cleanup(): void;
}

export function makeSandbox(opts: { bin?: boolean; replace?: Record<string, string> } = {}): Sandbox {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), MARK));
  fs.cpSync(path.join(REPO, "lib"), path.join(dir, "lib"), { recursive: true });
  if (opts.bin) fs.cpSync(path.join(REPO, "bin"), path.join(dir, "bin"), { recursive: true });
  // "junction" makes this work on Windows without admin rights; ignored elsewhere.
  fs.symlinkSync(path.join(REPO, "node_modules"), path.join(dir, "node_modules"), "junction");

  const pathsFile = path.join(dir, "lib", "paths.ts");
  let src = fs.readFileSync(pathsFile, "utf8");
  const swap = (name: string, to: string) => {
    const re = new RegExp(`^export const ${name} = .*$`, "m");
    if (!re.test(src)) throw new Error(`sandbox: lib/paths.ts no longer has "export const ${name} = ..."; update test/helpers/sandbox.ts`);
    src = src.replace(re, `export const ${name} = ${to};`);
  };
  swap("LIVE_CORE", `path.join(ROOT, "_live", "core")`);
  swap("USER_LIBRARY", `path.join(ROOT, "_live", "user")`);
  swap("FACTORY_PACKS", `path.join(ROOT, "_live", "packs")`);
  fs.writeFileSync(pathsFile, src);
  for (const [rel, text] of Object.entries(opts.replace ?? {})) fs.writeFileSync(path.join(dir, rel), text);

  const p = (...rel: string[]) => path.join(dir, ...rel);
  return {
    dir,
    p,
    write(rel, data) {
      const f = p(rel);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data));
      return f;
    },
    import: (rel) => import(pathToFileURL(p(rel)).href),
    cleanup() {
      // Only ever remove a directory this helper made.
      if (!path.basename(dir).startsWith(MARK) || path.dirname(dir) !== path.resolve(os.tmpdir())) throw new Error(`sandbox: refusing to remove ${dir}`);
      fs.rmSync(path.join(dir, "node_modules"), { force: true }); // the link itself, never what it points at
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
