# 07 - Later (specified, not built this round)

Ranked by how much they would remove from a session. Each has evidence behind it but needs
round 1 and round 2 to land first.

1. **`able build <score.json|recipe.yaml> [--start-bar B] [--dry-run] [--check]`: one idempotent
   track recipe.**
   - Five projects already share a de-facto `parts` schema in their score.json:
     `{name, source:[root,path], fx[], settings{device:{param:v}}, volume, pan, color, notes|clips}`.
   - Eight separate builders read it, and each refuses to re-run.
   - One builder would reconcile by track name + OWN_MARK inside one undo step and write the
     receipt itself.
   - It would replace build-sound-bed, build-ambient-tonight, import-untitled5, add-u5-mallet-layers,
     pocket-orbit, patch-chords, floating-serum-bass and serum-low-arp.
   - Add `sections` (bar ranges that name the parts playing) and this becomes "arrange my loop into a
     song", which he asked for ("make a full song!").
2. **`able audio <file> --track t --bar B [--warp off]` + `able stage <score.json>`.**
   - The audio-clip placement code is copied in 7 scripts (create, bounded re-read by start,
     warp off, `end_marker`, verify length).
   - Needs a `placeAudioClip` helper and a shared `faderFromDb`.
3. **`able arrangement [--bars A-B] [--grid]`:** a tracks × bars overview marking own and foreign
   clips. Replaces 4 inspect scripts.
4. **`able tune ... --preset op-808`:** named param sets for the literal tables in 19 scripts.
5. **Splice in a build.** He asked twice for pulls from his Splice library into a build. A Splice
   MCP is now connected to Claude; a build could take `splice:<id>` sources.
6. **Serum beyond the Configure-exposed params.** Only the parameters Configure exposes can be set.
   He wants patch auditions with notes playing ("we need notes to hear the patch dingus").
7. **chop-cut.py fixes.** Queued after "harmony gets cut off randomly": vowel diversity, cutting past
   the consonant, and fades.
8. **Sound search from a hotkey inside Live.** `able find` covers this from the CLI only.
9. **genres/README.md** cites `able genre`, `find --genre`, `kit-pick` and `sound-analyze.py`. None
   of them exist. Either build them from `genres/*.yaml` or drop the claim. This round drops the
   claim.
