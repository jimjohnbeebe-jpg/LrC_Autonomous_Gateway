---
report: EXPORT-PRESETS-351
phase: "11"
status: not run yet
authored_by: "Claude Code (Sonnet 5.6): purpose, harness, pre-run findings, 2026-12-26."
date: 2026-12-26
---

# Exporting with a saved export preset (#351)

## Purpose

1. Do the files `lr_export_photos` writes with `preset` hold what the preset says: name, pixel size, colour space, bit depth, output sharpening, metadata, location?
2. Are they the same as Lightroom's own export with that preset (the issue's acceptance line)?
3. Is a watermark drawn when its id is sent from a plug-in's export (the issue's open question)?

PHASES.md has no rule for an issue check; proposed [inference]: **go** when the run says WORKED and Jim's two files show no difference he did not expect.

## Harness

`npm run export-preset:check -- --fixtures <folder>` (`engine\src\devtools\export-preset-check.ts`; photos and result file in `export-preset-check-cli.ts`), in a catalog marked by `npm run catalog:throwaway`. It copies `20260907-_OZ80093.NEF` twice, imports the copies and leaves them. It writes its own presets into its result folder, which the engine reads as the preset folder for this run. It asks nothing. Results: `%TEMP%\LrC-AVG\export-preset-check\<time>\export_preset_check.json`.

| Step | Expected |
|---|---|
| The loaded plugin takes a preset's settings | else nothing more runs |
| Custom text, sequence number from 7, image number and total, capital extension, two photos | `AVG-007-1of2.JPG`, `AVG-008-2of2.JPG` |
| Megapixels 1 at 300 per inch; short edge 400; long edge with width 100 and height 500 | the size, the density; the long edge 500 |
| sRGB, Adobe RGB, ProPhoto RGB | each file's ICC profile name |
| TIFF 16 bit ZIP and none, PNG 16 bit | 16 bit; the ZIP file smaller |
| Sharpening on against off; a 40 KB limit | pixels differ; at most 40 KB |
| A copyright written to the copy, then the built-in watermark against none | more than 50 of the 800 x 800 compared places differ by over 32 of 255 [inference: the figures] |
| Metadata all against copyright only | the camera named, then not |
| A preset that keeps the location, then with `remove_location: false` | left out, then kept |
| A preset with its own folder, no `folder` given | the file there |

### Steps for Jim

For question 2, after the run says WORKED:

1. In Lightroom, select one of the two `AVGEP-` photos.
2. File > Export With Preset > User Presets > the preset you use to deliver.
3. In PowerShell, from the repo root:
   ```powershell
   explorer "$env:TEMP\LrC-AVG\export-preset-check"
   ```
4. Tell Claude Code the preset's name and the folder Lightroom wrote into, then say "done". Claude Code exports the same photo with `lr_export_photos` and that preset and compares the two files.

## Pre-run findings

- Keys, types and values are those of the SDK Guide's export settings properties (Lightroom Classic SDK 16.1, chapter 3). The guide prints the TIFF compression key as `LRtiff_compressionMethod`; `LR_tiff_compressionMethod` is sent, after the name Lightroom's preset files use [inference].
- Not in the guide, so not sent and named in `not_applied`: person info removal (`removeFaceMetadata`), the percentage resize (`size_percentage`), the colour space `DisplayP3`, which one of Jim's preset files holds [handle: `%APPDATA%\Adobe\Lightroom\Export Presets`, read 2026-12-26].
- Each photo is exported in a session of its own, so the engine raises `LR_initialSequenceNumber` by the photo's place (`done_before` counting the earlier calls') and writes the image number and total into the template [handle: `engine\tests\export-preset-apply.test.ts`].
- Files read on disk only; nothing was exported before the run.

## Observed

not run yet

## Numbers

not run yet

## Verdict

not run yet
