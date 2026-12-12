# Audit of earlier assumptions

Audit target: `out/pr-review-2026-12-02/genres/ukg.yaml`, inspected at commit `11718608ce8ba2fed823d2544aa4875bafb4e54c`. This is a corrective companion document, not a claim that the existing YAML has been edited. Preserve user work in the original checkout.

| Location | Problem | Correction for future decisions |
|---|---|---|
| Lines 8–11 and 114 | The summary equates UKG with one broken kick grid and rejects four-on-the-floor. | Select a UKG strand and an actual reference. Four-to-the-floor is within the broader family; the tutorial's 2-step grid is an example. [S15](SOURCES.md#s15) |
| Line 11 | A tempo around 138 is presented as a genre boundary. | Tempo alone does not decide the style. Remove this as an automatic classifier; the readings do not establish that threshold. |
| Lines 56 and 250 | Letter names D/E/F are attached to roughly 48 Hz without octave or tuning. | Specify MIDI number and frequency. Under A4=440 Hz, MIDI 26/28/29 are 36.71/41.20/43.65 Hz; MIDI 31 is 49.00 Hz. A producer's preferred region is not a reason to transpose a good song automatically. [S16](SOURCES.md#s16) |
| Lines 6 and 163–167 | Swing values from different tools are pooled as though the percentages necessarily mean the same thing. | Record subdivision, ratio or actual delay, and which parts move. Do not map a ratio directly to Live's Groove Amount control. |
| Lines 238 and 244 | A fixed ducking amount or skipping kick step 1 is treated as a general requirement. | These are candidate solutions to a measured or audible interaction. Inspect note lengths, kick decay and bass envelope first. The retrieved readings do not validate those values universally. |
| Line 287 | One eighth-note delay is elevated to a standard for all chops. | Choose repeats according to the phrase's gaps; a specific tutorial setting is not a genre law. |
| Summary and default chains | Harmonic style, instruments and effects are prescribed before the project's musical roles are established. | Determine the hook, harmonic context and rhythmic relationship first. Extended chords and warm keys are options; this session's failed keys part is a concrete reminder. |

These corrections do not invalidate useful local observations or user verdicts. A liked bass technique remains evidence for that context. General theory, artist practice, tutorial examples and Justin's preferences need distinct labels.

The practical correction to my own behavior is broader than the YAML: identify what is actually sounding, make one musically motivated change, and judge its result in context. A source citation cannot stand in for the user's ears.
