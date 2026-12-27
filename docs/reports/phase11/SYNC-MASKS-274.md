---
report: SYNC-MASKS-274
phase: "11"
status: WORKED 2026-12-27 (run 2; run 1 found a fault, fixed)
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

Run 1, by Jim, 2026-12-27, Lightroom Classic 16.1, engine at `70f6d8e`: **FAILED**, 1 of 4 steps as expected [handle: `%TEMP%\LrC-AVG\syncmasks-check\2026-12-27T19-14-29-480Z\syncmasks_check.json`].

- **Photo A:** sky, subject, gradient and luminance range made; Vegetation found nothing, and the sync left it out with that reason.
- **Photo B:** Lightroom took the masks. B's own sky darkened, the AI results were B's own, and the contrast was unchanged. The engine then told the photo as failed, `WRITE_NOT_TAKEN`, "mask AVG luminance reads back different".
- **What was different:** on B the range's `LuminanceDepthSampleInfo` and the mask's pin had moved from 0.5, 0.5 to 0.472721, 0.191375; `LumRange` was "0.600000 0.700000 1.000000 1.000000" on A and B alike [handle: `lr_get_metadata` `raw` on both photos, read by Claude Code after the run].
- **The snapshot step** failed only because the failed sync named no target to take it from.
- **Photo C:** skipped with `HAS_MASKS` and its mask kept; the replace then failed for the same reason as B.

**Run 2**, by Jim, 2026-12-27, engine at `53bfbce` (PR #395): **WORKED**, 4 of 4 [handle: `%TEMP%\LrC-AVG\syncmasks-check\2026-12-27T19-34-12-359Z\syncmasks_check.json`].

- **B:** four masks copied, its own sky darkened and none of the area only A's sky covers; the snapshot took them all off again.
- **C:** skipped, then replaced. Lightroom found no subject there; that mask was taken out and named, the other three stayed.

## Numbers

| Step | Time |
|---|---|
| Masks onto B, the call | 3.3 s |
| Replace on C, the call | 2.6 s |

## Verdict

Run 1: no-go, a photo that had taken its masks was told as failed. **Run 2: go**, on Jim's word to merge [stated: Jim, 2026-12-27, "Both worked, merge"].

## Consequences / open questions

- `verifyTable` no longer compares the sample point (`engine\src\params\mask-table.ts` `settling`); a changed `LumRange` still fails. The simulator now moves the point as Lightroom did.
- Not checked: a people mask on another photo; Vegetation on a photo that has some.
