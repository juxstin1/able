# 09 - Real sounds: sourced patch recipes and sound auditions (2026-12-12)

## Ask

Justin, in his own words: "I want some proper sounds, drift, operator, and even Fisher i want sounds
like fisher, chris lake, i want the real deal stuff". He also named Fred again.., Sammy Virji,
Overmono and Burial. There is no Serum any more; the synths are **Drift, Meld, Operator and
Wavetable**. All four are native, so the API can set every knob. That is the big advantage over
Serum, where Live only exposed what Configure picked.

## Why the last round didn't get there

The 2026-12-12 sound-design run produced claims and a few Serum recipes, but nothing landed in
Live as a sound. "Real deal" means a patch on a track, playing over his bed, that he can keep or bin.

## Pipeline

1. **Research** (`learn-fetch.py`, 1080p frames). Firsthand artist breakdowns first, then credible
   recreations. Every setting is read off the screen, not guessed from the words.
2. **Recipe:** one file per patch, `catalog/patches/<id>.yaml`. Every number traces to a claim id
   in `learn/claims.yaml`.
3. **`able patch <id> --track t`:** loads the device if missing, then applies every param through the
   same name validation as `tune`.
4. **`able audition <style> <part> --vary patch --patches a,b,c,d`:**
   - one track per patch;
   - the SAME notes on each;
   - back to back in Arrangement over his bed;
   - clip names `A patch:<id>`.

   Then `able verdict A keep`, which logs `sound:<patch-id>`.

## Recipe format (research agents write it, the builder reads it)

```yaml
id: fisher-rolling-bass-drift          # = file name; lowercase-dashes; <artist-or-style>-<what>-<device>
name: "Rolling tech house bass, FISHER-style"
device: Drift                          # Drift | Meld | Operator | Wavetable (the device's name in Live)
role: bass                             # sub | bass | lead | pad | keys | pluck | stab | chord | fx | texture
artists: [FISHER]                      # whose sound it reaches for; [] for a technique-only patch
genre: [tech-house]
params:                                # Live parameter name -> value, in one of four forms:
  "Osc 1 Shape": "Saw"                 #   a quantized item name, exactly as Live lists it
  "Filter Freq": "320 Hz"              #   a display value as shown on screen ("320 Hz", "12 ms", "-6.0 dB", "35 %")
  "Resonance": "30%"                   #   NN% = NN percent of the param's min..max
  "Glide": 0.12                        #   a raw number in the param's own value units (only when the units are known)
fx:                                    # optional, after the instrument: catalog ids + the same param forms
  - { device: saturator, params: { "Drive": "6.0 dB" } }
play:                                  # how to play it, for the audition's notes
  register: "F1-F2"
  pattern: "rolling 16ths, gate ~50%, accents on the offbeat"
  part: bass                           # which writing-engine part to borrow notes from
sources: [claim-id-1, claim-id-2]      # learn/claims.yaml ids, at least one
confidence: frame-read                 # frame-read | transcript | reconstruction
names_checked: false                   # true once every param name was validated against a live dump
untested: true                         # false once Justin gave a verdict
remarks: "what the source says it does, in their words; known gaps"
```

**Param names.**
- Only Operator's API names are cached offline (`project-files/*/device-parameters*.json`).
- Drift, Meld and Wavetable names are written as Live shows them in the device and automation lanes.
- The first time Live is open, `able patches --check-live` runs:
  1. it loads each device on a lab track and dumps its params to `catalog/params/<device>.json`;
  2. it validates every recipe, suggesting the closest name for each miss;
  3. it sets `names_checked`.
- `able patches --check` does the same offline against whatever `catalog/params/` holds.

**Display values.** A display string resolves at apply time by searching the param's range with
Live's `str_for_value`, when the API offers it. If not, the command fails with a clear message.

## Honesty rules

- A recipe is a sourced starting point, never a claim that it sounds like the artist. Only
  Justin's ears decide.
- No firsthand source means confidence `reconstruction`, and the remarks say so.
- Never invent a number that wasn't on screen or in the source's words. Leave the param out
  instead.
