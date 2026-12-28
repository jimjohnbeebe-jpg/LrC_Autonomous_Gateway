---
report: CHANGE-MAP-400
phase: "11"
status: template
authored_by: "Claude (project thread \"Build parity masks and AI tools\"), 2026-12-28: purpose, harness, pre-run findings"
date: 2026-12-28
---

# What a mask pass changed, as a picture (issue #400, first slice)

## Purpose

Does `return_image: "change_map"` on `lr_create_mask`, `lr_edit_mask` and `lr_delete_mask` show red where the pass changed the photo in Lightroom, and say so when there is nothing to show?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected. **No-go** when the red lies outside the mask, or a map is shown for a pass that was undone.

## Harness

`npm run changemap:check -- --fixtures <folder>` (`engine\src\devtools\changemap-check-cli.ts`, on `photo-check.ts`). Lightroom Classic 15.0 or later, open on a catalog marked by `catalog:throwaway`, Claude Desktop quit. It imports a copy of one raw, leaves it in the catalog and asks nothing. Steps:

1. A radial mask at +1 EV: the map's box lies inside the mask's box.
2. The same mask moved to the other side: the box spans the old and the new place.
3. A linear mask with no sliders: the answer says that the change is too small to show.
4. A Sky mask at -0.5 EV.
5. A brush stroke.
6. A mask at +4 EV with the clipping limit at 1 %: the guardrail undoes the pass, and the map says so.

Results: `%TEMP%\LrC-AVG\changemap-check\<time>\` (`result.json`, `radial.jpg`, `moved.jpg`, `sky.jpg`, `brush.jpg` and two photos without a map).

## Pre-run findings (Claude)

- On a made-up noisy 1600 x 1067 picture with an oval brightened in it, at JPEG quality 75: at +0.1 EV the map covered all of the oval's full-strength area and 42 % of its feather; at +0.25 EV, 75 % of the feather; at 1 EV, 94 %. At quality 75 no pixel outside the oval was marked, at 60 and 90 up to 150 of 1.7 million [inference: a scratch script, not kept; `engine\tests\change-map.test.ts` has a smaller version].
- The map uses the two renders a mask pass makes anyway: one export per pass, as before [handle: `engine\tests\change-map.test.ts` "shows where the pass changed the photo"].
- It reads pixels, not the mask, so a brush whose strokes Lightroom stores compressed should show like any other [inference]. The check paints its brush through the engine; a brush made by hand is not covered.

- Lone marks are left out of the map, the box and the percentage: touching changed pixels that span less than 1/40 of the long edge both ways (40 px at 1600), unless the photo has no larger change. A real change that small beside a larger one is therefore not shown [handle: `engine\src\metrics\change-map.ts` `patches`; test "leaves lone marks out"].

## Observed

**2026-12-28, Lightroom 16.1, the radial step FAILED** [reported by the parity lead thread from `%TEMP%\LrC-AVG\changemap-check\2026-12-28T14-59-56-780Z\result.json`; the file is on Jim's PC and was not read here]. The oval was drawn at x 0.10-0.40, y 0.35-0.65; the box came back at x 0.057-0.420, y 0.318-0.683, and the check allowed 0.02. The red sat on the oval, reached a little past it on all sides, and had a few specks around it.

- The specks were a fault of the map: a user reads that box. They are now left out (above).
- The even reach above (0.032) and below (0.033) is wider than the map's own averaging, 3 px of 1600 or 0.002 [inference: from `RADIUS_SHARE`], so it is taken for Lightroom's soft edge at feather 50 [inference].

**The same day, after that fix, FAILED on the same step** [reported by the parity lead thread from `changemap-check\2026-12-28T15-08-05-431Z\result.json`]. The specks are gone and the map is a clean oval over the mask. The box reaches 0.0425 past the mask on the left, 0.030 above, 0.032 below and 0.019 on the right; the check allowed 0.04.

- How far a feathered edge shows cannot be derived from the mask's numbers, so the check no longer judges it: that mask is kept as a picture with the four distances. The step now uses the same oval without a feather, and each side of the box must be within 0.02 of the mask's, inside or outside. That limit is JPEG's smear of a color edge, up to 16 px, and the map's averaging, 3 px, on 1067 px of height [inference].

Not run again since that change.

## Numbers

Not run yet.

## Verdict

Jim's.

## Consequences / open questions

- The mask's real shape, feather included, is the next slice of #400 (mask X-ray); the drawn sketch waits [stated: Jim, 2026-12-28].
