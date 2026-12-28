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

`npm run maskxray:check -- --fixtures <folder>` (`engine\src\devtools\maskxray-check-cli.ts`, on `photo-check.ts`). Lightroom Classic 15.0 or later, open on a catalog marked by `catalog:throwaway`, Claude Desktop quit. It imports a copy of one raw, leaves it in the catalog with its four masks and asks nothing. Steps:

1. Four masks in one kept session: a linear one, a radial one, a brush and a sky.
2. The linear mask: by its geometry it reaches 68 % of the picture and is full on 32 %.
3. The radial mask: its box.
4. The brush: its stroke's ends and height.
5. The sky mask at -1.5 EV: its shape and what the edge check says.
6. The same at -0.3 EV: the same shape, and no more to see at the edge.

Each look also checks that the photo's settings are the same before and after and that the temporary copy is gone, and records its seconds.

Results: `%TEMP%\LrC-AVG\maskxray-check\<time>\` (`result.json`, `ramp.jpg`, `oval.jpg`, `brush.jpg`, `sky.jpg`, `sky-weak.jpg`).

## Pre-run findings (Claude)

- A mask looked the same on a virtual copy as on its photo for ten kinds: linear, radial, luminance, color range, brush, sky, landscape sky, mountains, ground and vegetation, at about 1.7 s a render [reported by probe P10 on Lightroom 16.1, 2026-12-28; its code and output are not in the repo yet]. Subject and background found nothing on that landscape; people, objects and depth were not tried, so their shapes on a copy are [unverified].
- On made-up renders with a known mask the measured strength was off by less than 0.03 on average, by less than 0.05 on a dark picture [handle: `engine\tests\mask-matte.test.ts` "measures a feathered shape within 3 %", "measures a dark picture with a push up"]. In Lightroom the mask's exposure and the photo's may not act quite alike, as with Highlights, Shadows or Clarity set [unverified]; step 2 measures it.
- The edge check found a rim and a spill of 5 pixels within 2, and nothing on a mask that fits [handle: same file, "maskEdges"].

## Steps for Jim

1. In Lightroom, select the newest `AVG1-` photo and press D.
2. Open Masking, click the mask `AVG xray sky` and press O until the red overlay shows.
3. Compare the red with the picture `sky.jpg` that is shown in the test session: the same shape, y or n.
4. Do the same with `AVG xray oval` and `oval.jpg`: the same shape and the same softness, y or n.
5. Set the sky mask's Exposure to -1.5 and look at the boxed places of `sky.jpg` at 100 %: is there a rim or a spill there, y or n.

## Observed

Not run yet.

## Numbers

Not run yet.

## Verdict

Jim's.

## Consequences / open questions

- The X-ray runs between sessions only, as `lr_compare_edits` does; inside a session `return_image: "change_map"` shows what a pass changed (PR #429).
- The edge check reads up to 1.6 % of the long edge to each side. A mask that misses the photo's edge by more is counted as not checked.
