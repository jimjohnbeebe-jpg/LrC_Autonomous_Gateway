---
report: MASK-XRAY-400
phase: "11"
status: template
authored_by: "Claude (project thread \"Build parity masks and AI tools\"), 2026-12-28: purpose, harness, pre-run findings"
date: 2026-12-28
---

# A mask's real shape, and its edge (issue #400)

## Purpose

Does `lr_inspect_mask` show in Lightroom the shape the mask really has, feather and AI masks included, does its edge check name a halo or a spill that is there, and is the photo left as it was, without a copy in the catalog?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected and Jim sees the same shape as Lightroom's overlay. If only the edge check is wrong, the X-ray still ships and the edge check is taken out.

## Harness

`npm run maskxray:check -- --fixtures <folder>` (`engine\src\devtools\maskxray-check-cli.ts`, on `photo-check.ts`). Lightroom Classic 15.0 or later, open on a catalog marked by `catalog:throwaway`, Claude Desktop quit. It imports a copy of one raw, leaves it in the catalog with its five masks and asks nothing. Steps:

1. Five masks in one kept session: a linear one, two radial ones (feather 0 and 50), a brush and a sky.
2. The linear mask: nothing above its start, half midway, full below its end, and as strong all along a row, without a patch anywhere (`engine\src\devtools\matte-evenness.ts`: at most 0.1 % of the picture may differ by more than 0.12 from the middle strength of its row).
3. The radial mask with a hard edge: each side of its box. The one with feather 50: no patch either, each place compared with its oval; how far it reaches is only recorded.
4. The brush: its stroke's ends and height.
5. The sky mask at -1.5 EV: its shape and what the edge check says.
6. The same at -0.3 EV: the same shape, and no more to see at the edge.

Each look also checks that the photo's settings are the same before and after (`changed` lists any that are not) and that the temporary copy is gone, and records its seconds.

