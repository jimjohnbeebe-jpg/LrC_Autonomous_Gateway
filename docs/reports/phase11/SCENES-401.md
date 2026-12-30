---
report: SCENES-401
phase: "11"
status: "automatic check WORKED on 2026-12-28; Jim's part and verdict open"
authored_by: "Claude Code (Opus 5.6), 2026-12-28: purpose, harness, pre-run findings. Observed: the automatic check."
date: 2026-12-28
---

# Scenes (issue #401, first part) and larger batches (issue #369)

## Purpose

1. **Scenes.** `lr_segment_scenes` cuts a shoot of up to 5,000 photos where its light changes, names the photo to edit first in each scene, and shows one sheet with a row per scene. It writes nothing.
2. **Larger batches.** `lr_search_photos` takes up to 500 file names (100 before). `lr_export_metadata` writes up to 5,000 photos into one file over several calls (500 before), and takes a collection, a folder or days.

The other parts of #401 are the sync of each scene with the light ramp and the check of exported files ([EXPORTS-401.md](EXPORTS-401.md)). The command line version (`lrc-avg scene`) that the issue asks for is not planned here.

**Go rule** (proposed [inference]): **go** when the drawn shoot is cut into its five parts, no ping fails during the long calls, and Jim would split his own shoot in about the same places. **No-go** when 500 photos would take over 5 minutes, reckoned from the time per photo, or the bridge stops answering.

## How a shoot is cut

- **By the exposure settings first.** They say how bright the scene was, whether the camera or the photographer set them. Exposure compensation is taken out.
- **A pause** of over 3 minutes starts a scene when the light after it is another; an hour always does.
- **Without a pause**, 5 frames before a place are held against 5 after it, by their medians. One odd frame or a slow sunset splits nothing.
- **Photos the user picked as one scene** stay together with `one_scene`, whatever their light.
- **The key photo** is the user's flagged or best starred one, else the most typical one of the sharper half. Sharpness is that of the three sharpest of 36 tiles, each held against its own contrast, so that a portrait against a soft background counts as sharp and a dark photo is not called blurred [handle: `engine\src\metrics\sharp-parts.ts`]. The figures are [inference].
- **Bracket frames** are one moment. Frames 1.5 EV or more off the metered exposure, nearly black ones and nearly white ones do not tell the colour or lightness of the light. A side needs these from at least half its frames, or only the exposure settings are compared.
- **Several key photos.** A scene that holds clearly different kinds of picture gets one for each, three at most, and the user picks. A kind is at least 3 photos and 15 % of the scene that are laid out alike [inference: the figures]. Not when the user flagged or starred a photo, nor when the light drifts.
- **The picture refines this:** its lightness when the exposure did not change, and the colour of its greys. The greys are the least colourful third of the midtones, so a red dress does not count as warm light.

All limits are [inference]: 2 stops, 25 L*, 10 in a*b*, 3 and 60 minutes [handle: `engine\src\mcp\scenes.ts` `STEP`, `DEFAULT_GAP_MINUTES`, `LONG_PAUSE_MINUTES`]. They were chosen on made-up shoots. The method is our own; nothing was taken from the project the issue names.

## Harness

| Command | Asks | What it does |
|---|---|---|
| `npm run parity:auto` (`scenes-401`) | nothing | Draws 150 small JPEGs of a shoot with five known parts, imports them, cuts them, looks up their names and exports their metadata, with a ping every second. Removes them again |
| `npm run parity:session` (`scenes-401`) | 3 questions | Cuts a shoot Jim selects and opens the sheet |
| `npm run perf:check -- --batches` | nothing | 100, 1,000 and 5,000 file names and the metadata of 500 and 3,000 photos, with a ping every second. It only reads, so it can run on the large catalog |

