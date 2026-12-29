---
report: SYNC-SCENES-401
phase: "11"
status: "automatic check WORKED on 2026-12-28; Jim's part and verdict open"
authored_by: "Claude Code (Opus 5.6), 2026-12-28: purpose, harness, pre-run findings. Observed: the automatic check."
date: 2026-12-28
---

# Sync each scene, and the light ramp (issue #401, second part)

## Purpose

1. **Copy.** After `lr_segment_scenes`, `lr_sync_scenes` gives the rest of each scene the look of its one edited photo.
2. **Light ramp.** Where the light goes one way, as at sunset, the first and the last photo are edited, and those between go smoothly from one look to the other.

**Go rule** (proposed [inference]): **go** when the drawn shoot is written as planned, no edited photo is overwritten unasked, and Jim calls his sunset smooth. **No-go** when a photo the plan leaves alone is changed.

Still open in #401: the check of exported files, after #346. The command line version that the issue asks for is not planned here.

## What was built

- **Two calls.** With `scene_id` it plans and writes nothing. With `plan_id` it writes, as `lr_sync_series` does: a snapshot on each photo first, one History step, read back. It stops after about 30 seconds and goes on with the next call.
- **The plan is a file** in the log folder (`scene-sync\<plan_id>.json`), so a sync goes on after a restart. Each photo has two lines in a second file: one before it is written, one once Lightroom answered.
- **Between two calls the user goes first.** A photo edited or rejected after the plan is left alone and listed (`EDITED_SINCE`, `REJECTED_SINCE`), unless the plan was told to take those. A photo that was tried before is tried again only when its settings are what that attempt found or left, and it keeps its first snapshot [handle: `engine\tests\sync-scenes.test.ts` "between two calls"].
- **Photos the user picked** are one scene with `one_scene`, however they were cut, so two of them can be the ends of a ramp over all the others.
- **Left alone:** photos that already have Develop edits, and rejected ones, as they are at the time of the plan. A photo locked against AI edits is refused by the plugin and listed.
- **Exposure in one light:** a frame the camera let more light into is turned down by as much, from shutter, aperture and ISO. Nothing is rendered. Beyond 1.5 EV [inference: the figure] it is another picture, a flash or a bracket: it gets the look without a shift and is listed.
- **Exposure in a ramp:** the camera's steps are held against their own smooth course, and each photo gets the difference. A photo's place between the two looks is half its capture time, half how far the light has gone [inference: the shares].
- **Between two looks** a number goes in a straight line, a raw white balance in reciprocal megakelvin, a colour wheel's hue the short way round. A profile or a switch that differs changes once, half way; the plan names it.
- An edited photo that is changed after the plan stops the writing (`SOURCE_CHANGED`).

The method is our own; nothing was taken from the project the issue names.

## Harness

| Command | Asks | What it does |
|---|---|---|
| `npm run parity:auto` (`sync-scenes-401`) | nothing | Draws and imports 60 small JPEGs, edits four, plans, writes, reads back, and removes the photos |
| `npm run parity:session` (`sync-scenes-401`) | 4 questions | Blends a sunset Jim selects, opens a sheet, and puts the photos between back |

## Pre-run findings (Claude Code)

- In the simulated Lightroom each photo is written once over several calls and an engine restart [handle: `engine\tests\sync-scenes.test.ts` "goes on after a restart where it stopped…"].
- On a made-up sunset of four stops in 41 frames, whose camera follows in thirds, the brightness changes by under 0.12 EV more or less than the light between neighbours [handle: `engine\tests\scene-ramp.test.ts` "goes one way through a sunset…"]. That is arithmetic, not a picture.
- That the plan finds the edited photos by their capture day in Lightroom is [unverified] until the first command ran.
- The time per photo is [unverified]; the command records it as `sync_scenes`.

## Steps for Jim

1. Run `npm run parity:session`. For this check, select 5 to 20 photos of one sunset in Library.
2. In Develop, edit the two photos it names.
3. Look at the sheet it opens and answer its questions with y or n.

Claude Code runs the other command.

## If something goes wrong

- If it says SKIPPED, the selection holds fewer than 5 photos: select more and run it again.
- If a photo is not put back, its snapshot "AVG pre-sync …" in Develop > Snapshots holds it as it was.

## Observed

2026-12-28, Lightroom Classic 16.1, the automatic check: WORKED on 980bd7d and again on ab57d06 [reported from the run on Jim's PC by the parity lead thread; the result file `%TEMP%\LrC-AVG\parity\auto\run-2026-12-28T18-14-42-322Z\results.json` was not opened here], and run-2026-12-28T18-28-04-179Z.

2026-12-29 (1ba7527), Jim's part, a sunset of 20 photos within 25 minutes: SKIPPED, "the first scene of the selection has 3 photos" [reported from the session on Jim's PC by the parity lead thread]. The check cut the selection, with a gap of 60 minutes and as few scenes as could be asked for, and the light still split it. The colour of the greys alone cut it: the sunset is made of exposure brackets, and nearly white +3 EV frames stood beside nearly black ones [reported by the same thread, from the figures of the 20 photos]. Such frames no longer tell the colour of the light, and the check now asks for `one_scene`. Replayed on those figures, a gap of 60 minutes and `few` give one scene; `normal` still gives two [handle: Claude Code, 2026-12-29, `node sim.mjs` in the cloud container, not kept]. On the real photos, `one_scene` and `few` with 60 minutes both give one scene [reported from Jim's PC by the parity lead thread, 2026-12-29, de6d8ac]. The blend itself has not been looked at on a real sunset.

2026-12-29, the automatic check on the code of e4d9cd7: WORKED in 91.3 s [reported from the run on Jim's PC by the parity lead thread, run-2026-12-29T05-05-19-897Z, local merge 65102d05; the run file was not read here].

## Verdict

Jim's.
