# Worked composition exercises

Original symbolic exercises completed for this study. They demonstrate reasoning, not finished hooks. No MIDI was inserted into Live and none of these examples has been auditioned. Note names use scientific pitch notation, with MIDI 60=C4. Use MIDI numbers when a DAW labels octaves differently.

## 1. A scale does not determine a note's function

In C natural minor, the pitch classes are C D Eb F G Ab Bb. Over a **Cm triad**, C/Eb/G are chord tones. In the short gesture `Eb4–F4–G4`, F4 is a passing tone when heard as a stepwise connection between the two chord tones. In `G4–Ab4–G4`, Ab4 is an upper neighbor. Those labels describe movement and harmony together. [S03](SOURCES.md#s03)

If the harmony is **Cm9**, D is a member of the stated extended chord. Automatically calling every D a wrong note or requiring it to resolve would misread the harmony. Conversely, a scale-compatible note can still clash with an existing sample. Label the sounding chord first; if it is uncertain, say so.

Exercise answer: under Cm, MIDI `[63,65,67]` gives chord/passing/chord; `[67,68,67]` gives chord/neighbor/chord. All six notes are within C natural minor, yet they have different roles. Holding F instead of passing through it changes the result to evaluate.

## 2. Two ways to move chords

For a smooth upper part over changing bass, use this original pair:

| Harmony | Bass MIDI | Upper MIDI | Spelling of upper notes |
|---|---:|---|---|
| Cm9 | 36 | 63, 67, 70, 74 | Eb4 G4 Bb4 D5 |
| Fm9 | 41 | 63, 67, 68, 72 | Eb4 G4 Ab4 C5 |

Upper movement is `[0,0,-2,-2]` semitones. The bass supplies the roots. Common tones remain while two voices fall a whole step. This demonstrates the smooth approach in [S04](SOURCES.md#s04); it is not a proposed progression for the current set.

For a contrasting **parallel** version, move the first upper structure and bass up five semitones: bass 41, upper `[68,72,75,79]`. It also spells Fm9, but every voice rises together. Both versions are harmonically defensible and have different register and movement. [S05](SOURCES.md#s05)

Exercise answer: the smooth pair moves the four upper voices by a total of four semitones; the parallel pair moves them by twenty. Lower movement is not a universal quality score.

## 3. Develop a motive without disguising it

Original seed A, in quarter-note beats measured from zero: pitches `[67,70,68,67]`, onsets `[0.5,1.25,1.5,2.5]`, lengths `[0.5,0.2,0.5,0.5]`. It rises a minor third, steps down twice, then leaves a beat of space before the bar ends. Over Cm7, the Ab is a passing tone in the descending Bb–Ab–G segment; Bb is the chord's seventh.

Variation B changes only the last pitch to Eb4/MIDI 63. The timing and first three pitches remain. The landing changes from the fifth to the minor third of Cm7; the Ab now leaves by leap, so its passing-tone description no longer applies. It is a controlled comparison, not a claim that B is better.

Variation C moves every onset of A later by 0.25 beats. Relative spacing and contour remain; the metric placement changes. Test C separately from B so the comparison has an interpretable cause. [S02](SOURCES.md#s02), [S07](SOURCES.md#s07)

Exercise answer: B has exactly one pitch change; C has zero pitch changes and a constant onset displacement. Both fit a four-beat bar. The theoretical relationship is established; memorability remains untested.

## 4. Separate swing from syncopation

In a one-bar 16th-note grid, number steps 1–16. Quarter beats are steps 1,5,9,13. A four-on-the-floor kick can occupy those four steps. One illustrative 2-step kick occupies steps 1 and 11, with backbeats on 5 and 13. These are contrasting skeletons, not complete genre definitions. [S15](SOURCES.md#s15)

The second kick at step 11 is an offbeat placement even with perfectly straight timing. Swing is a different change: it alters the timing relationship within recurring pairs of subdivisions.

At 130 BPM, a quarter note lasts 461.538 ms. A pair of 16ths lasts 230.769 ms. A literal 60:40 pair puts the second onset at 138.462 ms instead of 115.385 ms: a delay of 23.077 ms. This ratio is defined here mathematically; it is not the value to type into every device's swing control.

Exercise answer: keep the kick/backbeat anchor fixed and apply this pair delay only to a selected hat pattern for a comparison. Check existing sample timing before adding a groove. Silva Bumpa's account supports selective treatment, not this specific numeric setting. [S16](SOURCES.md#s16)

## 5. Design a relationship between two parts

Start with four events in one composite rhythm, at beats `[0,0.75,1.5,2.75]`. Assign bass to events 1 and 3, lead to 2 and 4. With each note lasting 0.25 beats, MIDI notes do not overlap. This is a simple hocket exercise. Release tails can still overlap acoustically. [S06](SOURCES.md#s06)

Then compare an alternative where the bass sustains beneath the lead. The first arrangement trades foreground gestures; the second establishes a foundation. Both are legitimate. The decision depends on the loop, not a blanket instruction to avoid every shared attack.

Exercise answer: changing which part owns an event can reshape a phrase without adding a single new event. Audition must determine whether the resulting parts feel connected.

## 6. Arrange a phrase without adding another hook

Original 16-bar paper exercise: bars 1–4 establish a known phrase; bars 5–8 add a quiet response; bars 9–12 remove the response and shorten one bass ending; bars 13–16 restore the response and leave a brief gap before the return. This is a demonstration of contrast, not a universal song structure. [S08–S10](SOURCES.md#s08)

For each change, state its purpose: establish, answer, create space, return. If a fill or effect has no useful purpose, omit it in the comparison. Whether the return is satisfying is an audible question.

## Numerical check

The session checked chord pitch classes, voice movements, the two motif transformations, bar bounds, note overlap in exercise 5, the swing calculation and equal-temperament frequencies using Python's standard library. See [CHECKS.json](CHECKS.json). These checks establish internal arithmetic consistency only. They do not evaluate groove, harmonic perception, patch suitability or taste.
