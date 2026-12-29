---
report: REVIEW-PASSES-407
phase: "11"
status: observed
authored_by: "Claude (project thread \"Build parity color and editing\"): purpose, harness, pre-run findings; Observed as the PC's session reported it, 2026-12-28."
date: 2026-12-28
---

# Look back through an edit, and combine passes (issue #407)

## Purpose

On a real raw: does `lr_review_renders` show each pass's own picture, through a crop and after the session ended, and does `lr_step` with `from_passes` write one pass's color and another's tone as they were?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when every step is ok and Jim answers yes to the session question below.

## Harness

`npm run edit:check -- review-passes --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures` (`engine\src\devtools\edit-check-cli.ts`, steps in `edit-check-review-passes.ts`). It asks nothing, needs Lightroom 16 on a catalog marked by `npm run catalog:throwaway`, imports a copy of one raw and leaves it there.

| Step | ok when |
|---|---|
| Three passes and a crop, then every version | the original and passes 0-4 are shown, each with its pass's `preview_hash`, the crop marked, nothing missing |
| One part of the photo before and after the crop | both shown, in the same shape |
| The color of pass 1 and the tone of pass 2 | the color sliders read as after pass 1 and the tone sliders as after pass 2, in one History step; the crop stayed |
| `lr_end_session` revert | every setting as at the start |
| The ended session looked at | the original and the latest pass are shown, `session_open` false |

The start is read once the photo was opened in Develop, had one small change made and taken back, and its settings hold (`openedSettings` in `edit-check.ts`): on a first change Lightroom can fill in FilterList, Look, Temperature and Tint itself [handle: `REGION-COLOR-420.md` of PR #431, run 1].

Results: `%TEMP%\LrC-AVG\edit-check\review-passes-<time>\edit_check.json`.

**For the test session** (question 8): an edit of a few passes looked back through, then a mix of two of them. "Right pictures, right labels, a sensible mix?"

**Not covered**: a mix that goes from a black-and-white profile back to a color one, or the other way, in one write; how large the memory gets on Jim's photos (the tool log has `kept_bytes`).

## Pre-run findings (Claude)

- Pictures, labels, an undone pass, a crop, copies side by side, the memory limit, an engine restart, and the mix with its refusals [handle: `engine\tests\session-review.test.ts`, against the simulated Lightroom].
- No bridge call is made by a review [handle: the same file, "calls nothing in Lightroom"].
- The steps above pass on the simulator [handle: `engine\tests\edit-check-review-passes.test.ts`]. The simulator does not change its picture for a crop.

## Decisions taken while building

- The pictures stay in memory only, at most 64 MB, until the next session begins; over the limit the oldest passes go and are named as missing.
- A mix is not capped per pass, since its values were in the photo before, and may follow a pass that converged. It still counts as a pass, and clipping and protected regions can still undo it.
- Not built: images one by one instead of a grid, and pictures from `lr_get_preview` or `lr_compare_edits` calls [inference: the grid at nine cells and `region` cover the need].

## Observed

### Run 1 (2026-12-28, on this pull request's own branch, before batch 2 was joined): WORKED

As the PC's session reported it. The run files' names were not passed on; the result is also in the description of #463 ("Each of the 12 worked on its own branch in Lightroom Classic 16.1"). On the joined batch 2 at 0b75295, one commit before the merged code, it WORKED again: run-2026-12-28T17-05-50-800Z. Reported by the parity run's session on Jim's PC; `%TEMP%\LrC-AVG\parity\auto\<run>\results.json` was not opened here.

### The test session (2026-12-29, at 1ba7527, question 8): passed

As the lead session reported it from the run on Jim's PC (`parity\session\run-*`). 

## Verdict

The Lightroom steps and the session question passed. Open: Jim's verdict.
