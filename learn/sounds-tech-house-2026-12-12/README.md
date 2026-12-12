# FISHER / Chris Lake sounds, 2026-12-12

Eight recipes in `catalog/patches/`, all untested with names unchecked. They pass `checkRecipe`
offline where a params file exists; the other fx use on-screen labels until `able patches
--check-live`. A knob with no visible number is left out and becomes a hand step in `remarks`.

| id | source | confidence |
|---|---|---|
| `tech-house-rolling-saw-bass-operator` | John Summit | frame-read |
| `chris-lake-noise-808-operator` | Chris Lake (DJ Mag) | reconstruction: Roar frame-read, 808 a stand-in |
| `chris-lake-cl522-bass-wavetable` | Sam Smyers preset Chris Lake played | frame-read, Serum to Wavetable |
| `chris-lake-totl-bass-operator` | Big Z remake | reconstruction |
| `fisher-atmosphere-fm-bass-operator` | Sam Smyers recreation | reconstruction |
| `fisher-atmosphere-lead-wavetable` | Sam Smyers recreation | reconstruction |
| `fisher-losing-it-horn-wavetable` | Sam Smyers recreation | reconstruction |
| `fisher-fm-house-bass-operator` | Olean's House | reconstruction |

## What the sources say

**John Summit (6eCK7wwSGxY).** "I raised the envelope to 50% so we could hear each note hit, but I
lowered the frequency on the filter to 100 hertz." The chain after it is Drum Buss, a kick-keyed
Compressor, EQ Eight and Auto Filter. Single source.

**Chris Lake, Roar (BLvk4yIbxCw).** "There's like a noise injector... that's the 808 without the
noise injection... then you put the noise injection on." Roar runs Multi Band, with the mid stage
on Noise and the "Shaper 2 Amt" lane ramping up over 8 bars. His 808 is Omnisphere "Warfare".

**Chris Lake, CL 522 (r72Qv0PH5kI, xhsrozgoO2A, PDNP225CbTo).** "I asked Sam and he's delivered."
Sam on Chris Lake's EQ: "a boost around 250, like seven or 8 dB, and then he cut around 90 hertz".
Three claims are **corroborated** by Chris Lake plus Sam:
- the preset was played on stream;
- the EQ moves;
- Kickstart 2 was on all basses.

The synth values come from Sam alone.

**Turn Off The Lights (8rbtLSh8MMY).** "Just a saw wave right in the middle of the mix... first I'm
compressing it then I'm adding a lot of tube." Single source, and not by Chris Lake.

**FISHER Atmosphere (hlP2p3g32bw).**
- Bass: a sine at OCT -2, FM'd by a sine an octave up, with a 457 ms decay and an MG Low 24 at
  388 Hz.
- Lead: a square plus a 7-voice saw with a 99 ms decay, into Overdrive, Erosion and a short reverb.

Single source.

**FISHER Losing It horn (QMoQo-Irulw).** "Get that attack to make it a bit like a horn"; Pedal on
overdrive "because the sound in the original is very distorted". Single source. Zen World's Sylenth
bass (5hV3UkgfmHw) is a claim only, and he says it is "not identical".

**FISHER FM house bass (f2PZlHN1Hu0).** C modulates B, which modulates A. The envelopes "sustain a
certain level", and C is "a little plop". Single source. Which envelope belongs to A and which to B
was read from the row highlight, so that pairing is likely, not certain.

## Drums and mix (claims only)

- Chris Lake low-cuts percussion at 101.78 Hz, because the bass's "main frequency here is 50
  hertz", then runs Gold Clip.
- Clipping, "a lot like the bass producers", is now **corroborated** by Zen World's kick video,
  which hard-clips about 4 dB.
- KClip 3 in four-band mode on a kick+bass group: "it sounds cracked... use with caution" (stream;
  the speaker is Chris Lake or Odd Mob). Single source.
- Logic 16 Swing grooves appear in both Chris Lake sessions. That is one channel, so not
  corroborated.
- John Summit wants "a fat 909 with a short tail that leaves space for the bass". It was added to
  `keep-the-kick-short-so-it-leaves`.

## No firsthand source

- **FISHER: nothing firsthand.** Every FISHER recipe is a third-party recreation.
- **Turn Off The Lights and "Operator (Ring Ring)".** No firsthand source for either.
- **Talking bass.** Only Ned Rush (Paovpu-HSWQ): an Operator square into Auto Filter plus Redux,
  with macros at 200 Hz-2 kHz, 0-75 % resonance and 2-4 kHz sample rate. It is a claim, not a
  recipe: the sound is in the modulation.
- **Sam's "Can't Decide Sub"**, the main stream bass, is a claim only. Its three oscillators do not
  fit Wavetable's two.
