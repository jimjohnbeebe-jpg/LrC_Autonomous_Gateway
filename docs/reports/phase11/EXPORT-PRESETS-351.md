---
report: EXPORT-PRESETS-351
phase: "11"
status: run twice, run 2 WORKED; one export compared with Lightroom's own, identical; Jim: go
authored_by: "Claude Code (Sonnet 5.6): purpose, harness, pre-run findings, 2026-12-26. Claude Code (Opus 5.6): runs, Observed, Numbers, 2026-12-27."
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
| Sharpening on against off; a 120 KB limit (run 1: 40 KB) | pixels differ; at most 120 KB |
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
- Not in the guide, so not sent and named in `not_applied`: person info removal (`removeFaceMetadata`), the percentage resize (`size_percentage`), and, until the comparison below, the colour space `DisplayP3`, which one of Jim's preset files holds [handle: `%APPDATA%\Adobe\Lightroom\Export Presets`, read 2026-12-26].
- Each photo is exported in a session of its own, so the engine raises `LR_initialSequenceNumber` by the photo's place (`done_before` counting the earlier calls') and writes the image number and total into the template [handle: `engine\tests\export-preset-apply.test.ts`].
- Files read on disk only; nothing was exported before the run.

## Observed

Lightroom Classic 16.1, throwaway catalog, 2026-12-27, both runs started and read by Claude Code. Every figure was measured in the files; nobody looked at them.

- **Run 1: 9 of 10 steps as expected.** The 40 KB limit was not kept: Lightroom wrote a larger file [handle: `EXPORT-PRESETS-351\run1_export_preset_check.json`].
- **Why:** a limit is a target. At an 800 px long edge, limits of 200, 120 and 90 KB were kept, and at 70, 40 and 15 KB the file stayed at 85.9 KB [handle: `EXPORT-PRESETS-351\limit_probe.json`]. The check's expectation was wrong; it now asks for 120 KB, and the tool calls the limit a target.
- **Run 2: WORKED, 10 of 10** [handle: `EXPORT-PRESETS-351\run2_export_preset_check.json`].
- **Question 3, the watermark: yes, drawn** from a plug-in's export, for the built-in copyright watermark. A watermark Jim made in Lightroom's editor was not tried.
- **Question 2, the same file as Lightroom's own export: yes**, for one photo and one preset. Jim exported an unedited `AVGEP-` raw with their preset "PNG Preset" (PNG, 16 bit, Display P3, 1 megapixel, screen sharpening level 3, custom name) [stated: Jim, 2026-12-27]; `lr_export_photos` made the same export. Name, size, density, colour profile and metadata (apart from times and ids) are the same, and none of the 2996352 pixel values differ [handle: `EXPORT-PRESETS-351\compare_with_lightroom.json`].
- **`DisplayP3` works from a plug-in's export**, though the SDK Guide does not list it: the file holds the Display P3 profile [same handle]. It is now passed on; before, the export would have been sRGB.
- Not compared: a JPEG or TIFF, an edited photo, a photo with tagged people, a watermark Jim made.

## Numbers

From run 2.

| Setting | File |
|---|---|
| Custom text, sequence from 7, image and total | `AVG-007-1of2.JPG`, `AVG-008-2of2.JPG` |
| 1 megapixel, 300 per inch | 1224 x 816, 300 |
| Short edge 400 | 600 x 400 |
| Long edge, width 100 and height 500 | 500 x 333 |
| Colour space | sRGB IEC61966-2.1, Adobe RGB (1998), ProPhoto RGB |
| 16 bit TIFF, ZIP and none | 584978 and 678628 bytes |
| Output sharpening | mean difference 5.82 of 255 |
| Limit 120 KB | 117861 bytes |
| Watermark | 2866 places differ (more than 50 asked) |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Jim's. Proposed [inference]: **go** if the two files show no difference Jim did not expect.
