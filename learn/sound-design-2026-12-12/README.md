# Sound-design run, 2026-12-12

Aimed at "the same garbage martin garrix style" Serum sound and "its hard to find stuff that fits
in a song together". Thirteen videos, thirteen channels, settings read off 1080p frames
(`out/learn/<id>/frames/`). Ids are rows in `../claims.yaml`. Nothing here is tried yet. The one
firsthand Virji session (Chris Lake, `1crxfZ4__dU`, whisper) had no sound design in it.

## (a) UKG bass

- `a-second-oscillator-a-fifth-above-the`: root plus SEM +7 is the stock UKG bass stack
  (The Producer School 02:25, Sam Smyers 13:10). **Corroborated.**
- `for-a-ukg-saw-reese-use-few`: 3-4 unison voices at Width 0 (Sam 09:50). The Producer School
  sets width 63 for "a bit more of that analog touch" (06:58). **Corroborated.**
- `a-ukg-sine-reese-is-two-sine`: sines at OCT -1 detuned -25/+25 cents over an OCT -2 sub, mono.
  The detune sets the wobble rate (Sam 02:55).
- `sammy-virji-s-same-day-cleaning-bass`: a clean 808 sine with a little PD (phase distortion) FM
  (Sam 18:55). Its knock, Env 2 to Main Tuning over 35 ms, corroborates
  `spike-a-short-envelope-into-pitch-at`, `get-the-high-harmonics-in-a-ukg` and
  `use-a-second-oscillator-as-the-distortion`.
- `the-m1-organ-bass-sounds-a-fifth`: the line you hum is the fifth, not the root. Scale degree 2
  in minor or 7 in major leaves the scale (Bthelick 02:08, 05:27).
- Native: `operator-ukg-warper-bass-voices-1-osc`, `fm-in-operator-thins-the-sub-so`
  (UK Bass Tutorials 02:05-03:10).

## (b) Out of the big-room Serum sound

- `the-martin-garrix-high-on-life-chord`: Alex Rome builds that sound as one saw into a lowpass
  with unison swept up (13 voices, 05:05). The UKG patches above invert that: few voices, width
  near 0, mono, a fifth instead of a wide chord.
- `set-serum-s-oscillator-random-phase-rand`: RAND 0 on sine and triangle bass "for a bit more
  stability" (The Producer School 06:58). Sam's frames show RAND 0 too. **Corroborated.**
- Guy Lawrence (Disclosure, firsthand, Sol State upload) gets analog from movement, not from which
  synth. `guy-lawrence-disclosure-fakes-an-analog-studio`: many automation lanes, "each time is
  different" (04:54). `guy-lawrence-disclosure-runs-a-soft-synth`: Decapitator on Punish plus a
  bitcrusher (05:50). `rc-20-s-flux-on-the-bitcrusher` changes the crush on every note (08:29).
- `serum-2-ignores-midi-velocity-until-you`: a Matrix row from Velo to Amp (SynthHacker 00:47).

## (c) Space Laces

No firsthand breakdown turned up on YouTube or the web. Everything below is a reconstruction.

- `space-laces-bounces-sounds-to-audio-and`: record the source while switching filter type, pitch
  and LFO speed by hand, then sequence the keepers (Letsynthesize 00:40, 03:41).
- `a-noise-and-sub-bass-needs-a`: crackle and sub run Direct, and a PD(self) sine carries the mids,
  because "you don't want to just have noise with sub".
- `ableton-native-crunch-wavetable-on-the-noise`: Wavetable "Broken Filter" noise, LFO at 40% on
  position, Redux, then two OTTs (DECIEVENCE 02:05-04:10).
- Caution: the "425 Hz Q 1.9" in `read-off-the-crunch-rack-a-very` also appears, filter OFF, on two
  other channels' Serum 2 Distortion modules. It is probably the module default.

## (d) Making sounds fit

- `keep-the-kick-short-so-it-leaves`: Guy Lawrence's kick body is about 40 ms "because it leaves
  room for loads of sub" (02:46). Ash 01:16 and Minosaur 04:30 agree. **Corroborated, 3 channels.**
- `audition-new-sounds-in-place-while-the`: hot-swap while the core sounds play
  (EDM Tips 06:58, Minosaur 06:21). **Corroborated.**
- `pick-the-core-three-or-four-sounds`: choose kick, bass, clap and lead first, then judge every
  other sound against them (EDM Tips 06:12, Minosaur 05:47). **Corroborated.** This also
  corroborates Zed Bias's `build-everything-around-the-bassline-do-not`.
- `decide-the-track-s-sonic-world-early`: no "fizzy digital FM synths" in an analog garage world
  (Minosaur 07:53).
- `in-heavy-bass-drops-keep-only-two`: two low layers; stack only in low-cut mids and highs (Ash 08:18).

## Status

13 claims reached corroborated: 6 new and 7 existing (`spike-a-short-envelope-into-pitch-at`, `get-the-high-harmonics-in-a-ukg`,
`use-a-second-oscillator-as-the-distortion`, `a-reese-bass-is-two-detuned-saws`, `drive-different-frequency-bands-with-different-saturation`,
`what-glues-a-stacked-bass-is-that`, `build-everything-around-the-bassline-do-not`). The M1 organ claim gained a third
channel. `mid-side-eq-cutting-the-low-end` has two generic sources, so it stays unverified (rule 3b).
The Disclosure, Space Laces, Operator and velocity claims are single-source, as is
`glue-several-bass-layers-on-one-bus`.

## Recipes for `able tune --preset`

| preset | device | starting point |
|---|---|---|
| `serum-sine-reese` | Serum 2 | Sub sine OCT -2; A, B sine OCT -1, FIN -25/+25; RAND 0; mono. Pluck: MG Low 12 at 25 Hz, Env 2 88/761 ms, no sustain |
| `serum-ukg-reese` | Serum 2 | A saw OCT -2, unison 3-4, Uni Width 0, mono, MG Low 24 |
| `serum-fifth` | Serum 2 | A, B saw OCT -1, B SEM +7 (Days variant: B FIN +24), mono, Env 2 pluck on MG Low 24 |
| `serum-virji-808` | Serum 2 | A sine OCT -2, Warp PD(B) 30%; B sine OCT -1; amp 1/518 ms, -7.6 dB, 234 ms; Env 2 to Main Tuning 0.5/35/12 ms |
| `op-ukg-warper` | Operator | Voices 1; A coarse 0.5, 105 ms/1.00 s; B coarse 1, -19 dB, 301/579 ms; EQ Three low +6 dB |
| `op-deep-ukg` | Operator | A 0.5; B 1 fine 5 -22 dB; C 1 fine 10 -23 dB; PRD 24 LP 1.6 kHz, res 30%, filter env 600 ms |
| `wt-crunch` | Wavetable | Noise "Broken Filter", LFO 40% on position; Redux 6 bits, 68% wet; OTT x2 |

**Serum Configure.** The repo's receipts show Serum 2 exposing only `Device On` and `Arp Enable`
until Configure (`project-files/Float - Serum Bass 2026-09-11/before.json`). Every number above
therefore needs Configure first. The frame tooltips give the likely names: `A Octave`, `B Fine`,
`B Uni Detune`, `B Uni Width`, `A Warp`, `Filter 1 Freq`, `FX 1: Dist Drive`. Wavetable, warp
mode, filter type, Matrix routes, Direct routing and mono are not knobs. Save them once as a
`.SerumPreset` per recipe, and let `able tune` move only the numbers. Operator names beyond
`lib/styles.ts` are unconfirmed; check them with `able params`.
