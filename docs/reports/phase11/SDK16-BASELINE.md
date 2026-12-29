---
report: SDK16-BASELINE
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6), 2026-12-27: harness, runs and observations, all measured by script. The verdict is Jim's."
date: 2026-12-27
---

# The Develop keys of Lightroom Classic 16.1 (issue #345)

## Purpose

What does `photo:getDevelopSettings()` return on Lightroom Classic 16.1 that the pinned lists, made on 15.5.1 and 15.6, lack? Issues #348 (Glow), #349 (color grading in masks), #360 (HDR on and off) and #383 (`ReshapeAmount`) wait for it. And: does declaring `LrSdkVersion` 16.1 instead of 15.2 change the keys?

## Harness

- `npm run sdk16:dump -- --fixtures <folder>` (`engine\src\devtools\sdk16-dump.ts`). It copies one raw and one JPEG beside the open throwaway catalog, imports the copies, writes settings to them only, and leaves them there. Each state is saved as a dump that `spikes\S5\pin.ts` reads.
- Since the runs below the harness also fails a step whose write or value did not come back, and writes all eight keys to the JPEG too (`engine\tests\sdk16-dump.test.ts`). The runs' own files were checked by hand: every write landed.
- `npm run sdkver:check` (issue #209) for the declared version, on a collection "fixtures" of six of those photos.

## Pre-run findings

- The SDK reference names 22 Develop parameters that 15.3 did not have: seven Glow, 14 `local_Colorgrade…`, `ReshapeAmount` [handle: `npm run sdk:diff` on the 15.3 and 16.1 kits]. Those names were used only to ask Lightroom about them; the keys are pinned from the dumps alone (rule 03).
- The two pinned files are rebuilt from every original dump plus the new ones. Built from the originals alone they equal the committed files, keys and sources [handle: `spikes\S5\pin.ts --out` on the 5 and 19 original dumps, 2026-12-27].

## Observed

Lightroom Classic 16.1, plugin 1.10.0 (main `058e30c`), throwaway catalog, 2026-12-27 UTC.

| Run | Result |
|---|---|
| 1, 07:35Z (`run1.json`) | Every state except the sky mask, which was not made: the plugin's 10 s limit passed. The harness said WORKED all the same; fixed after this run |
| 2, 07:43Z (`run2\`) | The same, FAILED on the mask: it appeared after the plugin's 12 s wait. The dump `sdk16_raw-mask.json` and the 14 values were read from that photo afterwards, with a read-only script |
| 3, 07:56Z (`run3\`) | The same states again; FAILED on the mask (10 s limit). The pinned dumps come from here, but for the mask's, which is run 2's |
| 4, 08:53Z (`run4\`), 16.1 declared, corrected harness | 31 steps, all as asked on the raw and the JPEG, but for the mask step: FAILED, no answer within 40 s |

In runs 1 to 3 Lightroom stalled for up to 31 s at a time [handle: `%TEMP%\LrC-AVG\bridge.log`, `stall-diag`]. The test suites running beside it explain part of that [inference]; the stalls went on when the processor was at 13 %.

**New keys, on the raw and on the JPEG alike** (type number, defaults and ranges seen on both). On the raw all eight were written and read back exactly; on the JPEG `Glow` alone in runs 1 to 3, all eight in run 4.

| Key | Default | Range (`getRange`) |
|---|---|---|
| `Glow` | 0 | 0 to 100 |
| `GlowStyle` | 1 | 0 to 4, each accepted |
| `GlowRange` | 50 | 0 to 100 |
| `GlowSpread` | 50 | 0 to 100 |
| `GlowWarmth` | 0 | -100 to 100 |
| `GlowDirection` | 0 | -180 to 180 |
| `GlowDirectionalSoftness` | 50 | 0 to 100 |
| `ReshapeAmount` | 0 | 0 to 100 |

- Writing `Glow` alone changed no other setting.
- **Gone since 15.x: none.** The pinned keys these dumps lack belong to states the photos were not in (black and white, a lens profile file, crop and grain; on the JPEG also HDR and a mask) [inference], and stay pinned.
- Two raw writes list `Look` as moved: only the order of its fields changed.
- **HDR (#360).** Turning HDR on adds the four `ExtendedToneCurvePV2012…` keys, straight curves; turning it off removes them. No other key moved, and both writes read back.
- **`ReshapeAmount` (#383)** takes 30 and keeps it. What it does to a picture was not looked at.
- **Color grading in masks (#349).** A new sky mask's table holds no color grading field at all. The controller reads all 14 `local_Colorgrade…` names on that mask: all 0, `local_ColorgradeBlending` 50 [handle: `SDK16-BASELINE\run2\mask-controller.json`]. The fields' names in the mask table can only appear after a grade is written, which #349 has to add.

**Declared version.** With 15.2 declared: 186 or 187 keys on three raws, 180 on three JPEGs [handle: `SDK16-BASELINE\sdkver\`]. With 16.1 declared, on the same six photos: no key added, lost or of another type, and no value different. Lightroom had loaded that plugin at 00:51:40, after its files changed at 00:51:04 [handle: `%TEMP%\LrC-AVG\bridge.log`, "starting generation 1"].

## Numbers

| Field | Value |
|---|---|
| Raw keys, default / HDR on / one mask | 186 / 190 / 187 |
| JPEG keys, default | 180 |
| Pinned, raw | 192 before, 200 now, 0 lost |
| Pinned, rendered | 187 before, 195 now, 0 lost |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Jim's. Suggested: **go**, with the minimum version unchanged at 13.0.

## Consequences

- Which dump each issue needs: #348 `run3\sdk16_raw-glow-all.json` and `sdk16_jpeg-glow.json`; #349 `run2\sdk16_raw-mask.json`; #360 `run3\sdk16_raw-hdr-on.json` and `sdk16_raw-hdr-off.json`; #383 `run3\sdk16_raw-reshape.json`.
- From this change on, `lr_set_develop_settings` accepts the eight keys by name. On a Lightroom before 16 it still sends them; before, it refused the key. By the code, a snapshot and the write come first, and a key that does not read back has the photo put back and answers `not_taken` [inference: `engine\src\mcp\tools-develop.ts`; not run on Lightroom 15]. #348 refuses both Glow and `ReshapeAmount` before anything is written.
