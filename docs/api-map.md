# Able API map

See [coverage by class](#coverage-by-class) for totals, missing bindings and the installed patch check. On 2026-12-14 the installed Live executable reported 12.4.17. The published model covers 12.4.5. This is a static comparison. Host behavior remains unverified.

Use `bin\able.cmd api` with Live closed. The command reads [a saved scan](../lib/api-snapshot.json). It never connects to Live. For a searchable browser view of the saved scan, run `pnpm.cmd exec tsx scripts/api-map.ts` and open `out/able-api.html`. The same build writes the full member list to `out/able-api.json`.

```powershell
bin\able.cmd api Track.create_take_lane
bin\able.cmd api --kind function --gaps --classes
bin\able.cmd api Clip --kind function --gaps
bin\able.cmd api RackDevice --gaps
bin\able.cmd api --classes
bin\able.cmd api Envelope --python
```

## Where to resume

[Coverage by class](#coverage-by-class) uses the same scan as the CLI and browser. Use the **Functions** and **All gaps** filters to isolate missing calls. Use **Reset** to restore all members. The relevant commits cover the map and nested objects (`b7bec4f`), device reports (`d020090`), and tuning and Max routing (`80d0141`).

1. **Next development task for Codex.** Add a read-only MIDI note report for a clip path using `get_all_notes_extended`, `get_selected_notes_extended` and `get_notes_by_id`. The [current Arrangement writer](../lib/midi.ts) replaces overlapping owned clips. A report would let us identify individual notes before planning edits. Start with `bin\able.cmd api Clip --kind function --gaps`. Use a fixture with two notes of the same pitch and one selected note. Pass when IDs, timing, velocity and probability match across all three reads, an empty selection returns no notes, and no write or transport command is sent.
2. **When Justin reopens Live.** Codex can run the [passive checks](#verification) on a disposable set. Start with `bin\able.cmd status` to get the actual paths. Compare values with Live's controls and record any mismatches by device and field. Leave playback to Justin. Session envelope writes are a separate test.

## What the numbers measure

The main comparison uses [Cycling ’74’s Live Object Model](https://docs.cycling74.com/apiref/lom/). Each named child, property or function counts once on its declaring class. The root alias `this_device` has no members. Members shared by all devices appear under Device. A parameter like Operator’s filter cutoff is an instance of DeviceParameter, so a thousand synth knobs do not add a thousand methods.

The second comparison uses [Julien Bayle’s Live 12 Python runtime reference](https://midiremotescripts.structure-void.com/). Able uses a Python Remote Script. Its interface overlaps with the Max for Live model and includes additional operations such as [clip envelope editing](https://midiremotescripts.structure-void.com/reference/live12/Live.Clip.runtime/) and browser functions. Python counts include public properties, functions and module functions. They exclude enums, private names, inherited duplicates, nested type constructors and listener helpers. Nested View classes lack separate Python listings. Listener names are recorded as metadata. The reference does not specify setter permissions or an exact Live patch version. Keep the two totals separate.

| Label | Evidence |
| --- | --- |
| Typed | The installed client declares at least one matching get, set or observe operation, or implements a declared method with a matching wire command. This includes version getters dispatched by the installed script and methods Able has yet to use. Some bindings are partial. |
| Direct | Able sends a named operation or uses an installed custom handler for this member. Inspection exposes reads only, even when Live also documents writes or listeners. |
| Candidate | The object has a route and a matching Python name or handler. Test argument types, return conversion and host restrictions before relying on it. |
| Bridge | The scan found no object route, no child ID conversion or an operation outside the inspection handler’s read-only list. |
| Unknown | Object route found, member unresolved in the Python reference. |

The categories are exclusive. `--gaps` returns the last three. A typed match only establishes a name and access mode. `Song.View.selected_chain`, for example, is declared but lacks a child ID converter. Path examples follow [the resolver](../lib/cli/path.ts) with zero-based example indices. They describe valid syntax. The set must contain a matching object. Device-specific properties require the right device. A path into a list and a subscription to that list are different operations. CLI paths, typed bindings and named commands overlap.

## Inspect a set

The following examples require a running Live instance with the updated AbletonJS control surface. `status` lists the track and device names. Substitute the actual names or zero-based indices. Use quotes around paths in PowerShell.

```powershell
bin\able.cmd status
bin\able.cmd inspect song scale_name scale_intervals
bin\able.cmd inspect song.tuning
bin\able.cmd get song.tuning.reference_pitch
bin\able.cmd get "track[Keys].device[0].audio_inputs"
bin\able.cmd inspect "track[Keys].device[0].audioInput[0]"
bin\able.cmd get "track[Keys].device[0].midiOutput[0].available_routing_types"
bin\able.cmd inspect "scene[0]" tempo tempo_enabled time_signature_numerator time_signature_denominator
bin\able.cmd inspect "track[Keys].device[Drift]" voice_mode_index mod_matrix_source_1_index
bin\able.cmd inspect "track[Bass].device[Wavetable]" oscillator_1_wavetable_category oscillator_1_wavetable_index
bin\able.cmd inspect "track[Drums].device[0].pad[Kick].chain[0].device[0]"
bin\able.cmd inspect "track[Chops].device[0].sample" warp_mode beats_transient_envelope texture_flux
bin\able.cmd get "track[Drums].device[0].drum_pads"
bin\able.cmd get "track[Drums].device[0].pad[Kick].chains"
bin\able.cmd get "track[Drums].device[0].pad[Kick].chain[0].devices"
bin\able.cmd get "track[Drums].device[0].pad[Kick].chain[0].device[0].sample.file_path"
bin\able.cmd get "track[Drums].device[0].chain[0].mixer.volume.value"
bin\able.cmd get "track[Keys].device[0].chain[0].device[0].param[Gain]"
bin\able.cmd get "track[Chops].device[0].sample.slices"
bin\able.cmd get "track[Chops].device[0].sample.warp_markers"
bin\able.cmd get "track[Vocal].take_lanes"
bin\able.cmd get "track[Vocal].lane[1].arrangement_clips"
bin\able.cmd get "song.groove_pool"
bin\able.cmd get "song.groove[0].timing_amount"
```

`inspect` reads the selected settings in one call after resolving the object. With no fields it reads the whole profile. With no path it uses the song. It also accepts tracks, scenes, clips, devices, parameters, samples, chains, drum pads and take lanes. The [handler](../remote-script/Inspect.py) recognizes 14 device classes and falls back to shared Device properties for other devices. A custom device name does not select its profile.

For example, a [Drift](https://docs.cycling74.com/apiref/lom/driftdevice/) report can return `values.voice_mode_index` equal to `0` and the first option's name in `labels.voice_mode_index`. Missing or out-of-range choices give a null label. The same lookup handles [Wavetable](https://docs.cycling74.com/apiref/lom/wavetabledevice/) categories and waveforms. A getter that fails in the current mode appears under `unavailable`. A field outside the profile rejects the request. Use `api DriftDevice.voice_mode_index` offline to see the example command.

- [Racks](https://docs.cycling74.com/apiref/lom/rackdevice/) can nest. Follow `.chain[ref].device[ref]` again as needed. Pads report their MIDI note and chain count. A numeric reference selects a list position unless an exact name matches. Duplicate names require an index.
- [Tuning](https://docs.cycling74.com/apiref/lom/tuningsystem/) reports the pitch index and octave, reference frequency in Hz and an array of note tunings in cents. `get song.tuning` returns `null` when Live supplies no tuning object. The scale name and intervals are separate song properties.
- On a [Max for Live device](https://docs.cycling74.com/apiref/lom/maxdevice/), use `audioInput[N]`, `audioOutput[N]`, `midiInput[N]` or `midiOutput[N]` with a zero-based index. Each [bus](https://docs.cycling74.com/apiref/lom/deviceio/) exposes its current and available routing types and channels. A list can be empty and a route can be unassigned. These paths and the tuning paths refuse writes.
- An unloaded [Simpler](https://docs.cycling74.com/apiref/lom/simplerdevice/#sample) returns `null` for `.sample`. A loaded sample without slices returns `[]` for `.sample.slices`. Slice positions use sample time. Length is in sample frames.
- Inspection handles expire and are local to the inspection handler. Use the path again to refresh them. `set` rejects paths through a rack child, a sample, a [take lane](https://docs.cycling74.com/apiref/lom/takelane/) or the indexed groove shortcut. The handler’s registered `set_prop` explicitly refuses writes. Existing top-level parameter edits are unchanged.
- The [groove patch](../remote-script/patch.py) returns the pool as a list. It does not produce a separate GroovePool ID. The [Session envelope patch](../remote-script/patch-automation.py) handles one step at a time through `lib/envelope.ts`. Arrangement automation remains outside this writer.

## Verification

On 2026-12-14 the installer backed up 26 original Python files, updated AbletonJS.py, Clip.py and Song.py, and added Inspect.py and Groove.py. Device.py and Batch.py remained byte-identical. The integration test runs TypeScript paths through real Python handlers against simulated Live objects in a disposable copy. It checks two populated pads, nested devices, sample data, groove timing, two take lanes and refused writes.

The device report and tuning updates each changed only Inspect.py. Offline tests check all 14 field lists against the Python reference, exercise vector, pitch and routing conversion and confirm that missing getters leave other results intact. Removing the client call, installed handler, device profile or object route from the test scan removes the corresponding coverage.

The next host check needs a set with two populated Drum Rack pads, a known Simpler file, two take lanes and a pooled groove. Compare pad notes, chain IDs, sample path, slices, lane clips and timing with the open set. Also compare a Drift voice mode and Wavetable oscillator selection to their displayed names. These reads require no playback. Verify the Session writer separately on a disposable MIDI clip by checking the inserted step on the intended parameter.

## Rebuild

`npm.cmd run map:api` reads the pinned references, local `node_modules/ableton-js`, the default User Library’s AbletonJS Python files, the command registry and the path grammar. It only writes repository files. To use a copied script folder, run `python scripts/api_snapshot.py --remote PATH` followed by `node --import tsx scripts/api-map.ts`. Use `python scripts/api_snapshot.py --refresh` to replace the public reference data from the web, then rebuild. The reference snapshot contains API identifiers and access flags, with no documentation prose or Live set data.

<!-- generated -->
## Coverage by class

Reference snapshot from 2026-12-14. The local scan found ableton-js 4.1.0 and 21 registered Python namespaces.

| Reference | Total | Matched | Gaps | Typed | Direct | Candidate | Bridge | Unknown |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Live Object Model 12.4.5 | 588 | 476 | 112 | 271 | 205 | 70 | 40 | 2 |
| Python Live 12 · 43 modules | 843 | 514 | 329 | 296 | 218 | 126 | 203 | 0 |

The published model has **476 of 588 members matched (81.0%)**. Of those, 196 are covered through read-only inspection. Match counts include partial bindings. The Python reference overlaps and is counted separately.

| Published member | Matched | Total | Gaps |
| --- | ---: | ---: | ---: |
| property | 348 | 361 | 13 |
| child | 56 | 64 | 8 |
| function | 72 | 163 | 91 |

Of the typed matches in the published model, 23 lack at least one documented operation. 249 members have an example CLI path, including candidates.

| Published operation | Typed matches | Documented |
| --- | ---: | ---: |
| get | 194 | 422 |
| set | 76 | 209 |
| observe | 115 | 313 |
| call | 71 | 163 |

### Installed script checks

- inspection handlers present
- reports handlers present
- batch handlers present
- groove handlers present
- sessionEnvelope handlers present
- sidechain handlers present

Additional handlers compared with the dependency’s MIDI script

- `batch` — `run`
- `clip` — `clear_envelope_for_param`, `get_groove`, `insert_envelope_step`, `set_groove`
- `device` — `get_sidechain_routing`, `restore_sidechain_routing`, `set_sidechain_routing`
- `inspect` — `describe`, `get_prop`, `set_prop`
- `song` — `get_groove_pool`

### Live Object Model

| Reference | Total | Matched | Gaps | Typed | Direct | Candidate | Bridge | Unknown |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Application](https://docs.cycling74.com/apiref/lom/application/) | 13 | 8 | 5 | 8 | 0 | 4 | 1 | 0 |
| [Application.View](https://docs.cycling74.com/apiref/lom/application_view/) | 10 | 10 | 0 | 10 | 0 | 0 | 0 | 0 |
| [Chain](https://docs.cycling74.com/apiref/lom/chain/) | 15 | 13 | 2 | 0 | 13 | 0 | 2 | 0 |
| [ChainMixerDevice](https://docs.cycling74.com/apiref/lom/chainmixerdevice/) | 4 | 4 | 0 | 0 | 4 | 0 | 0 | 0 |
| [Clip](https://docs.cycling74.com/apiref/lom/clip/) | 77 | 65 | 12 | 59 | 6 | 11 | 1 | 0 |
| [Clip.View](https://docs.cycling74.com/apiref/lom/clip_view/) | 6 | 0 | 6 | 0 | 0 | 0 | 6 | 0 |
| [ClipSlot](https://docs.cycling74.com/apiref/lom/clipslot/) | 19 | 18 | 1 | 18 | 0 | 1 | 0 | 0 |
| [CompressorDevice](https://docs.cycling74.com/apiref/lom/compressordevice/) | 4 | 4 | 0 | 0 | 4 | 0 | 0 | 0 |
| [ControlSurface](https://docs.cycling74.com/apiref/lom/controlsurface/) | 10 | 0 | 10 | 0 | 0 | 0 | 10 | 0 |
| [CuePoint](https://docs.cycling74.com/apiref/lom/cuepoint/) | 3 | 3 | 0 | 3 | 0 | 0 | 0 | 0 |
| [Device](https://docs.cycling74.com/apiref/lom/device/) | 15 | 12 | 3 | 8 | 4 | 2 | 1 | 0 |
| [Device.View](https://docs.cycling74.com/apiref/lom/device_view/) | 1 | 0 | 1 | 0 | 0 | 0 | 1 | 0 |
| [DeviceIO](https://docs.cycling74.com/apiref/lom/deviceio/) | 5 | 5 | 0 | 0 | 5 | 0 | 0 | 0 |
| [DeviceParameter](https://docs.cycling74.com/apiref/lom/deviceparameter/) | 15 | 13 | 2 | 11 | 2 | 1 | 0 | 1 |
| [DriftDevice](https://docs.cycling74.com/apiref/lom/driftdevice/) | 29 | 29 | 0 | 0 | 29 | 0 | 0 | 0 |
| [DrumCellDevice](https://docs.cycling74.com/apiref/lom/drumcelldevice/) | 1 | 1 | 0 | 0 | 1 | 0 | 0 | 0 |
| [DrumChain](https://docs.cycling74.com/apiref/lom/drumchain/) | 3 | 3 | 0 | 0 | 3 | 0 | 0 | 0 |
| [DrumPad](https://docs.cycling74.com/apiref/lom/drumpad/) | 6 | 5 | 1 | 0 | 5 | 0 | 1 | 0 |
| [Eq8Device](https://docs.cycling74.com/apiref/lom/eq8device/) | 3 | 3 | 0 | 0 | 3 | 0 | 0 | 0 |
| [Eq8Device.View](https://docs.cycling74.com/apiref/lom/eq8device_view/) | 1 | 0 | 1 | 0 | 0 | 0 | 1 | 0 |
| [Groove](https://docs.cycling74.com/apiref/lom/groove/) | 6 | 6 | 0 | 0 | 6 | 0 | 0 | 0 |
| [GroovePool](https://docs.cycling74.com/apiref/lom/groovepool/) | 1 | 0 | 1 | 0 | 0 | 0 | 1 | 0 |
| [HybridReverbDevice](https://docs.cycling74.com/apiref/lom/hybridreverbdevice/) | 8 | 8 | 0 | 0 | 8 | 0 | 0 | 0 |
| [LooperDevice](https://docs.cycling74.com/apiref/lom/looperdevice/) | 16 | 5 | 11 | 0 | 5 | 11 | 0 | 0 |
| [MaxDevice](https://docs.cycling74.com/apiref/lom/maxdevice/) | 7 | 4 | 3 | 0 | 4 | 3 | 0 | 0 |
| [MeldDevice](https://docs.cycling74.com/apiref/lom/melddevice/) | 4 | 4 | 0 | 0 | 4 | 0 | 0 | 0 |
| [MixerDevice](https://docs.cycling74.com/apiref/lom/mixerdevice/) | 11 | 11 | 0 | 11 | 0 | 0 | 0 | 0 |
| [PluginDevice](https://docs.cycling74.com/apiref/lom/plugindevice/) | 3 | 2 | 1 | 0 | 2 | 0 | 0 | 1 |
| [RackDevice](https://docs.cycling74.com/apiref/lom/rackdevice/) | 21 | 12 | 9 | 0 | 12 | 9 | 0 | 0 |
| [RackDevice.View](https://docs.cycling74.com/apiref/lom/rackdevice_view/) | 4 | 0 | 4 | 0 | 0 | 0 | 4 | 0 |
| [RoarDevice](https://docs.cycling74.com/apiref/lom/roardevice/) | 3 | 3 | 0 | 0 | 3 | 0 | 0 | 0 |
| [Sample](https://docs.cycling74.com/apiref/lom/sample/) | 28 | 22 | 6 | 0 | 22 | 0 | 6 | 0 |
| [Scene](https://docs.cycling74.com/apiref/lom/scene/) | 14 | 12 | 2 | 8 | 4 | 2 | 0 | 0 |
| [ShifterDevice](https://docs.cycling74.com/apiref/lom/shifterdevice/) | 2 | 2 | 0 | 0 | 2 | 0 | 0 | 0 |
| [SimplerDevice](https://docs.cycling74.com/apiref/lom/simplerdevice/) | 19 | 12 | 7 | 0 | 12 | 7 | 0 | 0 |
| [SimplerDevice.View](https://docs.cycling74.com/apiref/lom/simplerdevice_view/) | 1 | 0 | 1 | 0 | 0 | 0 | 1 | 0 |
| [Song](https://docs.cycling74.com/apiref/lom/song/) | 91 | 82 | 9 | 73 | 9 | 9 | 0 | 0 |
| [Song.View](https://docs.cycling74.com/apiref/lom/song_view/) | 11 | 9 | 2 | 9 | 0 | 0 | 2 | 0 |
| [SpectralResonatorDevice](https://docs.cycling74.com/apiref/lom/spectralresonatordevice/) | 7 | 7 | 0 | 0 | 7 | 0 | 0 | 0 |
| [TakeLane](https://docs.cycling74.com/apiref/lom/takelane/) | 4 | 2 | 2 | 0 | 2 | 0 | 2 | 0 |
| [Track](https://docs.cycling74.com/apiref/lom/track/) | 57 | 52 | 5 | 49 | 3 | 5 | 0 | 0 |
| [Track.View](https://docs.cycling74.com/apiref/lom/track_view/) | 4 | 4 | 0 | 4 | 0 | 0 | 0 | 0 |
| [TuningSystem](https://docs.cycling74.com/apiref/lom/tuningsystem/) | 6 | 6 | 0 | 0 | 6 | 0 | 0 | 0 |
| [WavetableDevice](https://docs.cycling74.com/apiref/lom/wavetabledevice/) | 20 | 15 | 5 | 0 | 15 | 5 | 0 | 0 |

### Able commands (35)

The registry includes offline helpers and help itself. The client handles daemon management separately. The browser map includes command usage.

`status` · `track` · `params` · `find` · `tags` · `get` · `set` · `tune` · `new-track` · `load` · `notes` · `gen` · `clips` · `fire` · `play` · `stop` · `tempo` · `levels` · `batch` · `raw` · `clear` · `mute` · `log` · `arrange` · `verdict` · `liked` · `harmony` · `loop` · `audition` · `melodies` · `patch` · `patches` · `api` · `inspect` · `help`
