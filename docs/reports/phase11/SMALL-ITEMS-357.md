---
report: SMALL-ITEMS-357
phase: "11"
status: template (not run in Lightroom yet)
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

## Numbers

## Verdict

## Consequences / open questions
