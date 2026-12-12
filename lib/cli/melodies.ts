// `able melodies` (docs/specs/08): list the melody bank, learn/melodies/<id>.yaml. Offline and read-only.
// The bank is validated as a whole on every read (lib/melodies.ts loadMelodies): one bad file is an
// error naming the file and the field, never a silently shorter list.
import path from "node:path";
import { MELODIES_DIR, MELODY_ROLES, aggregate, filterMelodies, loadMelodies, melodyStats } from "../melodies.js";
import { ROOT } from "../paths.js";
import { parseArgs, oneOf, str } from "./args.js";
import type { Command } from "./types.js";

export const melodies: Command = {
  summary: "the melody bank (learn/melodies): reference hooks, basslines, chords by role/artist/genre; --stats adds the numbers",
  usage: `able melodies [--role ${MELODY_ROLES.join("|")}] [--artist a] [--genre g] [--stats]`,
  help: [
    "  --artist / --genre match case- and punctuation-blind substrings (\"fred\" finds \"Fred again..\"); --role is exact.",
    "  Rows: {id, artist, title, section, role, genre, key, bpm, bars, notes, chords, source, confidence}.",
    "  --stats adds each row's numbers and an aggregate (median, q1, q3, iqr per stat) over the rows listed:",
    "    pitchClasses, repeatRatio (consecutive repeats), span (semitones), on8 (onsets on 8ths), entry (beat in",
    "    bar), contour (= repeat, u/d step, U/D leap), cellBars (shortest repeating onset pattern),",
    "    chordToneRatio (long notes on chord tones; null without chords), onsetsPerBar.",
    "  Use a row's id with: able gen <style> hook --like <id> ... / able audition <style> hook --vary like --like a,b",
    "  Format of a file: docs/specs/08-melody-bank.md. Offline, never touches Live.",
  ].join("\n"),
  async run(args) {
    const p = parseArgs(args, ["stats"]);
    if (p.pos.length) throw new Error(this.usage);
    const f = { role: oneOf(p, "role", MELODY_ROLES), artist: str(p, "artist"), genre: str(p, "genre") };
    const stats = !!p.flags.stats;
    const all = loadMelodies();
    const rows = filterMelodies(all, f).map((m) => ({
      id: m.id, artist: m.artist, title: m.title, section: m.section, role: m.role, genre: m.genre, key: m.key, bpm: m.bpm, bars: m.bars,
      notes: m.notes.length, chords: !!m.chords?.length, source: m.source.kind, confidence: m.confidence,
      ...(stats ? { stats: melodyStats(m) } : {}),
    }));
    return {
      dir: path.relative(ROOT, MELODIES_DIR).split(path.sep).join("/"),
      count: rows.length,
      ...(rows.length !== all.length ? { of: all.length } : {}),
      melodies: rows,
      ...(stats ? { aggregate: aggregate(all, f) } : {}),
      ...(!all.length ? { note: "the bank is empty - files go in learn/melodies/<id>.yaml (docs/specs/08-melody-bank.md)" } : {}),
    };
  },
};
