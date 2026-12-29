---
report: EXPORTS-401
phase: "11"
status: "automatic check WORKED on 2026-12-28; Jim's part and verdict open"
authored_by: "Claude Code (Opus 5.6), 2026-12-28: purpose, harness, pre-run findings. Observed: run 1 stopped in its set-up, run 2 failed on two measurements, run 3 on the white balance, run 4 worked."
date: 2026-12-28
---

# The check of exported files (issue #401, last part)

## Purpose

`lr_audit_exports` measures the exported files of a shoot and lists those that stand out from the others of their scene. Each comes with Develop values that should bring it back. It writes nothing: the values go through the dry run of `lr_set_develop_settings`, where the user agrees to them.

**Go rule** (proposed [inference]): **go** when the four copies made odd on purpose are found and no other, none stands out after the proposed values are written, and Jim agrees with most of the files it names in a real shoot. **No-go** when the proposed values make a photo worse.

## How it works

- **The scenes** are those of `lr_segment_scenes`.
- **The file of a photo** is its newest one in the export records (issue #346). A file whose name a later export gave to another photo is counted as `replaced`, not measured.
- **What is measured**, at 1024 px in sRGB: mean lightness, how warm and how green its midtones are, the share of blown and of crushed pixels.
- **Odd** means further from the scene's median than a least step, and further than 3 times the scene's own spread. In a scene whose light drifts, the median is that of the 11 files around it in time. Under 5 files, a scene is not judged.
- **Warmth and tint** are held as five levels, the values that 20, 35, 50, 65 and 80 % of the midtones lie under. Only what all five share counts, because light of another colour moves the whole picture and a red dress moves a part of it.
- **The proposed values** go to the median: exposure by how fast Lightroom moves each lightness (below, run 2), white balance in mired and Tint, or a step of 30 on Highlights or Shadows. White balance is proposed for raw photos only.
- **No values** are given when the photo's settings are not those it was exported with (the record keeps a fingerprint of them), or the file is no longer the one exported. Otherwise a second check of old files would correct a photo twice.

All limits are [inference]: 8 L*, 12 mired, 12 Tint, 1 % blown, 3 % crushed [handle: `engine\src\mcp\export-odd.ts` `LEAST`]. The method is our own; nothing was taken from the project the issue names.

## Harness

| Command | Asks | What it does |
|---|---|---|
| `npm run parity:auto` (`exports-401`) | nothing | Imports one raw, makes 10 copies, four of them one stop brighter, one stop darker, warmer and more magenta. Exports all, checks them, writes the proposed values, exports the four again and checks again. Removes the photos |
| `npm run parity:session` (`exports-401`) | 2 or 3 questions | Exports a shoot Jim selects into the check's own folder and opens the sheet of odd files |

## Pre-run findings (Claude Code)

- On drawn files the bright, the dark and the warm one are found, nothing else, and the proposed values go the right way [handle: `engine\tests\audit-exports.test.ts`, `engine\tests\export-odd.test.ts`].
- A drawn 45-megapixel JPEG was read and reduced to 1024 px in 0.22 s in the cloud container [handle: Claude Code, 2026-12-28, `sharp(big).resize(1024, 1024, { fit: "inside" }).raw()` on an 8256 x 5504 JPEG printed `45MP 221.7`]. Real files and Jim's disk are not measured.
- How close the values land in Lightroom is [unverified]: its tone curve and profile lie between the sliders and the file. The automatic check records it as `fix_accuracy`.
- A quarter of the picture in another colour can still look like another light [handle: Claude Code, 2026-12-28, a drawn red area over 25 % of a drawn scene read as 26 mired warmer]. The user looks at the sheet before anything is written.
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

**Run 2, 2026-12-28 (980bd7d): FAILED** [reported by the thread that runs the checks on Jim's PC, run-2026-12-28T18-00-26-764Z; the run file was not read here]. The start was exposure 0, 4600 K, Tint 12.

| Copy | Off by | Found | Proposed value off by |
|---|---|---|---|
| One stop brighter | +1 EV | yes | -0.2 EV |
| One stop darker | -1 EV | yes | +0.55 EV; exported again, it was too bright: L* 55.5 where its scene has 44.6 |
| Warmer | 45 mired | no | |
| More magenta | 30 Tint | yes, also as WB-COOL | +2 Tint, -2.34 mired |

Two causes, both in the measuring:

1. **The warmer copy.** The colour of the light was read from the least colourful third of the midtones. In a warmer picture, other pixels are the least colourful: the ones that were bluish. So the reading hardly moved [inference from the method]. It is now read from levels of all midtones. With 45 mired of warmth calculated into six photographs, the smallest shift of the five levels was 28 to 42 mired, and the median 36 to 43 [handle: Claude Code, 2026-12-28, a script in the cloud container on `docs\reports\phase8.5\ai-vegetation\photo_crop*.jpg` and four test photos of https://github.com/lovell/sharp/tree/main/test/fixtures, not kept].
2. **The exposure.** The estimate took one EV as twice the light in the file. Lightroom's tone curve is steeper than that in the dark tones and flatter in the light ones. Six photos measured in Phase 3 give the figures: one EV moves L* 8 by 12, L* 50 by 21 and L* 86 by 14 [handle: `docs\reports\phase3\P3\p3_check_2026-09-27T14-00-37-507Z.json` `fixtures[*].session_b.probe`, the levels before and after +0.5 EV; `engine\src\metrics\light-shift.ts` `RISE`]. With them, this photo's Phase 3 levels give L* 45.6, 27.1 and 64.8 at 0, -1 and +1 EV; run 2 had 44.6 and, worked back from its proposals, about 26.4 and 64.0 [inference].

WB-COOL beside WB-MAG was a third fault: a* and b* are not the directions of Lightroom's two sliders, and a pure Tint change moves both. The words now follow the sliders' own directions.

The check asks for the same as before. It now also records the figures of every file, as `measured`. The scenes tool still reads colour from the least colourful pixels, so it sees less of a change of light than there is; its Lightroom check worked, and it was left as it is.

**Run 3, 2026-12-28 (ab57d06): FAILED in its last step** [reported by the thread that runs the checks on Jim's PC, run-2026-12-28T18-19-32-431Z; the run file was not read here]. All four odd files were found, each only for its own reason, and the exposure was right.

| Copy | Off by | Found | Proposed value off by |
|---|---|---|---|
| One stop brighter, one stop darker | 1 EV | yes | 0 and -0.05 EV |
| Warmer | 45 mired | yes | +9.88 mired, -19 Tint |
| More magenta | 30 Tint | yes | -11.21 mired, -10 Tint |

Levels at 20, 35, 50, 65 and 80 %, as `measured` gave them:

| File | Warm (mired) | Green (Tint) |
|---|---|---|
| Plain | -37.5, 34.6, 42.4, 52.2, 64.3 | -38.7, -19.5, -13.4, -7.9, 3.6 |
| Warmer | 6.1, 90.4, 98.4, 108.9, 123.7 | -64.6, -40.5, -32.6, -26.6, -2.4 |
| More magenta | -48.8, 21.6, 31.1, 41.9, 54.4 | -82.9, -61.8, -54.6, -48.7, -40.5 |

The estimate took the two sliders as independent, and one step of a slider as one step in the file. Both are wrong: 45 mired moved the middle by 56 and also by -19.2 in green; 30 Tint moved it by -41.2 and also by -11.3 in warmth.

**What the new estimate rests on** (`engine\src\metrics\white-balance.ts`):

- **The directions** are calculated, not fitted: a raw is rendered so that the light named by Temp and Tint comes out white, with the Bradford adaptation. That Lightroom works this way is [inference]. For this photo it gives 53 and -11.6 for the warmer copy and -36.4 and -14.2 for the magenta one, where 56, -19.2, -41.2 and -11.3 were measured.
- **The strength**, 1.2, is a compromise. A file moves further than the light does, by a factor that differs per photo. In 24 changes of Temp of raw photos in the logs of Phases 3 to 8, with no colour grading or HSL change among them, the middle factor was 1.05, and 17 of the 24 lay between 0.8 and 1.4. Most of them changed Vibrance or other sliders too [handle: Claude Code, 2026-12-28, a script over every pass with `settings_before`, `settings_after` and `channel_mean` in `docs\reports\**\*.json`, not kept]. This photo has about 1.3.
- With both, run 3's own levels give proposals that are off by about 4 mired and 4 Tint for each copy [handle: `engine\tests\export-odd.test.ts`, "goes back to where the sliders were"]. That is this same photo again, not a proof for others. On a photo with a factor of 1.0, about 17 % of the cast would stay; at 1.45, it would go about 20 % too far [inference]. The tool calls the values estimates and asks for a second check.

**Run 4, 2026-12-28 (ab341fa): WORKED** [reported from the run on Jim's PC by the parity lead thread, run-2026-12-28T18-40-59-603Z; the run file was not read here]. All four odd files were found, each only for its own reason; exported again with the proposed values, none stood out. One raw and its copies: other light and other cameras are not covered.

| Copy | Off by | Proposed value off by |
|---|---|---|
| One stop brighter | +1 EV | -0.05 EV |
| One stop darker | -1 EV | 0 |
| Warmer | 45 mired | +4.83 mired, -4 Tint |
| More magenta | 30 Tint | +4.83 mired, -5 Tint |

## Verdict

Jim's.
