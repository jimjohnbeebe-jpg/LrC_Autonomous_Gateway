---
report: REGION-COLOR-420
phase: "11"
status: template
authored_by: "Claude (project thread \"Build parity color and editing\"): purpose, harness, pre-run findings, 2026-12-28."
date: 2026-12-28
---

# Region color from an even patch, and its guard (issues #420, #421)

## Purpose

On a real raw: does `lr_set_regions` find an even patch, does every pass measure it, does `max_delta_e` undo a strong color change and leave ordinary brightening alone, and does `lr_get_photo_stats` read one color on two photos?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when every step is ok and Jim answers yes to the session question below.

## Harness

`npm run edit:check -- region-color --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures` (`engine\src\devtools\edit-check-cli.ts`, steps in `edit-check-region-color.ts`). It asks nothing, needs Lightroom 16 on a catalog marked by `npm run catalog:throwaway`, imports copies of one raw and one JPEG and leaves them there.

| Step | ok when |
|---|---|
| Two regions: the middle of the photo, and one far too small | the first has a patch, the second says it is too small |
| `lr_step` exposure +0.3, `max_delta_e` 3 | not undone, same patch |
| `lr_step` temperature +3000 and tint +60, each held to its cap | undone with limit `region`; every setting as before the pass |
| The lens profile switched, then exposure +0.05 | neither undone; the color drift of the two differs by less than 1 |
| `lr_end_session` revert | every setting as at the start |
| `lr_get_photo_stats` with `color_boxes` on the raw and the JPEG | both read, the second compared with the first |

Results: `%TEMP%\LrC-AVG\edit-check\region-color-<time>\edit_check.json`.

**For the test session** (question 5): the portrait, edited with `max_delta_e` on the skin. "Is the skin unchanged?"

**Not covered**: whether the patch lands on skin rather than on hair in Jim's photos; which `max_delta_e` suits which subject. No value is suggested to the AI until then.

## Pre-run findings (Claude)

- Streaky and even hair, a black edge and a blown highlight in the box, each covering more than a quarter of it, do not move the reading; a clean saturated red does not count as clipped [handle: `engine\tests\metrics-patch.test.ts`].
- The guard, one patch per copy, the log, `keep_regions` and the choice made again after a lens profile switch [handle: `engine\tests\session-region-guard.test.ts`, against the simulated Lightroom].
- A lens profile switch that only moves the picture under the patch is not undone, one that also changes the color is, and a switch made in Lightroom does not count against the next pass (Greptile, PR #431) [handle: `engine\tests\session-region-guard.test.ts`, drawn pictures].
- The steps above pass on the simulator [handle: `engine\tests\edit-check-region-color.test.ts`]. The simulator does not move pixels for a lens profile.

## Observed

Not run yet.

## Verdict

Open.
