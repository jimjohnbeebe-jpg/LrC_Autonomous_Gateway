---
report: EXPORTS-401
phase: "11"
status: ready for the test session
authored_by: "Claude Code (Opus 5.6), 2026-12-28: purpose, harness, pre-run findings. Observed: run 1 stopped in its set-up."
date: 2026-12-28
---

# The check of exported files (issue #401, last part)

## Purpose

`lr_audit_exports` measures the exported files of a shoot and lists those that stand out from the others of their scene. Each comes with Develop values that should bring it back. It writes nothing: the values go through the dry run of `lr_set_develop_settings`, where the user agrees to them.

**Go rule** (proposed [inference]): **go** when the four copies made odd on purpose are found and no other, none stands out after the proposed values are written, and Jim agrees with most of the files it names in a real shoot. **No-go** when the proposed values make a photo worse.

## How it works

- **The scenes** are those of `lr_segment_scenes`.
- **The file of a photo** is its newest one in the export records (issue #346). A file whose name a later export gave to another photo is counted as `replaced`, not measured.
- **What is measured**, at 1024 px in sRGB: mean lightness, the colour of the greys, the share of blown and of crushed pixels.
- **Odd** means further from the scene's median than a least step, and further than 3 times the scene's own spread. In a scene whose light drifts, the median is that of the 11 files around it in time. Under 5 files, a scene is not judged.
- **The proposed values** go to the median: exposure by the ratio of light, white balance in mired and Tint, or a step of 30 on Highlights or Shadows. White balance is proposed for raw photos only.
- **No values** are given when the photo's settings are not those it was exported with (the record keeps a fingerprint of them), or the file is no longer the one exported. Otherwise a second check of old files would correct a photo twice.

All limits are [inference]: 8 L*, 4 in a* or b*, 1 % blown, 3 % crushed [handle: `engine\src\mcp\export-odd.ts` `LEAST`]. The method is our own; nothing was taken from the project the issue names.

## Harness

| Command | Asks | What it does |
|---|---|---|
| `npm run parity:auto` (`exports-401`) | nothing | Imports one raw, makes 10 copies, four of them one stop brighter, one stop darker, warmer and more magenta. Exports all, checks them, writes the proposed values, exports the four again and checks again. Removes the photos |
| `npm run parity:session` (`exports-401`) | 2 or 3 questions | Exports a shoot Jim selects into the check's own folder and opens the sheet of odd files |

## Pre-run findings (Claude Code)

- On drawn files the bright, the dark and the warm one are found, nothing else, and the proposed values go the right way [handle: `engine\tests\audit-exports.test.ts`, `engine\tests\export-odd.test.ts`].
- A drawn 45-megapixel JPEG was read and reduced to 1024 px in 0.22 s in the cloud container [handle: Claude Code, 2026-12-28, `sharp(big).resize(1024, 1024, { fit: "inside" }).raw()` on an 8256 x 5504 JPEG printed `45MP 221.7`]. Real files and Jim's disk are not measured.
- How close the values land in Lightroom is [unverified]: its tone curve and profile lie between the sliders and the file. The automatic check records it as `fix_accuracy`.
- That Tint counts 3000 per unit of Duv is [unverified] [handle for where it is used: `engine\src\metrics\light-shift.ts`].

## Steps for Jim

1. Run `npm run parity:session`. For this check it asks you to select 30 to 200 edited photos of one shoot in Library, then exports small copies and opens the sheet.
2. Answer its questions with y or n: do the numbered files look different from the one beside them, and do the words above them fit?

Claude Code runs the automatic check.

## If something goes wrong

- If the sheet does not open, it is in the run's folder, whose path the last line shows. Claude Code reads it from there.
- If it says that no file stands out, answer whether the photos look even to you: that is a result too.

## Observed

**Run 1, 2026-12-28: FAILED in the check's own set-up**, with "temperature must be a finite number, got number", so nothing about the tool was measured [reported by the thread that runs the checks on Jim's PC; the run file was not read here]. The likely cause [inference]: the check read the temperature of a raw it had just imported, and Lightroom leaves it out then [handle: `DEVELOP-309.md` "Run 1"].

Changed for run 2:

- The check opens the raw in Develop and makes one small change first (`openedSettings`). If Lightroom still gives no temperature, it starts from 5200 K and Tint 10. The finding `start` records what Lightroom gave.
- The tool had a gap of the same kind. Such a photo got "white balance" as work by hand, with no reason; now the reason is given. And a temperature that Lightroom adds later, while the white balance is As Shot, no longer counts as an edit since the export [handle: `engine\tests\audit-exports.test.ts`, "a raw Lightroom gives no temperature for"]. Whether other settings change by themselves then, as FilterList and Look did in `REGION-COLOR-420.md` run 1, and so stop a proposal, is [unverified].
- Not noticed by the fingerprint: a temperature that another program writes while Lightroom keeps As Shot.

| Copy | Off by | Proposed value off by |
|---|---|---|
| One stop brighter | +1 EV | |
| One stop darker | -1 EV | |
| Warmer | 45 mired | |
| More magenta | 30 Tint | |

## Verdict

Jim's.
