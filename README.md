<h1 align="center">
  <img src="docs/assets/able.svg" alt="Able — MIDI toolkit for Ableton Live 12" width="100%">
</h1>

<p align="center">
  <strong>Compose MIDI in PowerShell and arrange it in Ableton Live.</strong>
</p>

<p align="center">
  <a href="#quick-start"><img src="docs/assets/powershell.svg" alt="PowerShell on Windows"></a>
  <a href="lib/cli/index.ts"><img src="docs/assets/typescript.svg" alt="TypeScript command registry"></a>
  <a href="#development"><img src="docs/assets/tests.svg" alt="321 offline tests passed"></a>
  <a href="#development"><img src="docs/assets/coverage.svg" alt="99.27% TypeScript line coverage"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick&nbsp;start</a> ·
  <a href="#connect-to-live">Setup</a> ·
  <a href="#write-clips">Workflows</a> ·
  <a href="#api-map">API</a> ·
  <a href="#development">Tests</a>
</p>

## Quick start

Use **Windows**, **Node.js 24** and **pnpm 10.28.2**. Run these commands in PowerShell from the repository root. The workspace applies a [local patch](patches/ableton-js@4.1.0.patch) to `ableton-js` during installation.

```powershell
pnpm.cmd install --frozen-lockfile
.\bin\able.cmd help
```

### Generate an eight-bar bass line

This UK garage example runs with Live closed and returns 32 MIDI notes as JSON. Each `:2` holds a chord for two bars. Keep the seed to reproduce the phrase or change it to try another rhythm.

```powershell
$chords = "Em9:2 Cmaj9:2 Am11:2 Bm7:2"
$part = .\bin\able.cmd gen ukg bass `
  --key "E minor" --chords $chords `
  --bars 8 --seed 7 --report |
  ConvertFrom-Json
$part.notes | Select-Object -First 3
```

![Piano roll of the 32 generated bass notes over Em9, Cmaj9, Am11 and Bm7. Brighter notes have higher velocity.](docs/assets/ukg-bass.svg)

<p align="center">
  <strong>E&nbsp;minor</strong> · 132&nbsp;BPM ·
  <a href="docs/assets/ukg-bass.mid?raw=true">Download&nbsp;MIDI</a>
</p>

<details>
<summary>Check the first three notes against the example</summary>

| MIDI pitch | Start (beats) | Duration (beats) | Velocity |
| ---: | ---: | ---: | ---: |
| 40 | 0 | 0.75 | 111 |
| 40 | 1.5 | 0.5 | 107 |
| 40 | 2.5 | 0.5 | 110 |

The full phrase spans 32 beats. Inspect `$part.report.checks` for the results of the 12 phrase checks.

</details>

### Try another part

Replace `ukg bass` with a different style and part, such as `house keys`. Run `.\bin\able.cmd help gen` for the full list of options.

| Style | Part |
| --- | --- |
| `ukg`, `house`, `trap`, `boombap` | `drums`, `hats`, `bass`, `keys`, `keysCalm`, `hook` |

By default, `gen` works offline. Use `--from-set` to infer harmony from MIDI in the open Set.

## Connect to Live

Able connects through the AbletonJS Remote Script. The paths in [lib/paths.ts](lib/paths.ts) assume Live 12 Suite and the default Windows library locations. Make sure Python 3.12 is available as `python` for the installer, API scanner and full test suite.

1. Close Live. For a fresh installation, copy the **contents** of `node_modules/ableton-js/midi-script/` into `$HOME\Documents\Ableton\User Library\Remote Scripts\AbletonJS`. If that directory already contains `AbletonJS.py`, keep the existing installation.
2. Add support for device inspection, grooves and Session clip envelopes. The first command checks a temporary copy. The second backs up the original Python files under `out/AbletonJS-before-<timestamp>/` before applying changes. For a custom User Library, pass `--remote "path\to\AbletonJS"` to both commands.

   ```powershell
   python .\remote-script\install-inspection.py
   python .\remote-script\install-inspection.py --apply
   ```

3. Start Live, select **AbletonJS** as a Control Surface under **Link, Tempo & MIDI**, and open a disposable copy of a Set. Check the connection with these read-only commands.

   ```powershell
   .\bin\able.cmd status
   .\bin\able.cmd inspect song scale_name scale_intervals
   .\bin\able.cmd help paths
   ```

