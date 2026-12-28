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
| `max_delta_e` 3, then up to four passes that each ask for temperature +3000 and tint +60 and get what one pass may change (1500 K and 30 at first, then less) | one is undone with limit `region`, with every setting as before it; every pass kept drifted 3 or less |
| The regions set again, then `lr_step` exposure +0.3 | not undone, same patch |
| The lens profile switched, then exposure +0.05 | neither undone; the color drift of the two differs by less than 1 |
| `lr_step` temperature +200 and tint +4 | not undone, and both differ from the start, so that the revert has them to take back |
| `lr_end_session` revert | every setting as at the start |
| `lr_get_photo_stats` with `color_boxes` on the raw and the JPEG | both read, the second compared with the first |

The start is read after the photo was opened in Develop, had one small change made and taken back, and its settings held for 1.5 s (`openedSettings` in `edit-check.ts`). The results file has the color, the drift, temperature and tint of every strong pass, and both values of any setting the revert left different.

Results: `%TEMP%\LrC-AVG\edit-check\region-color-<time>\edit_check.json`.

**For the test session** (question 5): the portrait, edited with `max_delta_e` on the skin. "Is the skin unchanged?"

**Not covered**: whether the patch lands on skin rather than on hair in Jim's photos; which `max_delta_e` suits which subject. No value is suggested to the AI until then.

## Pre-run findings (Claude)

- Streaky and even hair, a black edge and a blown highlight in the box, each covering more than a quarter of it, do not move the reading; a clean saturated red does not count as clipped [handle: `engine\tests\metrics-patch.test.ts`].
- The guard, one patch per copy, the log, `keep_regions` and the choice made again after a lens profile switch [handle: `engine\tests\session-region-guard.test.ts`, against the simulated Lightroom].
- A lens profile switch that only moves the picture under the patch is not undone, one that also changes the color is, and a switch made in Lightroom does not count against the next pass (Greptile, PR #431) [handle: `engine\tests\session-region-guard.test.ts`, drawn pictures].
- The steps above pass on the simulator [handle: `engine\tests\edit-check-region-color.test.ts`]. The simulator does not move pixels for a lens profile.

- A revert that leaves Temperature changed still fails the check [handle: `engine\tests\edit-check-region-color.test.ts`].

## Observed

**Run 1**, 2026-12-28, Lightroom 16.1, the combined batch 1 build, run and reported by the parity run's lead thread: FAILED two steps [handle: `%TEMP%\LrC-AVG\edit-check\region-color-2026-12-28T15-00-55-132Z\edit_check.json` on Jim's PC].

- **The strong color change was not undone.** Temperature went from 5500 to 6400 and tint from 6 to 24. That is what a second pass may change: `lr_step` takes changes, not values, and holds them to 1500 K and 30 per pass, times 0.6 in pass 2 [handle: `engine\src\session\rules.ts:22,48-49`]. So the direction and the scale were right, and the check expected too much of one pass. The drift was not saved, so whether the guard should have acted in that run is [unverified]. The check now makes up to four such passes and saves each drift.
- **FilterList, Look, Temperature and Tint differed after the revert.** The start was read before Lightroom's first change to the photo in Develop. The lead's probe P1 saw the same four change on a fresh raw without a color edit, so this looks like Lightroom's own doing [inference]. The check now reads the start later, as above.

**Run 2** has not been made yet.

## Verdict

Open.
