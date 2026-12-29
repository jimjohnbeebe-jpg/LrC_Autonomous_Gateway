---
report: SPOTS-372
phase: "11"
status: template
authored_by: "Claude (project thread \"Build parity masks and AI tools\"), 2026-12-28: purpose, harness, pre-run findings"
date: 2026-12-28
---

# Remove spots moved, given another type, and their results compared (issue #372)

## Purpose

Does `lr_spots` in Lightroom bring a spot to a place asked for, with its source or without, does it change the type, and does `lr_spot_variations` show every generated result and keep the one picked?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected and Jim answers y to the three questions. If only the variations fail, `lr_spots` ships and `lr_spot_variations` is taken out.

## Harness

- `npm run parity:auto`, check `spots` (`engine\src\devtools\parity\auto\spots.ts`): writes a recorded Heal spot into a photo of its own, moves it twice and changes its type three times. Skipped when Lightroom does not take a spot as a setting.
- `npm run parity:session`, check `spot-variations` (`parity\session\spot-variations.ts`): Jim paints one spot with generative AI; the sheet, a pick, then the same moves and types. It needs the internet and generative AI allowed in Lightroom's Preferences.

## Pre-run findings (Claude)

- The SDK reference does not say how far one unit of `moveSelectedSpot` goes (issue #372, "Open question"). The tool does not need to know: it moves a unit each way, reads where the spot is, and works out the rest [handle: `engine\tests\spots.test.ts` "brings a spot to a place without knowing the unit", and on a turned photo "takes the source along"].
- `moveSelectedSpot` takes "left" or "right" and "up" or "down" [community] [handle: https://github.com/kevinkiklee/adobe-plugin-skills/blob/main/lrc-sdk.md].
- A generated spot is told by `fill_method` "firefly", and holds two `pm_patch_variations` beside its own [handle: `docs\reports\phase8\S10\census\s10__DSC0103.NEF__C3006593.json`]. That stepping to another one changes these fields is [inference]; if it does not, the sheet answers `no_variations` and changes nothing.
- Whether a type change of a spot without generative AI stores another `fill_method` is [unverified].

## Steps for Jim

The session script shows them one at a time.

## Observed

**Run 1**, 2026-12-28, Lightroom 16.1 [reported by the parity lead thread from `run-2026-12-28T16-32-29-588Z`]: four of five steps passed; the spot moved alone and all three types were taken. The spot with its source failed: "it stays where it was", and the photo was put back. So `moveSelectedSpot` with its last argument true does not move the spot; that it moves the source alone is an [inference]. The tool now brings the source to its place with calls of its own, then the spot, and an answer that fails says where both went (`tried`).

**Run 2**, 2026-12-28, Lightroom 16.1, 980bd7d (batch 3, PR #464) [reported by the parity lead thread from `run-2026-12-28T18-04-09-247Z`]: WORKED, all steps. A spot moved alone from 0.1364, 0.1068 to 0.3497, 0.2995 and its source stayed at 0.141, 0.0984; moved together, the source goes the same distance.

**Run 3**, Jim's session, 2026-12-29, Lightroom 16.1, 1ba7527, probe `p11-spot-unit` (`run-2026-12-29T03-24-33-672Z`) [reported by the parity lead thread]: one unit of `moveSelectedSpot` is 1/2088 of the photo's width and about 1/1393 of its height, and the source stays when the spot moves. The tool measures the unit on each photo, so nothing about it had to change.

`spot-variations` has not run: the `people` check before it ended the run. It is in the second test plan.

## Numbers

Run 2 above.

## Verdict

Jim's.

## Consequences / open questions

- No SDK call adds a spot, so a new one is still painted by hand.
