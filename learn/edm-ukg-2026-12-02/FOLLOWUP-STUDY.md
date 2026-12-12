# Follow-up: phrases, sample transformations and timing

Requested continuation of the FISHER / Fred again.. / Sammy Virji study. Owner: Codex. Session date: 2026-12-02. This pass adds visual and transcript evidence to the earlier artist notes. Nothing was played or edited in Justin's Ableton set.

## 1. FISHER recreation: a small cell with a separate answer

Source: Echo Soundworks for ADSR, [You Little Beauty recreation](https://www.youtube.com/watch?v=45B7McjCUyE&t=404s), **06:44–11:10**. This is the instructor's reconstruction, not FISHER's session.

At **07:45**, the piano roll shows five attacks across four pitch classes: **A#–F#–D#–F#–F**. Approximate beat positions from the visible grid are **1-and, 2, 2-and, 3, 3-and**. These are visual estimates, not an exported MIDI transcription. The pattern leaves space around itself. The final descent is a semitone; that is a feature of this example, not a requirement for tech house.

The arrangement at **06:55** shows a repeating main-bass region with a separate accent region on alternating bars. At **09:05**, Serum's oscillator display shows A at −1 octave and B at +1: two octaves apart. The spoken explanation is less precise. The visible region transpose and synth tuning also mean piano-roll labels alone do not establish sounding register. No exact universal swing value is inferred from the editor controls.

**My application:** develop one recognizable cell, then assign a contrasting reply to selected returns. Try changing the reply before rewriting the core phrase.

## 2. Fred: timing relationships can come from performance constraints

Source: Fred's [..FEISTY session explanation](https://www.youtube.com/watch?v=DtQKfjTGy_s&t=334s), **05:34–09:44**. Direct artist account.

Fred describes leaving drums fixed while musicians hear different delays on their parts, then editing material from the resulting jam. This is more specific than adding random offsets after a performance: the musicians reacted to what they heard. At **06:34**, the visible Sample Delay on the **Ben** track reads **1,543 samples**; the captions round it to 1,500. This is not the bass track's setting.

A sample count is not a time until the sample rate is known: 1,543 samples is **34.99 ms at 44.1 kHz**, or **32.15 ms at 48 kHz**. The session sample rate was not verified, so neither conversion is claimed as his actual delay.

**My application:** compare a fixed drum anchor with deliberate relative timing on one supporting part. Judge the resulting interaction. Moving MIDI later does not fully reproduce musicians adapting during the jam.

## 3. Sammy: an actual songwriting change behind Never Let You Go

Source: Nathan Evans' [DJ Mag interview](https://djmag.com/features/sammy-virji-global-garage-phenomenon-interview), paragraphs covering *Never Let You Go*, *Moonlight* and *Peach*.

The account describes the breakthrough for *Never Let You Go*: extending the vocals and changing the bass notes transformed an earlier version. This strengthens the earlier recreation-based lesson: the bass-vocal relationship was part of the writing itself.

Virji also discusses sustained F-sharp notes in *Moonlight* in relation to sub impact. Treat that as his explanation and preference, not proof of a universally best note. Octave, tuning and playback system remain relevant. *Peach* supplies another counterexample to treating him only as a source of aggressive bass patches: the interview discusses its softer direction and harmonic changes.

**My application:** retain the vocal's identity and compare bass destinations against its sustained notes. Do not change everything at once or force more notes into the bass to make it seem musical.

## 4. Sammy's Cops & Robbers sample workflow recovered

Source: [DJ Mag's direct studio excerpt](https://www.youtube.com/watch?v=IKMIglNJusM), **00:07–00:45**. The earlier transcription failure is resolved using an already-cached speech model; the result remains a machine transcript.

Virji describes finding material on Splice, identifying major-chord content, fitting a guitar sample in time, bouncing/reversing it and pitching it. At **00:38**, the screen shows a guitar audio region; **01:08** shows guitar and other sample lanes. This verifies a sample-based harmonic workflow, not a bass-patch recipe. The visible filename's key tag does not establish the finished song's key.

**My application:** a useful starting point can be a transformed harmonic sample. Fit its timing and pitches to the existing material, then write the bass against the result. Reversing a sample changes its attack and phrasing, not just its texture.

## 5. Fred's older bass advice complements the newer session

Source: Tom Doyle's [Sound On Sound interview, November 2021](https://www.soundonsound.com/people/fred-gibson-aka-fred-again), “Freestyle Jam.” Fred describes using ES2 and simple sine-based bass, sometimes overdriven, and making room by removing competing material. This is a dated artist account, not an inventory of his current setup.

**My application:** when bass feels weak, first test what masks it. A more complex patch or an additional layer may make the underlying problem worse. This complements, rather than replaces, phrase writing.

## Concrete practice decisions

These are original exercises inferred from the evidence, not artist presets or transcriptions.

| Exercise | Hold fixed | Change | What must be heard to accept it |
|---|---|---|---|
| Main phrase and answer | Main bass cell and drums | One response at the end of alternate bars | The return remains recognizable; the reply adds useful contrast. |
| Harmonic destination | Vocal phrase and its timing | One sustained bass destination | The combination strengthens the intended mood without an accidental clash. |
| Deliberate timing | Pitches, patch, drum grid and output level | One supporting part at 0/8/16/24 ms offset | A preferred relationship, not merely a visibly less regular grid. |
| Sample articulation | Harmony and tempo | Forward versus reversed sample with aligned phrase boundaries | The changed attack serves the groove and leaves room for the bass. |

No listening acceptance is claimed for these exercises. Numerical validation establishes only the sample/time conversion. The next composition task should use the current loop as input and produce one clearly named comparison; Codex owns the preparation and Justin's audition determines the result.

## Evidence locations and source limits

- ADSR: `out/learn/45B7McjCUyE/study-transcript.txt`, plus frames `t00415.jpg`, `t00465.jpg`, `t00545.jpg`. Reviewed the bass section and opening context. The linked teaching ZIP returned HTTP 403; no preset or MIDI file was obtained.
- Fred: `out/learn/DtQKfjTGy_s/transcript.txt`, plus frames `t00380.jpg`, `t00394.jpg`. Read the available transcript; visually checked the selected frames. These are not a continuous audio audition.
- Sammy: `out/learn/IKMIglNJusM/study-transcript.txt`, with five inspected frames at 8, 23, 38, 53 and 68 seconds. Only the described excerpt was studied, not the entire ADE session.
- [Sonance Sounds' shorter FISHER recreation](https://www.youtube.com/watch?v=rcocPerkSYM) was located and its captions inspected. They are too garbled for exact settings; no new technical claims depend on them.
- The [HARDSTYLE 2 breakdown](https://www.youtube.com/watch?v=I9V2foTyAS0) requires channel membership. Its content was not accessed or counted as studied. Enough public material was available for this pass.
- A reported *Jungle* cable-sampling demonstration was found through secondary coverage, but the original video was not inspected here. It is not evidence for an exact processing chain.

### Transcription method

Two existing local options were available: [Whisper small.en](https://huggingface.co/Systran/faster-whisper-small.en/raw/main/README.md) and [Whisper large-v3](https://huggingface.co/Systran/faster-whisper-large-v3), both MIT licensed and usable locally without an API fee. I chose the smaller English model for lower CPU and memory demand on these English excerpts; the larger multilingual model is an alternative for more difficult speech, with greater resource cost. No comparative accuracy benchmark was performed. Exact numerical claims were checked against frames instead of trusting the transcript.

Execution: existing `faster-whisper`, CPU/int8, eight threads, offline model loading. Snapshot `d1d751a5f8271d482d14ca55d9e2deeebbae577f`. Helper: `out/learn/transcribe-cached-study.py`. No dependency installation or model download was needed. This also resolves the earlier cache-permission failure without writing outside the workspace.
