---
report: MASK-GRADE-349
phase: "11"
status: run four times, runs 3 and 4 WORKED; Jim's look at the panel passed
authored_by: "Claude Code (Sonnet 5.6), 2026-12-27: purpose, harness, pre-run findings. Claude Code (Opus 5.6), 2026-12-27: runs, Observed, Numbers."
date: 2026-12-27
---

# Color grading inside a mask (issue #349)

## Purpose

Do `lr_create_mask` and `lr_edit_mask` `grading` set the 14 `local_Colorgrade…` values on a mask, is each read back, do the other masks stay as they were, does the render change inside the mask only, and does a session revert put the values back?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected. **No-go** when a value is told as written but reads otherwise, or another mask or the picture outside the mask changes.

## Harness

`npm run maskgrade:check -- --fixtures <folder>` (`engine\src\devtools\maskgrade-check.ts`). It checks that the loaded plugin knows `values`, copies one raw beside the open throwaway catalog, imports the copy and leaves it there. Steps:

1. Two linear gradient masks, A over the top and B over the bottom; B is made with a grade. The sessions lift the clipping limits (from run 3 on).
2. `getRange` of the 14 names (recorded, not judged).
3. `lr_edit_mask` sets all 14 values on A: read back, `lr_list_masks`, B's values and table entry, A's table entry before and after (the field names Lightroom stores), two renders compared inside and outside A.
4. `lr_edit_mask` sliders on A, which write the whole mask table back: A and B keep their grades.
5. A second grade and an `lr_step`, then the session reverted: the first values come back.
6. Every value at each end of its range, through the bridge (no session, so no guardrail).

It asks nothing. Results: `%TEMP%\LrC-AVG\maskgrade-check\<time>\` (`maskgrade_check.json`, `before.jpg`, `after.jpg`).

## Pre-run findings (Claude Code)

- Lightroom 16.1's controller read all 14 names on a fresh mask (0; `local_ColorgradeBlending` 50), and the mask table held no grading field [handle: `SDK16-BASELINE.md` "Observed"].
- The ranges used are the global `grading.*` ones; that a mask's are the same is [inference].
- Tested without Lightroom [handle: `engine\tests\mask-grading.test.ts`, `plugin\spec\MaskControl_spec.lua`].
- What a Lightroom before 16 answers is not covered: this check needs 16.

## Steps for Jim

1. In Lightroom, open the throwaway catalog and select the newest `AVGMG-` photo.
2. Press D, then open Masking and click the mask `AVG grade B`.
3. Look at Color Grading in the mask's panel: Global should show hue 40, saturation 10, luminance 20.
4. Tell Claude Code "done" and whether it shows those values.

## Observed

Lightroom Classic 16.1, throwaway catalog, 2026-12-27; started and read by Claude Code, nobody looked at the picture.

- **Runs 1 and 2: FAILED, by the check's own set-up** [handle: `MASK-GRADE-349\run1_maskgrade_check.json`, `run2_maskgrade_check.json`]. The raw starts with 0.99 % clipped blacks against a limit of 1 %. Grading mask B took it to 3.23 % and then 1.08 %, so the engine's clipping limit undid the pass, mask and grade, as it should. Every later "B" test then had no mask B. Run 1 also named a slider wrongly.
- **Run 3: WORKED, 6 of 6**, with the clipping limits lifted for the check's sessions, as `review:check` does [handle: `MASK-GRADE-349\run3_maskgrade_check.json`].
- **Run 4: WORKED, 6 of 6**, on this branch alone, after the fix from Greptile's review (a graded edit asks the plugin first) [handle: `MASK-GRADE-349\run4_maskgrade_check.json`]. The findings below are from run 3.
- All 14 values were written on mask A, read back, and shown by `lr_list_masks`. Mask B kept its values and its table entry.
- The render changed inside mask A and not outside it.
- Lightroom stores the grade in the mask table as 14 fields, `LocalColorGradeShadowHue` and so on. They are absent until a grade is set.
- A slider edit, which writes the whole table back, kept both grades. A session's revert put the first grade back.
- Both ends of every range were kept, so the global ranges hold inside a mask.
- `getRange` gave no answer for the 14 names with no mask chosen.

## Numbers

| | |
|---|---|
| Mean RGB change inside mask A | 14.39 of 255 |
| Mean RGB change outside it | 0 |
| `mask_controller`, 14 values at an end of their ranges | 1560 and 1703 ms in the plugin (run 1) |
| A graded `lr_edit_mask` pass, render included | 22 s (run 1) |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Jim's. By the go rule: **go** (proposed). On run 4's photo, Lightroom's panel shows mask `AVG grade B` with global hue 40, saturation 10 and luminance 20 [stated: Jim, 2026-12-27, "All passed"].

## Consequences / open questions

- A look or a preset file could carry a mask's grade through the 14 table fields. Not built here.
- What Lightroom's panel shows: "Steps for Jim".
