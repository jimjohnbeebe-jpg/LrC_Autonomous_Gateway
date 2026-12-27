---
report: BRACKETS-PRESETS
phase: "11"
status: template
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, 2026-12-26. Observed: pending."
date: 2026-12-26
---

# Exposure brackets (#336) and metadata presets (#330)

## Purpose

Does `lr_find_duplicates` find Jim's real brackets and their HDR merges in Lightroom (#336)? PHASES.md has no rule for an issue check; proposed [inference]: **go** when the run says WORKED and put back YES. A step that is not as expected takes its commit out of the PR, and its issue stays open.

## Measured before the run

Files read on disk only, never through Lightroom: the EXIF and the camera previews of three of Jim's shoots (278 NEFs), by scratch scripts that are not in the repo [handle: this section; the rules they led to run in `engine\tests\find-brackets.test.ts`].

| What | Result |
|---|---|
| Exposure bias, Nikon Z8, shoot of 2026-09-23 (101 frames, bracketed) | -3, 0 or +3 in every frame, in manual mode too |
| Exposure bias, shoot of 2024-11-29 (127 frames, bursts) | 0 in every frame; auto ISO moved one burst by 1.68 EV within 2.0 s |
| Time from one frame to the next inside a bracket | up to 7.4 s, the first of the two exposed for 0.25 s |
| Time to the next bracket | 12 s or more |
| Capture time of a Lightroom HDR merge | that of the last source frame: `80198-HDR` is 5.5 s after 80198, the time of 80200 |
| dHash distance within a bracket, of 64 | 1 to 28, so it cannot tell a bracket from another scene |
| Order of neighbouring tones (`engine\src\metrics\tone-order.ts`), 77 pairs of one bracket, up to 7.6 EV apart | the share that agrees: least 0.90, median 0.99 |
| The same, 974 pairs with another framing | median 0.62, 99 % at 0.89 or less, most 0.95 |

The finished code on the same previews: shoot 2026-09-23, 41 brackets of 2 or 3 frames holding 100 of 101 frames, where the burst groups alone gave 16 wrong pairs; shoot 2024-12-01 (50 frames), its 2 brackets of 3; shoot 2024-11-29, none, and its 8 burst groups the same as before.

Two frames a bracket short of the third are Jim's own culling: the camera numbers skip there [inference: from the file names].
