---
report: COLOR-MATCH-427
phase: "11"
status: observed
authored_by: "Claude (project thread \"Build parity color and editing\"): purpose, harness, pre-run findings; Observed as the PC's session reported it, 2026-12-28."
date: 2026-12-28
---

# Match one color across photos (issue #427)

## Purpose

In Lightroom: does `lr_match_color` bring one color of a photo closer to the same thing's color in another photo within its render limit, and does its one snapshot take the change off again?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when every step is ok and Jim answers yes to the session question below.

## Harness

`npm run edit:check -- color-match --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures` (`engine\src\devtools\edit-check-cli.ts`, steps in `edit-check-color-match.ts`). It asks nothing, needs Lightroom 16 with this build's plugin on a catalog marked by `npm run catalog:throwaway`, imports copies of one raw, its camera JPEG and the same raw once more and leaves them there.

| Step | ok when |
|---|---|
| Nine places of the raw are measured, the most colorful one is taken | its chroma is at least 15 |
| The JPEG, then the second raw, each with Saturation at -35, is matched to the first raw there | status matched or closer, the difference shrank, at most 6 renders, one swatch stored |
| The match's snapshot is applied | there is one snapshot, and every setting is as before the match |

Results: `%TEMP%\LrC-AVG\edit-check\color-match-<time>\edit_check.json`. The match steps' `detail` has the colors, the shifts and the renders, which say how strongly Lightroom answers one shift, and the swatch's own color as asked and as stored (`swatch.source`).

**For the test session** (question 6): three photos with the same colorful object. "Do the objects look the same color?"

**Not covered**: a photo Lightroom's Point Color cannot bring closer (put back in the tests below only), photos locked against editing, a color close to gray.

## Design

- **The search** (`engine\src\metrics\color-match.ts`): hue, saturation and lightness shift are changed together. What a shift does in Lightroom is not documented, so each render corrects the estimate (Broyden's method). It stops within the tolerance, after two tries that brought nothing, or at the render limit, and keeps the best try.
- **A photo keeps its change** when the color is within the tolerance or the difference shrank by at least 1 (CIEDE2000). Otherwise it is put back from its snapshot and named. The number is ours [inference].
- **The swatch's own color** is given as hue, saturation and value of linear ProPhoto RGB [inference: a swatch with `SrcLum` 0.5 got a luminance range centered on 0.735, which is 0.5 in sRGB's curve, `MASK-CONTROLLER.md`, step `point_color`]. A wrong guess shifts only where the range is centered.
- **The target is always a color measured in a photo.** The tool takes no color as numbers, so skin can be made consistent but not moved to an "ideal" tone.
- **What else changed**: Point Color reaches every place with that color. The answer gives the share of the picture outside the box that changed.

## Pre-run findings (Claude)

- The search gets within 2, or to under 40% of the starting difference, in five tries on four colors and three made-up strengths of the controls [handle: `engine\tests\metrics-color-match.test.ts`].
- The tool against made-up renders: matched, closer, put back, already matching, gray, a refused write, one snapshot per photo [handle: `engine\tests\match-color.test.ts`].
- The steps above pass on the simulator [handle: `engine\tests\edit-check-color-match.test.ts`].

## Observed

### Run 1 (2026-12-28, at b99fe68): FAILED

As the PC's session reported it (`edit-check\color-match-2026-12-28T16-21-36-834Z`): on the JPEG, "Lightroom did not keep the new swatch's values; the swatch was deleted again; the photo was put back from the snapshot"; the difference stayed at 5. The snapshot step passed. That run matched no raw: the raw was only the reference.

The plugin judged the values within one second of the write (its log: 08:22:05.769 to 08:22:06.747, from the same session). Which value differed was not saved, so the cause was [unverified] then (run 2 points to the rounding). Two are possible in the code: the plugin compared the values as soon as the list had grown, without waiting for them, and it allowed 0.001 on the swatch's own color, sent with four decimals. Changed since: the plugin waits up to 3 s for the values; the swatch's own color may then be off by 0.05 of 6 (hue) and 0.02 (saturation, luminance), while the shifts must hold; a refusal names each value as asked and as read; the check matches a raw too.

### Run 2 (2026-12-28, after the fix for run 1): WORKED

As the PC's session reported it, on a local joined build, f5266394, that held 450 as it was before batch 2 was merged in (`parity\auto\run-2026-12-28T17-20-22-900Z`). The JPEG's difference went from 5 to 1.2, the raw's from 2.7 to 2.

Lightroom keeps two decimals of the swatch's own color:

| | asked | stored |
|---|---|---|
| hue | 3.801 | 3.8 |
| saturation | 0.3432 | 0.34 |
| luminance | 0.8751 | 0.88 |

So the plugin's limit of 0.001 on these three explains run 1 [inference: that run saved no values]. Changed since: `lr_match_color` and `lr_edit_point_colors` send them with two decimals (`roundedSource` in `engine\src\params\develop-panels.ts`). `lr_edit_point_colors` had the same limit without the leniency, so a finer source color would have been refused there [inference]. The change was then seen in Lightroom (runs 3 and 4).

### Runs 3 and 4 (2026-12-28, batch 3 joined, PR #464): WORKED

As the PC's session reported them, at 980bd7d (`parity\auto\run-2026-12-28T18-01-20-312Z`) and, after the review's change to `tools-match-color.ts`, at ab57d06 (`run-2026-12-28T18-21-50-083Z`), with the same figures:

| photo | the swatch's color, measured | stored | difference before | after |
|---|---|---|---|---|
| JPEG | 3.801 / 0.3432 / 0.8751 | 3.8 / 0.34 / 0.88 | 5 | 1.2 |
| second raw | 3.8702 / 0.2044 / 0.8881 | 3.87 / 0.2 / 0.89 | 2.7 | 2 |

At 980bd7d the same session also added a swatch with `lr_edit_point_colors`, source 3.801 / 0.3432 / 0.8751: applied, stored 3.8 / 0.34 / 0.88.

### The test session (2026-12-29, at 1ba7527, question 6): passed

As the lead session reported it from the run on Jim's PC (`parity\session\run-*`). 

## Verdict

The Lightroom steps passed in runs 2 to 4, and Jim's session question passed: by the go rule, go [inference].