The automatic check first drew 500 photos and never got past its own import: a call stops after about 30 s, and each JPEG took about 1.25 s, so 25 of 50 came in [unverified: reported by the project's test session, 2026-12-28; its run files are not in the repo]. It now goes on where a call stopped, and draws 150, about 3 minutes of import [inference: 150 x 1.25 s]. Its calls are cut short at 2 s, those for the metadata at 0.2 s, so that stopping and going on is still tested. The times for 500 photos and more come from `perf:check -- --batches`.

## Pre-run findings (Claude Code)

- The drawn shoot is cut into its five parts when its settings and pictures are given to the same code without Lightroom [handle: `engine\tests\drawn-shoot.test.ts`].
- 5,000 made-up photos are cut in under 3 s, without Lightroom [handle: `engine\tests\scenes.test.ts` "cuts 5,000 photos in under 3 s"].
- One `get_metadata` took 65 ms at the median [handle: `PERF.md`, run of 2026-10-29]. So 500 photos take about 33 s and 3,000 about 3.3 minutes [inference]: more than one call, hence the file that grows.
- Names stay at 500 because of the answer, not of Lightroom: a name and its uuid are about 60 characters, so 5,000 would be about 300,000 [inference]. Each search takes 100 names, the number that worked before [handle: `LIBRARY-309.md`].
- How long Lightroom takes for a cached preview, and that it answers with one for photos never opened, is [unverified]. After 8 photos in a row without one, the tool asks for some of the next photos only, 10 to 200 apart, and reads the ones in between where it finds previews again [handle: `engine\tests\segment-scenes.test.ts`].

## Steps for Jim

1. Run `npm run parity:session`. For this check it asks you to select the photos of one real shoot in Library, then opens the sheet.
2. Answer its questions with y or n: is the shoot split where you would split it, and is each KEY photo a good one to edit first?

Claude Code runs the other two commands.

## If something goes wrong

- If the sheet does not open, it is in the run's folder, whose path the last line shows. Claude Code reads it from there.
- If it says `TOO_MANY_PHOTOS`, select fewer than 5,000 photos and run it again.

## Observed

2026-12-28, Lightroom Classic 16.1, the automatic check: WORKED on 980bd7d and again on ab57d06 [reported from the run on Jim's PC by the parity lead thread; the result file `%TEMP%\LrC-AVG\parity\auto\run-2026-12-28T18-09-40-430Z\results.json` was not opened here], and run-2026-12-28T18-22-47-989Z. Jim's part (`scenes-401` of `npm run parity:session`) is not run yet.

| What | Asked | Time | Calls | Longest ping |
|---|---|---|---|---|
| File names | 100 | | | |
| File names | 1,000 | | | |
| File names | 5,000 | | | |
| Metadata | 500 | | | |
| Metadata | 3,000 | | | |
| Scenes | 150 | | | |

2026-12-29 (1ba7527), Jim's part, 50 photos of a real shoot: 5 scenes, of 6, 4, 17, 16 and 7 photos. Jim answered y to the cuts and y to the key photos [reported from the session on Jim's PC by the parity lead thread; the run file was not read here]. One key photo was a blurred close-up in that thread's view. Until then, sharpness was one of five things weighed against each other, so a very typical blurred photo could win. Now the less sharp half is passed over first. On seven public test photos at 320 px, a blur of 0.7 px brought the figure down to a fifth or a quarter, and one of 1.2 px to a twentieth or less; making them darker (x 0.4) left between a half and nearly all of it [handle: Claude Code, 2026-12-29, a script in the cloud container over `sharpestParts` on test photos of https://github.com/lovell/sharp/tree/main/test/fixtures and `docs\reports\phase8.5\ai-vegetation\photo_crop*.jpg`, not kept]. On that shoot it did not help: the cut was the same, and so was that key photo. The soft close-up has a sharply woven sofa in it, and its figure is as high as that of the portraits [reported from Jim's PC by the parity lead thread, 2026-12-29, de6d8ac]. So a scene with clearly different kinds of picture now names a key photo for each (`other_key_photos`), at least 3 photos and 15 % of the scene each [inference: the figures], and the user picks. That on that shoot is [unverified].

2026-12-29, the automatic check on the code of e4d9cd7: FAILED in one point [reported from the run on Jim's PC by the parity lead thread, run-2026-12-29T05-05-19-897Z, local merge 65102d05; the run file was not read here]. "The metadata of 150 photos goes into one file" expects a call to stop and the next to go on. All 150 were written in one call of 1.03 s, under the check's own limit of 2 s. The check was wrong, not the tool: that step now has a limit of 0.2 s. Each call writes at least one photo, so it cannot stand still [handle: `engine\src\mcp\tools-metadata.ts` `readMetadata`, the deadline counts from the second photo on]. The corrected check is not run yet.

2026-12-30 (d7387d9), QA of release 1.11.0 on Jim's PC, ten sunrise photos in one folder, with the prompts of the evening script in Claude Code: three scenes, sensibly split [reported from the run on the PC; the logs were not read here]. Two weaknesses:

1. **Too bright.** The shift from shutter, aperture and ISO gave three of four photos +1.06 EV, though the light itself had changed: mean luma 126, 127 and 167 against 75 in the edited photo. Claude warned before writing, measured, and corrected them on a yes: 75, 79, 83, 85, 92. Now a photo taken a minute or more from the edited one is rendered once with its shift, and what the shift overdid is taken back (`engine/src/sync/hold-back.ts`; `shift_held_back`) [handle: `engine/tests/sync-scenes.test.ts` "takes the shift back"]. In Lightroom, on 807050c, the same four photos came to 79, 80, 81 and 114 without a correction, in 7.0 s; within one minute of the edited photo the shift stayed [reported from the run on the PC].
2. **A blank cell.** The photo just edited was missing on the sheet, because Lightroom keeps no cached preview right after an edit. Up to six such photos of a sheet are now rendered, the key photos first [handle: `engine/tests/segment-scenes.test.ts` "renders the photo without a preview"]. In Lightroom, on 807050c, the photo was there, but the rendered picture was larger than the previews and made the sheet twice as tall; it is scaled to their size since, seen so on 5a48366 [reported from the run on the PC].

## Verdict

Jim's.
