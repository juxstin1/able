# learn/melodies - the melody bank (spec 08)

50 short excerpts (1-8 bars) of real note data from Justin's reference artists and UKG/house/EDM
classics, kept per role so the writing engine can study their shapes. The file format is pinned
in [docs/specs/08-melody-bank.md](../../docs/specs/08-melody-bank.md). Notes are key-independent:
`st` = semitones above the key's tonic, and `start`/`len` are beats from the excerpt start.

**Study the shapes, never paste the melodies.** These are other people's hooks. Spec 08's
`--like` must change at least 40% of the interval steps; nothing here goes into a track as-is.

## Count

- **By role:** hook 28, vocal 9, chords 6, lead 4, bass 3.
- **By source:** Hooktheory 47 (`community-transcription`), piano roll 3 (`visual-estimate`).
- **Reference artists (13):**
  - Fred again.. 9 (5 solo, plus 4 from *Winny* with Sammy Virji and Winny);
  - Sammy Virji 1 solo (plus the 4 *Winny*);
  - FISHER 2;
  - John Summit 1 (with Sub Focus);
  - Bicep 0.
- **Classics (37):**
  - Daft Punk 4, PinkPantheress 4;
  - Basement Jaxx 3, Disclosure 3, Eric Prydz 3, Peggy Gou 3, Swedish House Mafia 3;
  - Calvin Harris 2, Craig David 2, Crystal Waters 2, Duke Dumont 2, Modjo 2, Stardust 2;
  - Avicii 1, MK 1.

The 12-02 study's six songs are all here: Delilah (hook and chords), Kammy, ten, Winny,
leavemealone and FISHER's Losing It. Losing It now covers the remake's whole 4-bar loop for bass
and lead, not just the first two beats.

## Roles: the rule used

The tabs do not label parts (every Hooktheory `lyrics` field was empty), so roles come from where
the line sits and what the track is.

| role | what it means here |
|---|---|
| hook | The main repeated line of a chorus, drop or instrumental section, whether sung, chopped or played. |
| vocal | A sung line from a verse, pre-chorus or outro. |
| lead | An instrumental line that is not the track's main hook: an intro riff, an arp, a secondary synth line. |
| chords | The tab's chord symbols. `notes` spell each chord in close position from its entered bass note, so the voicing is not a transcription. |
| bass | An actual bass part. Hooktheory never supplies one, because its bass lane is an accompaniment preset generated from the chords. |

Two calls are flagged in the files:
- `daft-punk-around-the-world-verse-hook` could be either the bass riff or the low vocoder vocal.
- `modjo-lady-chorus-bass` is inferred from its register and root-on-the-one shape.

## Index

Format: id, artist, *title*, section, **role**, key, bpm, bars, source kind.

### Reference artists

- `fisher-losing-it-loop-hook`: FISHER, *Losing It*, loop, **hook**, G phrygian, 125 bpm, 4 bars, piano-roll
- `fisher-losing-it-loop-bass`: FISHER, *Losing It*, loop, **bass**, G phrygian, 125 bpm, 4 bars, piano-roll
- `fred-again-delilah-drop-hook`: Fred again.., *Delilah (pull me out of this)*, drop, **hook**, Bb major, 134 bpm, 4 bars, hooktheory
- `fred-again-delilah-drop-chords`: Fred again.., *Delilah (pull me out of this)*, drop, **chords**, Bb major, 134 bpm, 4 bars, hooktheory
- `fred-again-kammy-chorus-hook`: Fred again.., *Kammy (like i do)*, chorus, **hook**, G minor, 132 bpm, 4 bars, hooktheory
- `fred-again-leavemealone-chorus-hook`: Fred again.., *leavemealone (feat. Baby Keem)*, chorus, **hook**, A minor, 174 bpm, 8 bars, hooktheory
- `fred-again-ten-drop-hook`: Fred again.., *ten*, drop, **hook**, B minor, 128 bpm, 4 bars, hooktheory
- `fred-again-winny-chorus-hook`: Fred again.., Sammy Virji & Winny, *Winny*, chorus, **hook**, C# minor, 140 bpm, 4 bars, hooktheory
- `fred-again-winny-outro-vocal`: Fred again.., Sammy Virji & Winny, *Winny*, outro, **vocal**, C# minor, 93 bpm, 4 bars, hooktheory
- `fred-again-winny-verse-vocal`: Fred again.., Sammy Virji & Winny, *Winny*, verse, **vocal**, C# minor, 140 bpm, 8 bars, hooktheory
- `fred-again-winny-drop-bass`: Fred again.., Sammy Virji & Winny, *Winny*, drop, **bass**, C# phrygian, 140 bpm, 4 bars, piano-roll
- `john-summit-go-back-chorus-hook`: John Summit & Sub Focus (feat. Julia Church), *Go Back*, chorus, **hook**, G minor, 136 bpm, 5 bars, hooktheory
- `sammy-virji-if-u-need-it-chorus-hook`: Sammy Virji, *If U Need It*, chorus, **hook**, Bb minor, 130 bpm, 8 bars, hooktheory

