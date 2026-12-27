---
report: SYNC-MASKS-274
phase: "11"
status: template (not run in Lightroom yet)
authored_by: "Claude Code (Opus 5.6), 2026-12-27: purpose, harness, pre-run findings"
date: 2026-12-27
---

# Masks in a sync (issues #274, #347)

## Purpose

Does `lr_sync_series` with `masks` put the source photo's masks on other photos, with the AI masks found afresh on each, and does it tell the truth about those it could not make?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected. **No-go** when a target gets the source photo's mask instead of its own, loses masks nobody asked to replace, or a mask is told as copied that is not there.

## Harness

`npm run syncmasks:check -- --fixtures <folder>` (`engine\src\devtools\syncmasks-check.ts`, `syncmasks-check-cli.ts`). It asks nothing. It refuses a catalog not marked as throwaway, a Lightroom before 16 and a plugin without `apply_settings_ai`. It copies three raws into a folder beside the catalog, imports them and leaves them there.

1. Photo A gets a Sky mask darkened 3 EV, a Subject, a linear gradient, a luminance range and a Vegetation mask, then an accepted session with one step.
2. Masks only (`parameter_mask` `[]`) onto B: the masks on B are those told as copied; no AI result is A's; the render darkened in B's own sky, measured as in `BATCH-347.md` "Harness"; contrast unchanged.
3. B's snapshot `AVG pre-sync` is applied: no mask is left.
4. C has a mask of its own: skipped with `HAS_MASKS` and the mask kept; then `masks` `"replace"` with the settings.

Results: `%TEMP%\LrC-AVG\syncmasks-check\<time>\` (`syncmasks_check.json` and the renders).

## Pre-run findings (Claude Code)

- In Lightroom 16.1 the catalog write with AI updates computed a Sky mask for each target; without them the target kept the source's mask [handle: `BATCH-347.md` "Observed", question 1].
- That write replaced the target's own masks, one locked photo refused the whole batch, and a Subject mask that found nothing came back with `ErrorReason` 1 and no error [handle: `BATCH-347.md` "Observed"]. So the sync writes one photo per call, skips a photo that has masks, and takes out a mask with an `ErrorReason`.
- The steps ran against the simulated Lightroom; only the measured sky fails there, because its renders show no masks [handle: `engine\tests\syncmasks-check.test.ts`].
- [unverified] until the run: AI masks written without the source's computed fields through the catalog call; Vegetation and luminance masks on another photo. People masks are not in this check: no fixture is known to show people.

## Observed

## Numbers

## Verdict

## Consequences / open questions
