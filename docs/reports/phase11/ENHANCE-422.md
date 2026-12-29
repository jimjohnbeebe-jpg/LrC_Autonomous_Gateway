---
report: ENHANCE-422
phase: "11"
status: pending
authored_by: "Claude Code (Opus 5.6), 2026-12-28: purpose, harness, findings, expected. The runs under \"Observed\" are the parity lead thread's."
date: 2026-12-28
---

# Raw Details, Super Resolution and print advice (issue #422)

## Purpose

`lr_set_enhance` turns Raw Details or Super Resolution on or off on photos named by uuid. `lr_check_print_size` says whether a photo has the pixels for a print, and whether Super Resolution would help. Do both do so in Lightroom, and do Super Resolution and Denoise refuse each other without changing the photo?

## Harness

- `npm run parity:auto`, check `enhance` (`engine\src\devtools\parity\auto\enhance.ts`). It asks nothing.
- `npm run parity:session`, check `super-resolution`: Jim looks at Super Resolution at 100 %.
- Without Lightroom: `engine\tests\enhance.test.ts`, `plugin\spec\Enhance_spec.lua`, `plugin\spec\Denoise_spec.lua`.

## Pre-run findings (Claude Code)

- What the design rests on is run 1 of [AI-PANELS-356.md](AI-PANELS-356.md) on Lightroom 16.1: times, sizes, that Super Resolution and Denoise exclude each other, and that Denoise takes the place of Raw Details.
- With Denoise on, the tool changes neither Super Resolution nor Raw Details. It answers skipped, with `conflict` "denoise", before a snapshot is taken [handle: `plugin\spec\Enhance_spec.lua` "changes nothing on a photo with Denoise"].
- `lr_apply_denoise` now looks at the panel for Super Resolution first and skips such a photo with that reason. Before, it took a snapshot and passed on Lightroom's own error [inference: from `Denoise.lua` at `9a966bb`]. Nothing else about it changed.
- The panel's `rawDetailsState`, `superResState` and `denoiseState` were seen in that run. `rawDetailsEnabled` and `superResEnabled` are guessed from `denoiseEnabled` [inference]. If they do not exist, a photo Lightroom offers no Raw Details for is answered "failed" with Lightroom's reason, and put back, in place of "skipped".
- The print advice takes the size Lightroom gives after the crop, which Super Resolution doubles, and never the catalog's width and height, which it does not change. That Super Resolution is on is read from those two sizes, so the photo is not opened.
- How many pixels per inch are enough is worked out from what an eye of 20/20 separates, one minute of arc [handle: https://en.wikipedia.org/wiki/Visual_acuity], at the viewing distance, kept between 150 and 300. The distance taken when none is given, the print's diagonal, and the two bounds are [inference].
- Not covered: Raw Details and Super Resolution on together, Lightroom 15.3 to 16.0, a virtual copy, a merged HDR or panorama DNG.

## Expected

| Step | Expected |
|---|---|
| Raw Details on, off | applied, and the panel shows it |
| Super Resolution on | applied, twice the width, the print check sees it |
| Denoise on that photo | skipped, "Super Resolution is on", settings unchanged |
| Super Resolution off | applied, the size from before |
| Super Resolution, then Raw Details, on a photo with Denoise | skipped, "Denoise is on", settings unchanged |
| Raw Details on a JPEG | skipped or failed with a reason, nothing left on it |

## Observed

**Run 1**, 2026-12-28, Lightroom 16.1 [reported by the parity lead thread]: failed on one point only, "the settings are unchanged" in two refusals. The check compared the settings as text then, and the plugin lists a table's keys in no fixed order; it compares value by value now.

**Later runs**, 2026-12-28, Lightroom 16.1, the last at 980bd7d (batch 3, PR #464) [reported by the parity lead thread from `run-2026-12-28T18-17-02-016Z`]: WORKED. Lightroom's private memory reached about 25 GB in that round and stayed there, without a freeze [same report].

**Jim's session**, 2026-12-29, Lightroom 16.1, 1ba7527 (`run-2026-12-29T03-39-17-799Z`) [reported by the parity lead thread]: Super Resolution at 100 % shows clean fine detail without artifacts [stated: Jim, y].

## Verdict

_Jim's._

## Consequences / open questions

None yet.
