---
report: MASK-GRADE-349
phase: "11"
status: not run yet
authored_by: "Claude Code (Sonnet 5.6), 2026-12-27: purpose, harness, pre-run findings. Observed: not run yet."
date: 2026-12-27
---

# Color grading inside a mask (issue #349)

## Purpose

Do `lr_create_mask` and `lr_edit_mask` `grading` set the 14 `local_Colorgrade…` values on a mask, is each read back, do the other masks stay as they were, does the render change inside the mask only, and does a session revert put the values back?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected. **No-go** when a value is told as written but reads otherwise, or another mask or the picture outside the mask changes.

## Harness

`npm run maskgrade:check -- --fixtures <folder>` (`engine\src\devtools\maskgrade-check.ts`). It checks that the loaded plugin knows `values`, copies one raw beside the open throwaway catalog, imports the copy and leaves it there. Steps:

1. Two linear gradient masks, A over the top and B over the bottom; B is made with a shadows grade.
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
- Writing the values, the field names in the mask table, and whether a session's snapshot restores them are [unverified].
- What a Lightroom before 16 answers is not covered: this check needs 16.

## Steps for Jim

The lead writes these with the run.

## Observed

Not run yet.

## Numbers

Not run yet.

## Verdict

Not run yet.

## Consequences / open questions

Not run yet.
