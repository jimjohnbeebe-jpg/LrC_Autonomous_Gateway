---
report: CROP-UPRIGHT-363
phase: "11"
status: observed
authored_by: "Claude (project thread \"Build parity color and editing\"): purpose, harness, pre-run findings; Observed as the PC's session reported it, 2026-12-28."
date: 2026-12-28
---

# Crops and Upright guides on many photos, crop choices, suggested guides (issues #363, #364)

## Purpose

On a real raw and a JPEG turned a quarter: does `lr_crop` outside a session show exactly the part it was asked for, around each photo's subject; do crop choices leave the photo alone and become copies on request; does `lr_set_upright_guides` set several photos in one call; does one photo that fails leave the others done; and does each snapshot put its photo back?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when every step is ok and Jim answers yes to the two session questions below.

## Harness

`npm run edit:check -- crop-upright --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures` (`engine\src\devtools\edit-check-cli.ts`, steps in `edit-check-crop-upright.ts`). It asks nothing, needs Lightroom 16 on a catalog marked by `npm run catalog:throwaway`, imports copies of one raw and one JPEG and leaves them there, with two virtual copies of the raw. It first turns the JPEG a quarter to the right.

| Step | ok when |
|---|---|
| `lr_crop` 4:5 with a subject each, a uuid that does not exist between the two | both cropped, only that uuid failed |
| raw, then turned JPEG: a new render | it is 4:5, and differs from the same part cut out of the render before by less than 8 of 255 on average |
| `lr_crop` choices 1:1 and 16:9, then with keep | the photo's settings did not change, two copies, each rendered in its shape |
| `lr_set_upright_guides` items, a uuid that does not exist first | both set, one failed |
| `lr_set_upright_guides` suggest | a row for each, nothing usable while Upright is on, no setting changed |
| `lr_apply_snapshot` with each photo's first snapshot | every setting as before |

Results: `%TEMP%\LrC-AVG\edit-check\crop-upright-<time>\edit_check.json`.

**For the test session**: question 10, one photo as it is and in 4:5, 1:1 and 16:9: "Is what stands there whole in each shape?"; question 11, a building with the lines that were found and after: "Are the walls straight?". Question 11 needs a photo in `session-photos` with "building", "wall", "house" or "tower" in its name, and is skipped without one.

**Not covered**: a mirrored photo, which no tool can make; it is refused in the unit test. Whether Claude reads a subject's box well off a preview.

## Pre-run findings (Claude)

- The crop keys for a part of the preview land on the same places of the photo on every quarter turn, at crop angles 0, 7 and -12 [handle: `engine\tests\params-crop-place.test.ts` "shows that part of the preview"]. The crop model itself was seen in Lightroom on one landscape raw [handle: `docs\reports\phase11\CROP-SPIKE.md`].
- Suggested guides pass the schema of the call that sets them, and a photo that Transform already warps gives none, with the reason [handle: `engine\tests\suggest-corrections.test.ts` "suggests guides for several photos"].
- The harness fails on a simulated Lightroom that shows another part of the photo than asked [handle: `engine\tests\edit-check-crop-upright.test.ts`].

## Observed

### Run 1 (2026-12-28, at c811da8): FAILED, by the check's own mistake

As the PC's session reported it: two steps said that the photo had changed, and named the setting `Look`. The crops and the guides passed. The check compared tables as JSON text, while the plugin writes their keys in no fixed order, so the same Look read as another one [inference]. Changed since: the check compares by value, and a real change of Look is still named [handle: `engine\tests\edit-check.test.ts`].

### Run 2 (2026-12-28, after that change): WORKED

As the PC's session reported it, on a local joined build, f5266394 (`parity\auto\run-2026-12-28T17-21-25-757Z`).

### Run 3 (2026-12-28, batch 3 joined, PR #464, at 980bd7d): WORKED

As the PC's session reported it (`parity\auto\run-2026-12-28T18-08-41-090Z`).

## Verdict

The Lightroom steps passed in runs 2 and 3. Open: Jim's answers to the two session questions.
