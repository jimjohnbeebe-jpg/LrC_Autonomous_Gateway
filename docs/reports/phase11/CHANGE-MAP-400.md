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

## Observed

Not run yet.

## Numbers

Not run yet.

## Verdict

Jim's.

## Consequences / open questions

- The mask's real shape, feather included, is the next slice of #400 (mask X-ray); the drawn sketch waits [stated: Jim, 2026-12-28].
