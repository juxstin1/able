# Overmono and Burial sounds, 2026-12-12

This is a research run for spec 09. Claims are found with `learn.ts search overmono` or `learn.ts search burial`. Nothing here has been heard.

## Sources

| Class | Source |
|---|---|
| Firsthand, Overmono | Tape Notes Podcast: vocal chain `A-_N2PcZAtQ`, drums `Zbw2DD2gvHI`, mix bus `sJTA9kFsqj0`, Pure Devotion `cYlXNkNJGv8`. Mixmag 2019, Loud And Quiet 2023, The FADER 2023. |
| Firsthand, Burial | The Wire's unedited 2007 transcript. Dan Hancox's 2007 interview. MusicRadar 2024, quoting Blackdown. |
| Reputable | Attack Magazine |
| Generic | Hollow Ground Productions (one video per artist), Locky Park, Minosaur, Antidote Audio, Will Hatton |

## Recipes (`catalog/patches/`)

All six are `reconstruction`: neither artist describes a synth patch anywhere I found. The full wording and the hand steps are in each recipe's `remarks`.

| Recipe | What the source says | Single-source parts |
|---|---|---|
| `overmono-modulating-bass-drift` | Attack: "sustained single note bass lines because we want the interest to come from sound design and modulation" | All of it. Values read off frames. |
| `overmono-gliding-sub-operator` | Hollow Ground: "Operator sine wave voice one glide on 85 milliseconds... all sine waves in FM... very distinctive for Overmono" | All of it (generic). |
| `overmono-fm-sub-wavetable` | Hollow Ground: "turn the FM up to 11%... so the sound will come through on shitty speakers" | All of it (generic). |
| `overmono-saw-pluck-wavetable` | Hollow Ground: "play them out on a keyboard because they sound very loose" | All of it (generic). The cutoff routing was off screen. |
| `overmono-offbeat-saw-drift` | Hollow Ground: "one oscillator, saw, notes are on the offbeat. Turn the filter down, turn the envelope up" | Locky Park shares the idea. The numbers have one source, and they were moved from Analog to Drift. |
| `burial-unison-harmonics-wavetable` | Hollow Ground: "if you add unison to the sub it will make the sub unstable" | All of it (generic). Screen and narration disagree on the unison amount (99% on screen, "ninety" spoken) and on the wave. |

## Parked in `simpler/`

`lib/patches.ts` accepts only the four synths, so these three fx chains wait here in recipe format. In `catalog/patches/` they would fail `able patches --check`.

**`overmono-sampled-vocal-simpler`**
- This is the only chain with firsthand settings. Overmono's own words:
  - "about 20 dBs of compression if you add them all up", because it "can really pull up all of the extra noise";
  - "like 1 dB boost at 2.5";
  - "took out loads of the bottom end... a slight sort of like phone quality";
  - "the TAL chorus which we rinse on basically everything".
- The chorus, reverb and sidechain numbers are Hollow Ground's only.

**`burial-ghost-vocal-simpler`**
- Burial: "I like pitching down female vocals so they sound male, and pitching up male vocals so they sound like a girl singing."
- The chain numbers are Minosaur's only.

**`burial-foley-bed-simpler`**
- Burial: "I partly use the rain to cover up the lameness of my tunes" and "I love tape crackle".
- The chain numbers are Hollow Ground's only.

## Firsthand technique with no settings

These are stored as claims only.
- **Overmono.** They multi-sample synths into a Drum Rack. Their clap has three layers. They re-amp drums and print them through a Space Echo. Ed "mangle[s] a lot of the vocals".
- **Burial.** He placed drums by eye in Sound Forge. His drum sounds come from a lighter and from game ammo pickups.

## Cautions

- **Reverb defaults.** Live's Reverb defaults sit unchanged in several frames, so only Decay and Dry/Wet were carried over.
- **Devices not allowed.** Drum Buss, Auto Shift, Erosion and Grain Delay were left out.
- **Drift names are unchecked.** The other names pass the offline check.
- **RA video unread.** Resident Advisor's "Overmono break down their production tricks" (`tJU78lBjfwE`) has no captions. Its whisper transcript was not finished when this was written.

## No firsthand source

- Every synth patch for both artists.
- Burial's chain settings and his bass.
- Overmono's breakbeat processing values.