Results: `%TEMP%\LrC-AVG\maskxray-check\<time>\` (`result.json`, `ramp.jpg`, `hard-oval.jpg`, `oval.jpg`, `brush.jpg`, `sky.jpg`, `sky-weak.jpg`).

## Pre-run findings (Claude)

- A mask looked the same on a virtual copy as on its photo for ten kinds: linear, radial, luminance, color range, brush, sky, landscape sky, mountains, ground and vegetation, at about 1.7 s a render [handle: `docs\reports\phase11\PARITY-PROBES.md` P10, on PR #442, Lightroom 16.1]. Subject and background found nothing on that landscape; people, objects and depth were not tried, so their shapes on a copy are [unverified].
- On made-up renders with a known mask the measured strength was off by less than 0.03 on average, by less than 0.05 on a dark picture [handle: `engine\tests\mask-matte.test.ts` "measures a feathered shape within 3 %", "measures a dark picture with a push up"]. The first version compared the mask with the photo's own Exposure slider, which failed in run 1; it now compares the mask with a mask over the whole photo [handle: same folder, `inspect-mask.test.ts` "gives a gradient the same strength on dark and bright places"].
- The edge check found a rim and a spill of 5 pixels within 2, and nothing on a mask that fits [handle: same file, "maskEdges"].

## Steps for Jim

1. In Lightroom, select the newest `AVG1-` photo and press D.
2. Open Masking, click the mask `AVG xray sky` and press O until the red overlay shows.
3. Compare the red with the picture `sky.jpg` that is shown in the test session: the same shape, y or n.
4. Do the same with `AVG xray oval` and `oval.jpg`: the same shape and the same softness, y or n.
5. Set the sky mask's Exposure to -1.5 and look at the boxed places of `sky.jpg` at 100 %: is there a rim or a spill there, y or n.

## Observed

**Run 1**, 2026-12-28, Lightroom 16.1, before the change above [reported by the parity lead thread from `maskxray-check\2026-12-28T15-17-19-657Z\result.json`]: the brush step and both sky steps passed. Two failed:

- Linear: covered 62.9 % and full on 42.2 %. In `ramp.jpg` the hills showed through a gradient that should be smooth, so the strength followed the photo's brightness. The mask's exposure slider and the photo's act differently [inference], so the known levels now come from a mask too. The shares expected then, 68 and 32 %, took the gradient to rise evenly, which nothing shows; the step now judges what follows from its geometry alone.
- Radial, feather 50: its box reached 0.040 further left, 0.029 further right, 0.040 further up and 0.045 further down than the oval. How far a feather reaches is Lightroom's own, so the box is now judged on a hard oval.

**Run 2**, 2026-12-28, Lightroom 16.1, commit 9a48aca [reported by the parity lead thread from `maskxray-check\2026-12-28T16-16-16-116Z\result.json`]: the strengths passed: half at 0.518, spread 0.036; at y 0.28 the strength was 0, at 0.5 it was 0.443, at 0.72 it was 1. The linear and the feathered radial step failed on one point, "the photo's settings are unchanged". Two things followed:

- The check compared the settings as text and did not save what differed. The plugin writes a table's keys in no fixed order, so equal settings can give different texts [handle: header of `engine\src\devtools\photo-settings.ts`], and Lightroom fills some settings in on a photo's first change. Which of the two it was, or a real change, is [unverified]. The check now makes a first change, waits until the settings hold, compares value by value and saves each changed setting with both values (`changed`). A real change still fails it.
- `ramp.jpg` and `oval.jpg` showed blocky patches of full white inside the soft zone, where the photo is dark red. On made-up renders a place that the push drives to black before its end does the same [handle: `engine\tests\mask-matte.test.ts` "shows no full strength in the soft zone …", 381 such pixels before the change, 0 after]; that this is the cause in Lightroom is an [inference]. Such pixels now count as not measured: they take the strength around them, within what their own level allows, and the edge check leaves them out.

**Run 3**, 2026-12-28, Lightroom 16.1, commit 2f119d1 [reported by the parity lead thread]: the check passed, but the white patches were still in the pictures: in `ramp.jpg` the dark slope at the right was pure white where the same rows further left were light grey, and `oval.jpg` had two blocky white areas along the dark bands of the hill. So the check was blind to them, and the cause named after run 2 was only part of it.

- A made-up picture with dark red bands, a dark slope, sinking blacks and JPEG blocks showed patches of the same kind with that version: 14.37 % of the gradient and 1.1 % of the oval were off by more than 0.12, 0 % of both now [command: a throwaway script over the picture of `engine\tests\mask-matte-dark.test.ts` at 960 x 640, both versions, 2026-12-28; the test pins the present version].
- The cause there: a dark pixel whose reading lay at the end of the scale counted as measured, although half and all of the push gave it the same level, and the places around were filled in from it. That this is what happened in Lightroom is an [inference].
- A pixel now counts as measured by how far apart its known levels lie. When more than 0.5 % of the picture is not measured by the push down, a push up of 3 stops measures it, which lifts the dark places. That takes five renders more, about 8.5 s at 1.7 s each [inference from the P10 figure above].
- The check now fails on such patches.

**Run 4**, 2026-12-28, Lightroom 16.1, 980bd7d (batch 3, PR #464) [reported by the parity lead thread from `run-2026-12-28T17-57-15-915Z`]: WORKED, the new point on patches included. `ramp.jpg` is a smooth ramp over the dark slope too, `oval.jpg` a clean soft oval. `unsure_pct` was 0, once 0.1.

**Run 5**, Jim's session, 2026-12-29, Lightroom 16.1, 1ba7527 (`run-2026-12-29T03-39-17`) [reported by the parity lead thread]:

- The sky mask's shape and soft edge are the same as Lightroom's red overlay [stated: Jim, y]. Covered 21.72 %, full 20.57, soft 1.15, unsure 0.
- **The edge check was too strict.** At -2 EV it said "halo and spill": a rim 3 px wide on 12.7 % of the edge, visible 5.2, and a spill 5 px wide on 73.7 %, visible 7.2. Jim saw no rim or halo there. At the advised share it still said "spill": 3 px on 19.3 %, visible 5.3.
- A rim or spill is now named, boxed and given a fix only from a visible difference of 10. Below that the verdict is "clean to the eye", with the figures in a note. Places from 10 on are judged by themselves, so a strong stretch is named although the rest is faint [handle: `engine\tests\mask-matte.test.ts` "names a rim strong on one stretch only"]; whether Jim's sky has such a stretch was not saved. That 10 is where one begins to see it is an [inference]: the session only shows that 7.2 was not seen.

**Run 6**, 2026-12-29, Lightroom 16.1 [reported by the parity lead thread, fcbc5d6 merged locally as 65102d05]: the unattended check WORKED (188.2 s). On the sky of run 5, whose measurements at -2 EV now say "spill":

| | Before | Sliders at the advised 64 % |
|---|---|---|
| Spill, from 10 on | 20.2 % of the edge, about 9 px, 14 in the middle, 3 places | 7.3 %, about 12 px, 12.6 in the middle, 2 places |
| Halo | 12.7 %, 3 px, 5.2: not noticeable | none |
| Next advice | 64 % | 71 % |

- **The advice was wrong.** It promised that the share would hide the spill, and took it from the middle strength. The places left at 12.6 were at about 19.7 before (12.6 / 0.64), so they needed a lower share. It is now worked out from the strongest stretches: the strength above which too little of the edge is left to count [handle: `engine\tests\mask-matte.test.ts` "works the strength to hide a spill at out from its strongest stretches"]. The text says "weaker, and may be enough: check again", and what is left when it still shows. The new share, 46 %, WORKED in Lightroom 16.1 on 2026-12-29: visible 4.6, "clean to the eye" [reported by the parity lead thread, PR #473].
- **A clash with run 5, open:** Jim saw no rim on this sky, and the check now names a stretch of it at 14. Either such a stretch is too short to notice or 10 is still too low. Settled by run 7.

**Run 7**, Jim's second session, 2026-12-30, Lightroom 16.1, build 14d6a6cf [answers stated: Jim; figures reported by the parity lead thread]: **WORKED, y to all three questions.** The shape is the same as Lightroom's red. Before the fix the check named a spill on 20.2 % of the edge, 9 px wide, and Jim saw the rim. At the advised 46 % it said "clean to the eye", and Jim saw none. So from 10 on a rim is visible here, and what the check calls clean looks clean; the threshold of 10 stays.

## Numbers

Runs 4 to 7 above.

## Verdict

Jim's.

## Consequences / open questions

- The X-ray runs between sessions only, as `lr_compare_edits` does; inside a session `return_image: "change_map"` shows what a pass changed (PR #429).
- The edge check reads up to 1.6 % of the long edge to each side. A mask that misses the photo's edge by more is counted as not checked.
