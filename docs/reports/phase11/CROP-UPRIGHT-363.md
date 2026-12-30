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

**For the test session**: question 10, one photo as it is and in 4:5, 1:1 and 16:9: "Is what stands there whole in every shape without a red frame?" (reworded after the test session below); question 11, a building with the lines that were found and after: "Does the building look upright?" (both reworded after the second session). Question 11 needs a photo in `session-photos` with "building", "wall", "house" or "tower" in its name, and is skipped without one.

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

### The test session (2026-12-29, at 1ba7527, questions 10 and 11): not passed

As the lead session reported it from the run on Jim's PC (`parity\session\run-*`). 

**Question 10, crop choices: Jim answered no.** 4:5 and 1:1 show the whole head; 16:9 cuts the face below the eyes. The answer had `subject_cut` true for 16:9, but the sheet showed it like the others. Changed since:

- Such a shape has a red frame and `CUTS THE SUBJECT` on the sheet, and a `warning` in the answer, whose `next` says never to recommend it.
- The nearest common shape that keeps the subject whole (the widest one for a shape too wide) is shown beside it and named in `instead` [handle: `engine\tests\crop-photos.test.ts` "marks a shape that cuts the subject"].
- The session question leaves out the shapes in a red frame.

**Question 11, suggested guides: skipped, "no leaning walls were found on building.jpg".** The photo shows three towers that clearly lean inward. The photo is private and not in the repo.

The old finder was then measured on that file on the PC, without Lightroom. It looked at the 6 strongest steps of each of 128 rows. A row had 85 (median) of strength 50 or more, so 92 % were dropped, and the walls' own edges ranked about 40th, behind the building's slats. No line got the votes of 55 % of the rows it needed; the best got 17 %. Loosening the votes, the fit, the strength or the slope found nothing. Without the limit of 6 it found lines, on noise too. With the brightness averaged over 9 to 25 rows first, it found the two outer edges of the middle tower.

A new finder replaces it for the verticals (`engine\src\metrics\leaning-lines.ts`):

- It collects the straight pieces of all edges, on the picture as it is and then averaged over 15 and 31 rows, where slats cancel.
- It looks for the one lean that most pieces share, as the verticals of a building do, and takes two far apart. It answers only when so much agreement is unlikely by chance.
- When it finds none, it says how many pieces it saw, how many agreed, and why that was not enough. A photo whose walls are already straight says `straight`.

On drawn pictures [handle: `engine\tests\leaning-lines.test.ts`]: ten kinds of towers, with windows, slats, haze, grain, roofs in the picture and leans up to 25 degrees, give guides within 0.6 degrees of the drawn walls, and so do towers behind trees. Of 800 pictures without a building (leaves, grass, trunks, branches, blobs, people, stripes, blocks) it took 9 for one, 5 of them trunks (`LINES_SEEDS=100`).

**On the photo, at 4fa2fec (measured on the PC, reported by the lead session): a near miss.** It had the right pair, a window column of the left tower and the right edge of the middle tower, and turned it down: chance alone could be expected to give 0.113 such agreements, over the limit of 0.05. Two other photos gave lines: window frames on one; a house wall and a nearly plumb utility pole on the other. Eight more photos gave none.

What a looser limit costs, on the 800 pictures and on 400 random drawn towers (100 of each kind; temporary script), no guide of a tower over 1 degree off:

| Limit | False, of 800 | Windows | Slats | Windows and trees | Slats and trees |
|---|---|---|---|---|---|
| 0.05 | 9 | 99 | 95 | 95 | 63 |
| 0.1 | 12 | 100 | 95 | 96 | 73 |
| 0.15 | 18 | 100 | 97 | 97 | 76 |
| 0.2 | 23 | 100 | 97 | 97 | 76 |
| 0.5 | 67 | 100 | 98 | 97 | 83 |

More cuts by length (0.15 and others) added false finds and hardly any towers. So the limit for a sure answer stays at 0.05. Between 0.05 and 0.15 the lines are now given as `uncertain`: labelled so on the sheet, in `uncertain_items` and not in `items`, to be set only after the user's yes. The session question shows such lines to Jim before it sets them. On the photo with this change, at 70f7ee3 (measured on the PC, reported by the lead session, 2026-12-29): the right pair, `uncertain` true, confidence 0.58; the other ten files answered as before, none with an uncertain line. In Lightroom, `npm run edit:check -- crop-upright` WORKED in all eight steps at that commit.

### The second session (2026-12-30, at 14d6a6cf, questions 10 and 11): not passed

As the lead session reported it from Jim's PC; the photos are private and not in the repo.

**Question 10: Jim answered no.** "The last frame, "Keeps it Whole" cuts off at the bottom of the nose." The check had assumed where the head is, and that box ended above the chin, so a shape that held the box cut the face. Changed since:

