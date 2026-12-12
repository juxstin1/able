// Resolving "which track / device / param did you mean" the same way everywhere.
// Rule: exact name wins; otherwise a plain integer is a 0-based index. Never fuzzy.
// Names compare with surrounding whitespace AND the ownership mark stripped on both sides: every clip
// the tools make ends in OWN_MARK (a zero-width space, lib/midi.ts), which .trim() does not remove, so
// without this `arr[ukg-7 drums]` could never address the clip it names.
import type { Ableton } from "ableton-js";
import type { Track } from "ableton-js/ns/track";
import type { Device } from "ableton-js/ns/device";
import { OWN_MARK } from "../midi.js";

/** A name as the user sees it: no ownership mark, no surrounding whitespace. */
export const visible = (s: string | undefined) => (s ?? "").split(OWN_MARK).join("").trim();

/** Pick one item by name or index. `indexOnly` skips the name step (clip slots have no names). */
export function pick<T>(items: T[], ref: string, nameOf: (x: T) => string | undefined, what: string, indexOnly = false): { item: T; index: number } {
  const want = visible(ref);
  if (!indexOnly) {
    const hits = items.map((x, i) => ({ x, i })).filter(({ x }) => nameOf(x) !== undefined && visible(nameOf(x)) === want);
    if (hits.length === 1) return { item: hits[0].x, index: hits[0].i };
    if (hits.length > 1) throw new Error(`${what} "${want}" is ambiguous (indexes ${hits.map((h) => h.i).join(", ")}); use an index`);
  }
  if (/^\d+$/.test(want)) {
    const i = Number(want);
    if (i < items.length) return { item: items[i], index: i };
    throw new Error(`no ${what} ${i} (there are ${items.length}, indexes 0-${items.length - 1})`);
  }
  const names = indexOnly ? "" : ` Have: ${items.map((x) => visible(nameOf(x))).filter(Boolean).slice(0, 40).join(" | ")}`;
  throw new Error(`no ${what} "${want}".${names}`);
}

/** Edit distance, case-insensitive. For "did you mean" lists only - resolution itself is never fuzzy. */
function distance(a: string, b: string): number {
  a = a.toLowerCase();
  b = b.toLowerCase();
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** The `n` names closest to `want`, nearest first (ties keep the list's order). */
export function closest(want: string, names: string[], n = 3): string[] {
  return [...new Set(names)]
    .map((name, i) => ({ name, i, d: distance(want.trim(), name) }))
    .sort((x, y) => x.d - y.d || x.i - y.i)
    .slice(0, n)
    .map((x) => x.name);
}

/** Track by name, index, or "master". Names come free with the list (.raw), so this is one round trip. */
export async function resolveTrack(live: Ableton, ref: string): Promise<{ track: Track; index: number; name: string }> {
  if (ref.trim() === "master") {
    const track = await live.song.get("master_track");
    return { track, index: -1, name: "Master" };
  }
  const tracks = await live.song.get("tracks");
  const { item, index } = pick(tracks, ref, (t) => t.raw.name, "track");
  return { track: item, index, name: item.raw.name };
}

export async function resolveDevice(track: Track, ref: string): Promise<{ device: Device; index: number; name: string }> {
  const devices = await track.get("devices");
  const { item, index } = pick(devices, ref, (d) => d.raw.name, `device on "${track.raw.name}"`);
  return { device: item, index, name: item.raw.name };
}

/** "40%" -> 40% of min..max; anything else is the raw value. */
export function parseNumeric(s: string, min: number, max: number): number {
  const m = /^(-?\d+(?:\.\d+)?)%$/.exec(s.trim());
  if (m) return min + ((max - min) * Number(m[1])) / 100;
  // Number("") and Number(" ") are 0: a blank value (`tune Bass Operator "Filter Freq="`) must not zero the knob.
  const x = s.trim() ? Number(s) : NaN;
  if (!Number.isFinite(x)) throw new Error(`"${s}" is not a number or a percentage`);
  return x;
}
