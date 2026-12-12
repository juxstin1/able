# 04 - Audition and verdicts in the CLI

## Problem

The audition bank with one-word verdicts is the workflow Justin loved most: 223 verdicts in one
day, kept as "the bad boy list". Today every audition is a bespoke script:
`pad-audition`, `bass-audition`, `chord-audition`, `lead-audition`, `patch-audition` and
`audition-hardgarage-bass`. Most of them write Session scenes, which he can't use.

Logging a verdict means remembering the subject id and running `tsx scripts/verdict.ts`. No
`able` command can read or write the 247 verdicts, so "a kit I like" can't be answered from the CLI.

## `able audition` (round 2, needs 02 + 03)

```
able audition <style> <part> (--key K [--chords C] | --from-set) [--variants 4] [--seeds 3,8,11,20]
              [--bars 8] [--bar auto|B] [--track "Audition Bass"] [--load <id|root:Seg/Seg>] [--vary seed|ending|kick|mode]
```

- Generates N variants (default 4) of ONE part, varying ONE dimension (claim C07).
  - The default `--vary seed` uses N seeds.
  - `ending`, `kick` and `mode` hold the seed and change only that setting.
- Writes the variants back to back in Arrangement on ONE track, so only the pattern changes and the
  sound stays the same.
  - Clips are named `A s3 end:anticipate`, `B s8 ...`.
  - One empty bar separates variants.
  - `--bar auto` behaves as in spec 01.
- **The track:** `--track` reuses or creates the named track (default `Audition <Part>`).
  - `--load` loads an instrument only when the track is new.
  - Without `--load`, a new track gets the style's instrument for that part, and the bass preset is
    applied after `loadAndConfirm`.
- **Receipt:** writes `out/auditions/<yyyy-mm-dd>-<style>-<part>-<n>.json` with the key, chords,
  each variant's letter, seed, plan, check report and bar range. Updates `out/auditions/latest.json`
  to point at it. A keep can then be rebuilt exactly.
- **Never fires, plays or solos.** Justin plays it. The output is three lines' worth of JSON:
  `{track, bars: "33-68", variants: ["A s3 (bars 33-40)", ...], receipt}`.
- `--scene N` writes the variants into Session scenes N.. instead, for whoever wants that.

## `able verdict` and `able liked` (round 1, needs only lib/taste.ts)

```
able verdict <subject|A|B|C|D> <keep|bin|meh> ["his words"] [--context s] [--tag t]
able liked [kind] [--limit 20] [--bins]
```

- A bare letter resolves through `out/auditions/latest.json` to
  `part:<style>-<part>-<date>/<letter>-s<seed>`. If there is no latest audition, it errors and asks
  for the full subject.
- Any other subject is used as given (`sound:operator-pulse`, `loop:ukg-7`).
- Writes through `lib/taste.ts` `logVerdict`. The verdict file is append-only; the CLI never rewrites
  history.
- `liked` lists keeps by the recency-decayed `score()`, newest-strongest first. A `kind` (`sound`,
  `loop`, `part`, `chain`) filters by subject prefix. `--bins` lists bins instead, so the next pass
  avoids them.
- Output rows: `{subject, verdict, note, date, score}`.

## Tests

- **Audition (round 2):** 4 variants make 4 clips on one track with gaps and distinct notes. The
  receipt round-trips, and `verdict B keep` resolves through it. Audition never calls play/fire.
- **Verdict (round 1):** a verdict lands in a sandboxed verdicts file. `liked sound` filters by
  prefix. A bad verdict word exits 1. A letter with no latest audition exits 1 with a clear message.