- The box is drawn in white on the first picture, the labels say `CUTS THE BOX` and `HOLDS THE BOX`, and `next` says to look whether the box holds the whole subject [handle: `engine\tests\crop-photos.test.ts`].
- The check measures the head with Lightroom's Face Skin and Hair masks. At 1762fdf, in Lightroom: the box is x .305 to .750, y .234 to .746 and holds the face to the chin; 3:2 no longer counts as holding it, 16:9 is marked and offers 4:3, and 4:5, 1:1 and 4:3 show the whole head. A strip of hair and an ear were outside by about .01, so .02 is added around it since; at 0b2691d the box holds hair, ears, glasses and chin. For 16:9 it then offers 5:4, although 4:3 would hold the box with .005 to spare: a shape with some room is preferred, and the text says so now.

**Question 11: skipped twice.** "Failed multiple times with different buildings. Both sets of buildings had clearly bent walls with significant perspective bending. Something is defective in the bent wall detector." On the towers the finder answered in 1 of 15 trials (5 sizes, 3 JPEG qualities): the photo sat on the limit and the JPEG's noise decided. The check had tried only the first file by name.

The cause was the question it asked. The edges, read by eye, show that the towers do not share one lean: the left one is nearly plumb, the middle one's walls have slopes of -.107 to -.05, the dark one is plumb. One correction cannot make them all upright, and the pair of the day before had joined two buildings. A second building is bent by design, and the finder was sure of it.

Changed since (`engine\src\metrics\leaning-lines.ts`, `straight-pieces.ts`):

- The picture is read at two sizes and three averagings, and a line counts when two readings show it.
- Pieces are joined only to a line that each of them leans with.
- A building is a run of lines side by side that share a lean; those to its left and right are searched for others.
- It answers by itself only where one lean fits the whole picture. Everywhere else the status is `pick_two`: up to 8 single lines, each with a letter on the sheet, for the AI or the user to pick two of one building.
- The check tries every building, measures whether it stands upright afterwards, and asks Jim once. At 0b2691d it could not measure and passed all the same; now that fails. At 947c7f7 it took the slanted white border Upright leaves at the picture's side for the wall, and failed a building that stood upright; it leaves such borders out since [handle: `engine\tests\session-checks.test.ts` "not the slanted white borders"]. At a7f0380 the building's end that had been set was not among the lines found again, so nothing was measured. Now the median slope of all lines between the borders counts, each without its sign, and fewer than three lines is "not measured"; the lines the lead session read on the ordinary building after Upright (.015, .010, .003, .020, .002, .001) give .006, against a limit of .02. A median hides one crooked wall among many straight ones; Jim's look at the picture is for that. The finder has no such rule: it offers no lines from a photo that Transform has warped.

| Drawn pictures | Before (4fa2fec) | Now |
|---|---|---|
| 800 without a building | 9 sure | 0 sure [handle: `LINES_SEEDS=100`, "is never sure of a building"] |
| 180 crooked ones, each block with its own lean | not measured | 2 sure |
| 360 towers with windows or slats | not measured on these | 285 sure, 70 offered as `steep`, 5 other |
| 360 of the same behind trees | not measured on these | 182 sure, the rest offered or none |

No sure line is more than 1 degree off. The last three rows are from a temporary script, at mixed sizes and qualities.

On the PC at 0b2691d, 15 trials a photo, as the lead session reported it:

| Photo | From the camera's JPEG | From Lightroom's own render |
|---|---|---|
| Ordinary building from below | `pick_two` 15 | sure 1, `pick_two` 14; both lines right |
| Towers | `pick_two` 15 | `pick_two` 15 |
| Building bent by design | `pick_two` 15 | `pick_two` 15 |
| Building with nearly upright walls | `pick_two` 15 | **sure 5, with the pole of a stop sign**, `pick_two` 10 |
| Window | sure 15, right | sure 15, right; 1 of them no longer at the limit below |

The five with the pole had a chance value of .020 to .050, the ordinary building's at most .0008. So a sure answer now needs .01 in place of .05; the drawn towers lose 1 of 360 by it, 9 of 360 behind trees. The other limits are unchanged. At 947c7f7 the pole is no longer sure in any trial, nothing wrong is sure on any photo, and the ordinary building was suggested in Lightroom again with the same two lines.

In Lightroom at 0b2691d the letters are readable and on their lines. The slopes, read by eye on the renders:

| Edge | Before | After |
|---|---|---|
| Ordinary building, set as suggested: left end | -.163 | -.011 |
| middle downpipe | -.035 | +.003 |
| front corner | +.040 | -.004 |
| side downpipe | +.056 | +.019 |
| Towers, the middle one set by its letters D and G: left edge | -.105 | -.013 |
| front corner | -.076 | -.004 |
| right edge | -.042 | -.002 |

**Still wrong:**

- An ordinary building can be `pick_two` where a person sees at once that it is one building.
- Some letters are on no wall: a pole, a branch, or edges of different things one above the other that are still joined, such as a window's and a porch column's.
- A line can run on past where its wall is hidden: the left tower's right edge does.

## Verdict

The Lightroom steps passed in runs 2 and 3. Both session questions failed twice and are to be asked once more with the changes after the second session.
