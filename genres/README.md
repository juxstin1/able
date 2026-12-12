# genres/ - what a genre sounds like, where each sound goes, and the proof

One YAML per genre (`genres/<id>.yaml`). A profile turns "make a UKG track" into concrete picks:
which kits, which drum characters, which bass/keys sounds, which FX chains, at what tempo and swing.
Nothing reads these files yet. `able genre`, `able find --genre` and `able kit-pick` are planned, not built (`docs/specs/07-later.md`); read the yaml directly for now.

Three layers feed it, in order of authority:

1. **Justin's ears** - `graph/verdicts.yaml`, `graph/chains.yaml`, `docs/profile.md`. A keep/bin
   outranks everything below. When a profile disagrees with a verdict, the profile is wrong.
2. **Measured sound** (planned: `scripts/sound-analyze.py` -> `out/sound-features.json`, not built yet): brightness, decay,
   punch, sub weight per sample and per kit pad. Facts about files, not opinions.
3. **The web** - claims in the profile, each with its sources. Opinions about genres, so they are
   gated exactly like `learn/claims.yaml`: atomic, sourced, counted by independent publication.

## The trait words (for the planned sound-analyze.py - use only these)

Per-sample traits are terciles **within the drum role** (a "bright" kick is bright for a kick):

| trait | words | measured from |
|---|---|---|
| `brightness` | `dark` `mid` `bright` | spectral centroid |
| `decay` | `short` `medium` `long` | time to fall 40 dB below peak |
| `punch` | `soft` `medium` `punchy` | attack time + crest factor |
| `sub` | `none` `some` `heavy` | share of energy below 100 Hz |
| `tone` | `noisy` `mixed` `pitched` | spectral flatness / pitch confidence |

Ableton's own tags (from Live's XMP metadata, `out/tags.json`) are quoted verbatim, facet included:
`Character|Punchy`, `Sounds|Bass|Synth Bass`, `Drums|Hihat|Closed Hihat`, `Drums|Drum Kit|Drum Machine Kit`.
The full vocabulary is in `out/tags.json` once `scripts/tags-build.ts` has run; the common ones:
Character: Acoustic Analog Arpeggiated Basic Bright Chopped Chord Cinematic Dark Digital Distorted
Evolving Inharmonic "Lofi & Vinyl" Modulated Percussive Punchy Rhythmic Snappy Soft Spacious Stab Sub
Synthetic Textural.

## Schema

```yaml
id: ukg                       # file name, lowercase
name: UK Garage / 2-step
also: [speed garage]          # aliases
artists: [Sammy Virji, ...]   # reference points; Justin's (docs/profile.md) first
bpm: [130, 136]
swing: { amount: [0.56, 0.62], grid: 16, note: "16ths, MPC-style" }   # amount as in lib/midi.ts swing()
summary: >                    # 2-4 lines, plain words, what makes it this genre
  ...

drums:                        # roles match lib/midi.ts DRUM: kick snare clap chat ohat rim perc tom ride crash
  kick:  { want: { decay: short, punch: punchy, sub: some }, tags: ["Character|Punchy"], pattern: "1 and the and-of-2; skip 3", claims: [ukg-kick-2step] }
  chat:  { want: { decay: short, brightness: bright }, claims: [...] }
  # only the roles the genre has an opinion on; `want` uses the trait words above, any subset
  kits:  { tags: ["Drums|Drum Kit|Drum Machine Kit"], find: ["garage kit", "909"], avoid: ["acoustic"], claims: [...] }

sounds:                       # melodic/bass/vox parts. Keys are free-form part names.
  bass:
    role: "sub + mid split, syncopated with gaps around the kick"
    tags: ["Sounds|Bass|Synth Bass", "Character|Sub"]     # Ableton tags to search by
    find: ["sub bass", "reese"]                            # able find queries
    devices: [operator, wavetable]                         # catalog ids ONLY (catalog/index.yaml)
    key_params: "short glide, sine + light saturation"
    claims: [...]
  keys: { ... }
  vox:  { ... }

fx_chains:                    # same shape as graph/chains.yaml nodes; refs are catalog ids
  - for: bass                 # a drums role or a sounds key
    nodes:
      - { ref: operator,   slot: source }
      - { ref: saturator,  slot: shape,    note: "drive ~20%, soft clip" }
      - { ref: compressor, slot: dynamics, note: "sidechain from kick, fast release" }
    claims: [...]
    # slot order: source > shape > dynamics > space > bus > master, never backwards (graph/README.md)

arrangement: { bars: "16/32-bar sections", notes: "...", claims: [...] }
avoid: ["...", "..."]         # what instantly makes it not this genre

claims:                       # every opinion above points here by id
  - id: ukg-kick-2step        # <genre>-<short-slug>, unique in the file
    text: "The 2-step kick skips beat 3: kick on 1 and the and-of-2."   # ONE checkable statement
    sources:                  # at least one; status depends on how many independent publications
      - { url: "https://...", publication: "Attack Magazine", quote: "short verbatim quote that supports it" }
    status: corroborated      # corroborated = 2+ different publications; single-source otherwise
    verdict_conflict: null    # or the verdicts.yaml subject that disagrees - Justin wins

sources_checked: 2026-12-02   # local date the research was done
```

## Rules

- **Claims, not vibes.** Every `want`, `tags`, `devices`, `fx_chains` entry that comes from research
  points at a claim. One atomic statement per claim.
- **A quote or it didn't happen.** Each source carries a short verbatim quote from the page that
  supports the claim. No quote, no source.
- **Independent means different publications.** Two Attack Magazine articles are one source.
  Forum posts and AI-written listicles don't count toward `corroborated`.
- **Catalog ids only** in `devices` and `fx_chains` refs - check `catalog/index.yaml`. A device the
  machine doesn't have can't be in a chain; mention it in the claim text instead.
- **Justin wins.** If `graph/verdicts.yaml` or `docs/profile.md` contradicts a claim, keep the claim,
  set `verdict_conflict`, and follow Justin in the fields.
