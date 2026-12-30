---
report: USER-MOVES-379
phase: "11"
status: observed
authored_by: "Claude (project thread \"Build parity color and editing\"): purpose, harness, pre-run findings; Observed as the PC's session reported it, 2026-12-28."
date: 2026-12-28
---

# Your own slider moves during an edit, and redo (issues #379, #378)

## Purpose

In Lightroom: is a slider the user moves during an edit reported in the next pass with both values and then left alone, are the engine's own writes never reported as the user's, and does `lr_redo_last_step` take an undo back?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when every step is ok and Jim answers yes to the session question below.

## Harness

`npm run edit:check -- user-moves --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures` (`engine\src\devtools\edit-check-cli.ts`, steps in `edit-check-user-moves.ts`). It asks nothing, needs Lightroom 16 with this build's plugin on a catalog marked by `npm run catalog:throwaway`, imports a copy of one raw and leaves it there. The move is written through the bridge past the session, which cannot tell it from a hand on the slider.

| Step | ok when |
|---|---|
| Four passes: tone, white balance, a curve with color grading, sharpening with a vignette | no move is reported |
| Exposure set to 0.75 behind the session, then a pass that asks for exposure -0.3 | Exposure alone is reported, with both values, stays at 0.75, and is not reported again |
| A pass with `release` | Exposure is 0.1 lower |
| `lr_end_session` revert | every setting as at the start |
| Contrast written, then `lr_undo_last_step` and `lr_redo_last_step` | the contrast goes back, then to 37 again |

The start is read once the photo was opened in Develop, had one small change made and taken back, and its settings hold (`openedSettings` in `edit-check.ts`): on a first change Lightroom can fill in FilterList, Look, Temperature and Tint itself [handle: `REGION-COLOR-420.md` of PR #431, run 1].

Results: `%TEMP%\LrC-AVG\edit-check\user-moves-<time>\edit_check.json`.

**For the test session** (question 9): Jim drags one slider during an edit. "Did it stay smooth, and stay where you put it?"

**Not covered**: a move made in the fraction of a second between the engine's read and its write of the same slider, which the write would replace; masks and the crop moved by hand, which are not reported.

## Design

- **No change observer.** `LrDevelopController.addAdjustmentChangeObserver` does not say which setting changed (issue #379, "SDK reference"), so the settings must be compared anyway. The engine reads them before every pass, so it compares there with what its own last write left. Nothing then runs in Lightroom while a slider is dragged, and there is no observer to end. The HUD names the move when the next pass ends, not at once.
- **The user's move wins**, as the parity plan says: a pass, a clipping correction or an undone pass leaves the slider where the user put it. A revert of the whole edit still puts everything back.
- An undo that put a photo back from a snapshot has nothing for Edit > Redo. `lr_redo_last_step` still asks Lightroom, since the user may have undone a step there meanwhile, and names the snapshot when there is nothing to redo.
- After an accept from the HUD, the next call that names the edit gets what the user set by hand, with the offer to save it.

## Pre-run findings (Claude)

- Moves before a pass, during a write and after the last pass, on a copy, held, released, and none reported for the engine's own passes, corrections, undo, probe, crop and timed-out write [handle: `engine\tests\session-user-moves.test.ts`, against the simulated Lightroom].
- Settings Lightroom may work out late after a camera profile switch could be taken for a move; the session check does not switch a profile [unverified].
- Redo: `engine\tests\develop-catalog-decisions.test.ts` and `plugin\spec\DevelopTools_spec.lua`, against stand-ins for Lightroom.
- The steps above pass on the simulator, with a stand-in for undo and redo [handle: `engine\tests\edit-check-user-moves.test.ts`].

## Observed

### Runs 1 and 2 (2026-12-28, on this pull request's own branch, before batch 2 was joined): WORKED

As the PC's session reported them. The run files' names were not passed on; the result is also in the description of #463 ("Each of the 12 worked on its own branch in Lightroom Classic 16.1"). On the joined batch 2 it WORKED again: run-2026-12-28T17-03-05-318Z on 0b75295 and run-2026-12-28T17-10-38-919Z on 07c49c4, the merged code. The slider was moved by the script, not by hand. Reported by the parity run's session on Jim's PC; `%TEMP%\LrC-AVG\parity\auto\<run>\results.json` was not opened here.

### The test session (2026-12-29, at 1ba7527, question 9): passed

As the lead session reported it from the run on Jim's PC (`parity\session\run-*`). Jim moved Clarity from 0 to 40 during an edit; it was noticed and left alone.

## Verdict

The Lightroom steps and the session question passed. Open: Jim's verdict.