### Classics

- `avicii-levels-drop-hook`: Avicii, *Levels*, drop, **hook**, C# minor, 127 bpm, 4 bars, hooktheory
- `basement-jaxx-wheres-your-head-at-chorus-hook`: Basement Jaxx, *Where's Your Head At*, chorus, **hook**, C major, 130 bpm, 4 bars, hooktheory
- `basement-jaxx-romeo-chorus-hook`: Basement Jaxx (feat. Kele Le Roc), *Romeo*, chorus, **hook**, D major, 128 bpm, 4 bars, hooktheory
- `basement-jaxx-romeo-verse-vocal`: Basement Jaxx (feat. Kele Le Roc), *Romeo*, verse, **vocal**, D major, 128 bpm, 4 bars, hooktheory
- `calvin-harris-one-kiss-chorus-hook`: Calvin Harris & Dua Lipa, *One Kiss*, chorus, **hook**, A phrygian, 124 bpm, 4 bars, hooktheory
- `calvin-harris-one-kiss-verse-vocal`: Calvin Harris & Dua Lipa, *One Kiss*, verse, **vocal**, A phrygian, 124 bpm, 4 bars, hooktheory
- `craig-david-7-days-chorus-hook`: Craig David, *7 Days*, chorus, **hook**, E minor, 83 bpm, 4 bars, hooktheory
- `craig-david-fill-me-in-chorus-hook`: Craig David, *Fill Me In*, chorus, **hook**, C minor, 132 bpm, 4 bars, hooktheory
- `crystal-waters-gypsy-woman-chorus-hook`: Crystal Waters, *Gypsy Woman (She's Homeless)*, chorus, **hook**, D minor, 120 bpm, 4 bars, hooktheory
- `crystal-waters-gypsy-woman-chorus-chords`: Crystal Waters, *Gypsy Woman (She's Homeless)*, chorus, **chords**, D minor, 120 bpm, 4 bars, hooktheory
- `daft-punk-around-the-world-verse-hook`: Daft Punk, *Around the World*, verse, **hook**, G major, 121 bpm, 4 bars, hooktheory
- `daft-punk-da-funk-drop-hook`: Daft Punk, *Da Funk*, drop, **hook**, G minor, 111 bpm, 4 bars, hooktheory
- `daft-punk-one-more-time-chorus-hook`: Daft Punk, *One More Time*, chorus, **hook**, B minor, 123 bpm, 4 bars, hooktheory
- `daft-punk-one-more-time-chorus-chords`: Daft Punk, *One More Time*, chorus, **chords**, B minor, 123 bpm, 4 bars, hooktheory
- `disclosure-white-noise-intro-lead`: Disclosure (feat. AlunaGeorge), *White Noise*, intro, **lead**, F minor, 120 bpm, 4 bars, hooktheory
- `disclosure-latch-chorus-hook`: Disclosure (feat. Sam Smith), *Latch*, chorus, **hook**, Ab major, 122 bpm, 4 bars, hooktheory
- `disclosure-latch-verse-vocal`: Disclosure (feat. Sam Smith), *Latch*, verse, **vocal**, Ab major, 123 bpm, 4 bars, hooktheory
- `duke-dumont-ocean-drive-chorus-hook`: Duke Dumont, *Ocean Drive*, chorus, **hook**, G# minor, 115 bpm, 8 bars, hooktheory
- `duke-dumont-need-u-100-verse-hook`: Duke Dumont (feat. A*M*E), *Need U (100%)*, verse, **hook**, C minor, 120 bpm, 8 bars, hooktheory
- `eric-prydz-call-on-me-chorus-hook`: Eric Prydz, *Call On Me*, chorus, **hook**, Bb major, 127 bpm, 8 bars, hooktheory
- `eric-prydz-opus-chorus-lead`: Eric Prydz, *Opus*, chorus, **lead**, F# minor, 126 bpm, 4 bars, hooktheory
- `eric-prydz-pjanoo-verse-hook`: Eric Prydz, *Pjanoo*, verse, **hook**, G minor, 127 bpm, 4 bars, hooktheory
- `mk-17-verse-vocal`: MK, *17*, verse, **vocal**, C minor, 122 bpm, 8 bars, hooktheory
- `modjo-lady-chorus-chords`: Modjo, *Lady (Hear Me Tonight)*, chorus, **chords**, Bb minor, 127 bpm, 4 bars, hooktheory
- `modjo-lady-chorus-bass`: Modjo, *Lady (Hear Me Tonight)*, chorus, **bass**, Bb minor, 127 bpm, 4 bars, hooktheory
- `peggy-gou-nanana-chorus-hook`: Peggy Gou, *(It Goes Like) Nanana*, chorus, **hook**, C dorian, 130 bpm, 4 bars, hooktheory
- `peggy-gou-nanana-pre-vocal`: Peggy Gou, *(It Goes Like) Nanana*, pre, **vocal**, C dorian, 130 bpm, 4 bars, hooktheory
- `peggy-gou-nanana-drop-lead`: Peggy Gou, *(It Goes Like) Nanana*, drop, **lead**, C dorian, 130 bpm, 4 bars, hooktheory
- `pinkpantheress-boys-a-liar-chorus-hook`: PinkPantheress, *Boy's a liar*, chorus, **hook**, D minor, 133 bpm, 4 bars, hooktheory
- `pinkpantheress-boys-a-liar-chorus-chords`: PinkPantheress, *Boy's a liar*, chorus, **chords**, D minor, 133 bpm, 4 bars, hooktheory
- `pinkpantheress-just-for-me-chorus-hook`: PinkPantheress, *Just for me*, chorus, **hook**, C major, 134 bpm, 8 bars, hooktheory
- `pinkpantheress-pain-verse-vocal`: PinkPantheress, *Pain*, verse, **vocal**, D major, 126 bpm, 4 bars, hooktheory
- `stardust-music-sounds-better-with-you-chorus-hook`: Stardust, *Music Sounds Better With You*, chorus, **hook**, A minor, 124 bpm, 4 bars, hooktheory
- `stardust-music-sounds-better-with-you-chorus-chords`: Stardust, *Music Sounds Better With You*, chorus, **chords**, A minor, 124 bpm, 4 bars, hooktheory
- `swedish-house-mafia-greyhound-verse-lead`: Swedish House Mafia, *Greyhound*, verse, **lead**, G minor, 128 bpm, 4 bars, hooktheory
- `swedish-house-mafia-dont-you-worry-child-chorus-hook`: Swedish House Mafia (feat. John Martin), *Don't You Worry Child*, chorus, **hook**, D major, 130 bpm, 4 bars, hooktheory
- `swedish-house-mafia-dont-you-worry-child-verse-vocal`: Swedish House Mafia (feat. John Martin), *Don't You Worry Child*, verse, **vocal**, D major, 129 bpm, 8 bars, hooktheory

## Coverage gaps

- **Bicep: nothing.** Hooktheory has no Glue, Apricots or Atlas, and no remake piano roll turned
  up. The only "bicep" tabs are other artists' songs with that title.
- **FISHER: no Hooktheory tab.** Only the Top Music Arts Losing It remake images exist, cached by
  the 12-02 study. That site now answers automated fetches with 403, so its article text (125 bpm,
  "G major") comes from a search snippet, not a cached page.
- **John Summit: one track.** *Go Back* (with Sub Focus) is the only Hooktheory hit. Hooktheory has no
  `john-summit` artist page; *Where You Are* and the solo tracks were not found.
- **Sammy Virji: one solo track.** *If U Need It*, plus the *Winny* collaboration. A UKG-basses
  recreation video (Bthelick, `PSynH9HuAVU`) covers his *Moonlight* and *Shella Verse* sounds,
  but it defers the note-writing to "another video", so no frames were pulled. Two paid MIDI
  reconstructions of *If U Need It* (Nonstop2k, Supreme MIDI) were not bought.
- **Bass is thin (3).** The sources:
  - FISHER and Winny come from third-party remakes, read off screenshots;
  - Lady is an inferred tab line.

  The free MIDI routes failed:
  - a Hugging Face copy of an Around the World MIDI now returns 401;
  - MIDIShow and Geerdes are login-gated or paid.
- **Lead is thin (4).** Most instrumental tabs carry the track's main hook, so they are filed as hooks.
- **UKG originals are thin.** Hooktheory 404s for Artful Dodger and Robin S. Searches found no tabs
  for MJ Cole, Sweet Female Attitude, Shanks & Bigfoot or DJ Luck & MC Neat. UKG is carried by:
  - Craig David (2);
  - the PinkPantheress revival tracks (4);
  - Disclosure, Basement Jaxx and the Fred again../Sammy Virji tabs.

## Limitations

- **Community transcriptions, not verified.** Hooktheory tabs are entered by contributors (see each
  file's `revision`). Nobody checked them against the recordings, and this bank was not
  auditioned either. Reading the JSON exactly confirms what was entered, not that it is right.
- **Piano rolls are visual estimates of someone else's remake.** The 16th grid is calibrated from
  the ruler. Box lengths are rounded to 16ths, and any groove applied in Live is invisible.
- **Register is the tab's, not the record's.** Octave placement follows the contributor's entry,
  so st can sit one or two octaves off the real part. Intervals inside an excerpt are fine.
- **Timing is the straight grid.** Where a tab sets swing, the file's remarks give the factor.
- **Chord qualities are limited to `lib/harmony.ts` QUALITIES**, so `parseChord` accepts every one.
  - Power chords (third omitted in the tab) get the scale's triad, so that third is inferred.
  - Colours the list cannot spell (add13, #11, maj7sus4, 7sus2) are approximated to the nearest quality.

  Every such case is listed in that file's remarks.
- **Keys use parseKey's five modes.** Tabs in lydian, harmonic minor and similar would be stored
  under the nearest mode with the same tonic, so st does not change. None of the 50 needed this.
  Losing It is labelled G phrygian (G with a b2) although the remake article says G major; both
  agree on the tonic, which is all st depends on.
- **Excerpts are windows.** They are windows of a tab section, which may itself be partial; the
  remarks give the exact bars. bpm is the tab section's own, so Winny's outro is 93, not 140.

## Adding more

`scripts/melody-fetch.py` does the fetching and conversion. It works sequentially, waits 3 s
between requests, stops at 150 fetches across runs, and caches every raw response under
`out/learn/melodies/raw/` (gitignored). `out/learn/melodies/fetch-log.tsv` is the ledger: 98 used
so far. The steps:

```
python scripts/melody-fetch.py artist <hooktheory-artist-slug>          # what Hooktheory has
python scripts/melody-fetch.py song <artist>/<song> --fetch chorus       # sections, then pull one
python scripts/melody-fetch.py show <artist>/<song> chorus --bars 1-8    # notes + chords per bar
# add a row to learn/melodies/picks.tsv (id, role, window, genre, remarks), then:
python scripts/melody-fetch.py build --only <id>
node_modules/.bin/tsx scripts/melody-check.ts                           # every field, key, range, sha256
```

`picks.tsv` is the recipe for every file: source, window, role and the hand-written remark.
`build --force` regenerates all 50 offline from the cache. For a piano-roll screenshot, use
`melody-fetch.py pianoroll <png> --bar1 X --bar2 X --rows y:NOTE,...`, then a `piano-roll` row in
picks.tsv.
