---
report: GLOW-348
phase: "11"
status: run once, WORKED; Jim's panel names in
authored_by: "Claude Code (Sonnet 5.6): purpose, harness, pre-run findings, 2026-12-27. Claude Code (Opus 5.6): run, Observed, Numbers, 2026-12-27."
date: 2026-12-27
---

# Glow (issue #348)

## Purpose

Do the seven Glow sliders work through this engine on Lightroom Classic 16: read, written with the per-pass caps, changing the render, and put back by revert, Reset and a snapshot? Does `getRange` answer the ranges the engine holds?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when every step on both photos is ok.

## Harness

`npm run glow:check -- --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures` (`engine\src\devtools\glow-check-cli.ts`, steps in `glow-check.ts`). It asks nothing. It needs a catalog marked by `npm run catalog:throwaway`, and refuses a plugin that declares an SDK before 16.1. It copies one raw and one JPEG beside the catalog, imports the copies and leaves them there. On each:

| Step | ok when |
|---|---|
| `lr_get_develop_range` on the seven | all seven answered, none differs from ours |
| A session (no intent, clipping limits 100 %), two `lr_step` passes, revert | context and `lr_get_metadata` raw read amount 48, style 4, range 30, spread 65, warmth 30; the 1600 px render differs from the one before; the revert gives the start values |
| `lr_set_develop_settings` with the seven keys, then `lr_reset` | read back as written, then the start values |
| Snapshot at Glow 25, write 60, apply the snapshot | Glow is 25 |

`render_change` records the share of pixels whose grey level moved by more than 2, and the mean change where the pixel was bright (192 or more) and elsewhere. The results are one file, `%TEMP%\LrC-AVG\glow-check\<time>\glow_check.json`.

**Not covered**: a photo without the keys (Lightroom 15), which is tested against the simulator only; how the picture looks.

## Pre-run findings (Claude Code)

- The keys, defaults, ranges and read-back of written values are recorded in [SDK16-BASELINE.md](SDK16-BASELINE.md) "Observed".
- The limits of each range were not written [unverified].
- Without Lightroom: the caps, the style in one pass, the revert, `lr_reset`, and the refusals of `lr_step`, `lr_begin_session`, `lr_set_develop_settings`, `lr_sync_series`, a checkpoint and applying it, on a photo without the keys [handle: `engine\tests\glow.test.ts`].
- Preset files written by `lr_create_preset_from_active` leave Glow out: how Lightroom writes it into a preset has not been observed.

## Observed

Run of 2026-12-27, Lightroom Classic 16.1, throwaway catalog: **WORKED**, 8 of 8 steps, on a raw and a JPEG [handle: `GLOW-348\glow_check.json`]. Started and read by Claude Code; nobody looked at the picture.

- `getRange` gives the ranges and defaults the engine holds, on both photos.
- Two passes were held to 30 a pass: 30, then 48. Every value read back as set.
- The render changed, and revert, Reset and the snapshot each put Glow back.
- A checkpoint made from a photo with Glow 40, style 3 and warmth 20 put all seven values back after a Reset [handle: `GLOW-348\checkpoint.json`]. This was a separate run of the same day, made with the fix from Greptile's review and the plugin of `main` (1.10.0) loaded.
- Glow at 48 with Range 30 changed the dark parts about as much as the bright ones, so it is not only a highlight effect at that setting [inference from the brightness figures below].

### The panel, and the names of the styles

Jim read the panel on 2026-12-27 [stated]: Glow is in Effects, with Amount 0 to 100; Style: Bloom, Diffusion, Halation, Motion, Streak; Range and Spread 0 to 100, default 50; Warmth -100 to 100, default 0; and, only with Motion or Streak, Direction -180 to 180, default 0, and Softness 0 to 100, default 50. All ranges and defaults are the engine's. The menu is alphabetical, so its order does not give the numbers:

| GlowStyle | Name | From |
|---|---|---|
| 0 | Diffusion | Adobe's presets "Dream" and "Sheer" use it; the panel shows Diffusion with "Dream" [stated: Jim, 2026-12-27] |
| 1 | Bloom | Adobe's presets "Soft Bloom" and "Strong Bloom" use it |
| 2 | Halation | the one name left; Adobe's presets "Amber Aura" and "Gentle Aura" use it |
| 3 | Motion | Adobe's presets "Fast Motion" and "Slow Motion" use it; Direction changes the picture |
| 4 | Streak | the other style where Direction changes the picture |

[handle: `GlowStyle` in the .xmp files of `C:\Program Files\Adobe\Adobe Lightroom Classic\Resources\Settings\Premium\Style - Glow`; `GLOW-348\direction_by_style.json`: Direction 0 against 90 changes no pixel value with styles 0, 1 and 2, and about 90 % of them with 3 and 4]

A mask has a Glow slider of its own in Effects, -100 to 100, default 0, and none of the other settings [stated: Jim, 2026-12-27]. The tools do not set it.

## Numbers

| | Raw | JPEG |
|---|---|---|
| Pixels changed by more than 2 levels | 55.94 % | 71.01 % |
| Mean change, bright pixels (192 or more) | 17.19 | 19.67 |
| Mean change, the others | 16.88 | 16.23 |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Jim's. By the go rule: **go** (proposed). Jim's panel checks passed [stated: Jim, 2026-12-27]; how it looks was not judged.
