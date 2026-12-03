// Shared by the YAML stores (graph/*.yaml, learn/claims.yaml). Two jobs:
//  - never let a truncated/empty file read back as "no rows" and then get overwritten by one row
//  - write via temp file + rename so a crash mid-write cannot leave a half file behind
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

/** Local calendar day, YYYY-MM-DD. toISOString is UTC, which stamps tomorrow after ~8pm Atlantic. */
export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Rows of a store. Missing file = no rows. A file that exists but is empty, unparsable or the wrong
 *  shape THROWS - treating it as [] would let the next save replace the whole history with one row.
 *  key=null means the file is a bare array (claims.yaml). */
export function loadRows<T>(file: string, key: string | null): T[] {
  if (!fs.existsSync(file)) return [];
  const parsed = YAML.parse(fs.readFileSync(file, "utf8"));
  const rows = key === null ? parsed : parsed?.[key];
  if (!Array.isArray(rows))
    throw new Error(`${file} exists but has no "${key ?? "(top-level list)"}" list (empty or damaged?). Refusing to read it as [] and overwrite it - restore it from git first.`);
  return rows as T[];
}

/** Atomic write: temp file in the same directory (same volume, so rename is a replace), then rename. */
export function writeAtomic(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    const fd = fs.openSync(tmp, "w");
    try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw e;
  }
}

export function saveRows(file: string, key: string | null, rows: unknown[]) {
  writeAtomic(file, YAML.stringify(key === null ? rows : { [key]: rows }));
}
