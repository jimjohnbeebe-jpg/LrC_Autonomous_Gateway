---
report: SMALL-ITEMS-357
phase: "11"
status: WORKED 2026-12-27 (run 3; run 2 found a fault, fixed)
authored_by: "Claude Code (Opus 5.6), 2026-12-27: purpose, harness, pre-run findings"
date: 2026-12-27
---

# Preset amount, History recording, a reference look (issues #357, #362, #368)

## Purpose

1. **#357:** does Lightroom scale a preset by the amount, does nil work as the 2nd argument for its own presets, and what does a preset without amount support do?
2. **#362:** with Develop History recording off, do the edit, the revert and the snapshots still work, and what does History show?
3. **#368:** does the two-call route copy a look and leave white balance, lens, crop and masks alone?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected in both runs. **No-go** when a preset is told as scaled that was not, a revert fails with recording off, or a setting outside the look changes.

## Harness

`npm run smallitems:check -- --fixtures <folder>` (`engine\src\devtools\smallitems-check.ts`, `smallitems-check-cli.ts`). It asks nothing. It refuses a catalog not marked as throwaway, a Lightroom before 16 and a plugin that does not know the amount. It copies four raws and a JPEG beside the catalog, imports them and leaves them there, with one checkpoint named `AVG amount check ...`.

1. A checkpoint and up to three presets of Lightroom's own, each without an amount and at 50, 100 and 150; the snapshot puts the photo back after each.
2. The setting as `lr_get_catalog_info` gives it, then a session: warned exactly when recording is off, one step, revert, settings compared.
3. A raw's look by `lr_help` item 11 onto three raws and a JPEG.

Results: `%TEMP%\LrC-AVG\smallitems-check\<time>\smallitems_check.json`. Run twice: History recording on, then off.

## Pre-run findings (Claude Code)

- The SDK reference: `presetAmount` is an optional integer from 0 to 200, after `plugin` [handle: API Reference 16.1, `modules\LrPhoto.html:509`]. It does not say what happens to a preset that has no amount.
- The engine therefore compares the photo's settings after the write with the preset's own values, and says "scaled", "not_scaled" or "unknown" [handle: `engine\src\presets\amount.ts`].
- The steps ran against the simulated Lightroom; only the JPEG line fails there, since its photos are all raws [handle: `engine\tests\smallitems-check.test.ts`].

## Observed

By Jim, 2026-12-27, Lightroom Classic 16.1, engine at `70f6d8e`.

**Run 1**, History recording on: **WORKED**, 3 of 3 [handle: `%TEMP%\LrC-AVG\smallitems-check\2026-12-27T19-16-12-269Z\smallitems_check.json`]. **Run 2**, recording off: **FAILED**, 2 of 3 [handle: `%TEMP%\LrC-AVG\smallitems-check\2026-12-27T19-17-40-151Z\smallitems_check.json`].

- **Amount:** the three presets of Lightroom's own list were scaled at 50 and 150, with nil as the 2nd argument. The checkpoint was not scaled at either, and the answer said so.
- **No amount:** in run 1 the same as 100. In run 2 the three presets came on at 150, the last amount run 1 had used: contrast 15 instead of 10, 90 instead of 60, 21 instead of 14. So Lightroom keeps a preset's last amount [inference; recording off was the other difference between the runs].
- **History recording:** read as on, then off. With it off the session warned, the step was written, and the revert put every setting back.
- **Reference look:** all four photos took the look in both runs; white balance, lens, detail, crop and masks stayed; the JPEG named what it could not take.

**Run 3**, by Jim, 2026-12-27, engine at `53bfbce` (PR #395), recording on: **WORKED**, 3 of 3 [handle: `%TEMP%\LrC-AVG\smallitems-check\2026-12-27T19-38-32-904Z\smallitems_check.json`]. Without an amount the three presets came on as saved, contrast 10, 60 and 14, although 150 was the last amount used on each.

## Numbers

| Preset | No amount, run 1 | 50 | 100 | 150 | No amount, run 2 |
|---|---|---|---|---|---|
| AI Dreamy Spring Sunrise, contrast | 10 | 5 | 10 | 15 | 15 |
| Painted Hills Summer 01, contrast | 60 | 30 | 60 | 90 | 90 |
| Painted Hills - Crimson Gold and Storm Masterpiece, contrast | 14 | 7 | 14 | 21 | 21 |

## Verdict

#362 and #368: as expected in both runs. #357: no-go in run 2 for a preset applied without an amount; **go** after the fix (run 3) [stated: Jim, 2026-12-27, "Both worked, merge"].

## Consequences / open questions

- `lr_apply_preset` now always sends an amount, 100 when none is asked for (`engine\src\presets\apply.ts`).
- What Lightroom's History panel shows with recording off was not looked at.