Use `status` to identify tracks and devices. For example, `.\bin\able.cmd inspect "track[0].device[0]"` reads the first device on the first track. See the [inspection examples](docs/api-map.md#inspect-a-set) for racks, samples, take lanes and routing.

## Write clips

> [!IMPORTANT]
> These commands edit the open Set. Overlapping clips created by Able can be replaced. The clip writers refuse to replace other clips unless you pass `--force`. Arrangement writes can move the playhead when playback is stopped.

To place the bass line from the quick start on an existing MIDI track named `Bass`, pipe the generated JSON directly into `notes`.

```powershell
$chords = "Em9:2 Cmaj9:2 Am11:2 Bm7:2"
.\bin\able.cmd gen ukg bass `
  --key "E minor" --chords $chords `
  --bars 8 --seed 7 |
  .\bin\able.cmd notes "Bass" --bar auto
```

To build all three parts together, run `loop`. It creates missing tracks, loads instruments on new tracks and aligns fills across parts. It also saves MIDI files in `out/` and records the loop in `graph/loops.yaml`.

```powershell
$chords = "Em9:2 Cmaj9:2 Am11:2 Bm7:2"
.\bin\able.cmd loop ukg `
  --key "E minor" --chords $chords `
  --bars 8 --seed 7 --bar auto
```

`--bar auto` leaves one empty bar after the last Arrangement clip. Replace it with `--scene 2` to write to the second Session scene without launching it. Bars and scenes start at **1**. Object paths and `--slot` start at **0**.

### Other workflows

| Command after `.\bin\able.cmd` | Effect |
| --- | --- |
| `patches --check` | Checks [sound recipes](catalog/patches/) against saved device parameters offline. |
| `audition ukg bass --key "E minor" --variants 4 --seed 7` | Writes variations A through D using seeds 7 through 10 without starting playback. |
| `verdict B keep` | Records a preference for variant B from the latest audition. |
| `arrange songs/ukg.yaml --dry-run` | Checks the [32-bar song outline](songs/ukg.yaml) against Session scenes 1–5 and previews the Arrangement. Omit `--dry-run` to write clips. |

**Playback and automation.** `play`, `stop` and `fire` control the transport. `levels` can start playback and always stops it afterward. The [envelope writer](lib/envelope.ts) supports Session clips only. Able does not write Arrangement automation.

## API map

The [API map](docs/api-map.md#coverage-by-class) compares the TypeScript client and Python bridge with the Live Object Model. The scan includes partial and read-only bindings. Each operation still needs verification in Live.

| Reference | Matched | Gaps | Missing functions |
| --- | ---: | ---: | ---: |
| Live Object Model 12.4.5 | **476 / 588** (81.0%) | 112 | 91 |

Query the [2026-12-14 snapshot](lib/api-snapshot.json) with Live closed. The first query groups missing functions by class. The second lists missing functions on `Clip`.

```powershell
.\bin\able.cmd api --kind function --gaps --classes
.\bin\able.cmd api Clip --kind function --gaps
```

Run `pnpm.cmd exec tsx scripts/api-map.ts` to rebuild the tables and generate `out/able-api.html` and `out/able-api.json` from the saved scan. Use `pnpm.cmd run map:api` to rescan the installed client and Remote Script first. This also updates the tracked snapshot.

## Development

```powershell
pnpm.cmd exec tsc --noEmit
pnpm.cmd test
pnpm.cmd run test:coverage
```

The suite uses temporary directories and simulated Live objects. On 2026-12-14, **321 tests passed** with **99.27% line coverage** (8,418 of 8,480 lines). The coverage report lists missed lines in `out/test-coverage.json`.

<details>
<summary>How line coverage is calculated</summary>

The [coverage reporter](scripts/coverage.ts) counts physical lines in `lib/**/*.ts`, including modules that tests never import. It excludes the interface-only `lib/cli/types.ts` and ignores rewritten copies of `live.ts` and `paths.ts` when merging results. V8 can count blank lines and comments. The metric excludes Python, standalone scripts, branch coverage and behavior inside Live.

</details>

### CLI troubleshooting

The [CLI](lib/cli/index.ts) starts a local Node.js process for each checkout on first use. Commands that need Live share one connection.

- After editing CLI code, run `.\bin\able.cmd daemon restart` to reload it.
- If a command cannot connect, check `.\bin\able.cmd daemon status` and `out/able-daemon.log`.
- To review recent commands that could change the Set, run `.\bin\able.cmd log --last 10`.
