---
report: BRACKETS-PRESETS
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, 2026-12-26. Observed: the run's own results, read by Claude Code; Jim restarted Lightroom."
date: 2026-12-26
---

# Exposure brackets (#336) and metadata presets (#330)

## Purpose

1. Does `lr_find_duplicates` find Jim's real brackets and their HDR merges in Lightroom (#336)?
2. What is in a metadata preset's file, and does Lightroom take one that LrC-AVG writes (#330)? The SDK neither reads nor makes one.

PHASES.md has no rule for an issue check; proposed [inference]: **go** when the run says WORKED and put back YES. A step that is not as expected takes its commit out of the PR, and its issue stays open.

## Harness

`npm run audit:check -- --brackets-presets --build <commit>` (`engine\src\devtools\brackets-presets-steps.ts`; photos, put-back and result file in `audit-check-cli.ts`), in a catalog marked by `npm run catalog:throwaway`. It imports copies of ten of Jim's photos; his files are only read. Results: `%TEMP%\LrC-AVG\audit-check\run-<time>\audit_check.json`. Its preset steps passed against a stand-in for Lightroom [handle: `engine\tests\brackets-presets-steps.test.ts`].

| Step | Expected |
|---|---|
| Two brackets of 3, one with its HDR merge, and a burst of 3 | two `brackets`, dark to bright, the merge with its frames, no keeper; the burst the only group |
| The preset "AVG check": listed, dry run, applied | its copyright shown and applied; the dry run writes nothing; a field not in the file stays. **Recorded:** are its empty fields cleared or left alone? |
| Two presets made, one with all 15 text fields, one with only the city; the first name again | written after the confirm only; the name refused; no file changed. **Recorded:** does Lightroom list them without a restart? |
| Both applied | all 15 fields read back; only the city changed |

## Files read before the run

The one hand-made metadata preset on Jim's PC, "AVG check" (Lightroom 16.1, made with only the Copyright box ticked, as `library:check` asks), read on disk [handle: `engine\tests\metadata-preset-files.test.ts` `AVG_CHECK` is its text]:

- **Where and what:** `%APPDATA%\Adobe\Lightroom\Metadata Presets\AVG check.lrtemplate`, Lua text.
- **Which file is which preset:** the id Lightroom lists, `562331EF-...`, is the file's `value.uuid`, not its top `id` [handle: `library_check_2026-12-24T13-42-08-118Z.json`].
- **Ticked and unticked:** the file holds the copyright, and also the info URL, the rights terms and the copyright status as `""`, though their boxes were not to be ticked. Other fields are not in it. What Lightroom does with a `""`: "Observed".
- **Field names:** three are in that file; the other twelve `com.adobe.*` names were read off Lightroom 16.1's own binaries and hold: "Observed".

## Measured before the run

Files read on disk only, never through Lightroom: the EXIF and the camera previews of three of Jim's shoots (278 NEFs), by scratch scripts that are not in the repo [handle: this section; the rules they led to run in `engine\tests\find-brackets.test.ts`].

| What | Result |
|---|---|
| Exposure bias, Nikon Z8, shoot of 2026-09-23 (101 frames, bracketed) | -3, 0 or +3 in every frame, in manual mode too |
| Exposure bias, shoot of 2024-11-29 (127 frames, bursts) | 0 in every frame; auto ISO moved one burst by 1.68 EV within 2.0 s |
| Time from one frame to the next inside a bracket | up to 7.4 s, the first of the two exposed for 0.25 s |
| Time to the next bracket | 12 s or more |
| Capture time of a Lightroom HDR merge | that of the last source frame: `80198-HDR` is 5.5 s after 80198, the time of 80200 |
| dHash distance within a bracket, of 64 | 1 to 28, so it cannot tell a bracket from another scene |
| Order of neighbouring tones (`engine\src\metrics\tone-order.ts`), 77 pairs of one bracket, up to 7.6 EV apart | the share that agrees: least 0.90, median 0.99 |
| The same, 974 pairs with another framing | median 0.62, 99 % at 0.89 or less, most 0.95 |

The finished code on the same previews: shoot 2026-09-23, 41 brackets of 2 or 3 frames holding 100 of 101 frames, where the burst groups alone gave 16 wrong pairs; shoot 2024-12-01 (50 frames), its 2 brackets of 3; shoot 2024-11-29, none, and its 8 burst groups the same as before.

Two frames a bracket short of the third are Jim's own culling: the camera numbers skip there [inference: from the file names].

## Observed

Run of 2026-12-26, build 13d3bbf, Lightroom 16.1, catalog `LrC-AVG-Checks-16`: **WORKED, put back YES** [handle: `%TEMP%\LrC-AVG\audit-check\run-2026-12-27T04-01-59-643Z\audit_check.json`]. The shutter speeds' rounding (0.1 for Lightroom's 0.10000000657709) came after that build.

| Question | Seen |
|---|---|
| Brackets | 80181, 80180, 80182 at 0, 3 and 5.9 stops; 80224, 80223, 80225 at 0, 3.1 and 7 stops with `80223-HDR.dng`; nothing to review. The burst 0052-0054 the only group. 10 photos in 17.7 s |
| Exposure settings | shutter speed, aperture, ISO and bias as numbers; bias -3, 0, 3 |
| A preset's empty (`""`) fields | **cleared**: the photo's info URL and usage terms were emptied by "AVG check", as the dry run showed |
| A field not in the file | left alone |
| Listed without a restart | **no**; after a restart of Lightroom, both were listed with their fields |
| All 15 text fields, with `é` and quotes | written and read back |
| The preset with only the city | changed the city and nothing else |
| A name in use | refused, no file changed |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Go, by the rule proposed in "Purpose" (WORKED, put back YES); the merge is Jim's.

## Consequences / open questions

- A preset made by hand can empty fields its maker did not mean to touch: the listing and the dry run show them as `""`, and `lr_create_metadata_preset` never writes an empty field.
- Not tried in Lightroom: brackets from another make of camera or with no noted bias, a preset name with other than plain letters (its file is then named by its id), a text with a line break, presets stored with the catalog, and the engine run by Claude Desktop (the file is written by the plugin, so the engine's own folder access does not matter [inference]).
