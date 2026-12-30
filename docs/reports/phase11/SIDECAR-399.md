---
report: SIDECAR-399
phase: "11"
status: "WORKED on 2026-12-29 (second run)"
authored_by: "Claude (project thread \"Build parity file and export features\", Opus 5.6): purpose, harness, pre-run findings, 2026-12-29."
date: 2026-12-29
---

# The `.xmp` beside a raw, read and compared (#399)

## Purpose

Jim chose A: only read and compare `.xmp` files beside raws; no changing, no restoring [stated: Jim, 2026-12-29, through the parity lead thread]. The export half of the issue is in PR #463 (`FILES.md`).

1. Does `lr_read_sidecar` read an `.xmp` that Lightroom 16.1 wrote, and find nothing different beside the photo it was exported from?
2. After one more edit in the catalog, does it name exactly that setting, with both values?
3. Are the raw and the `.xmp` left as they were?

PHASES.md has no rule for an issue check; proposed [inference]: **go** when the run says WORKED.

## Harness

`npm run parity:auto -- --fixtures <folder> --only sidecar-399` (`engine\src\devtools\parity\auto\sidecar-399.ts`). It asks nothing. It imports a copy of `20260907-_OZ80093.NEF`, edits it, exports it as an original, and copies the exported `.xmp` beside its own photo. `20260906-_OZ80005` (`.NEF`, `.xmp`, `.acr`) is only read.

| Step | Expected |
|---|---|
| no `.xmp` beside the photo | `no_sidecar` |
| the exported original, by its path | exposure 0.35 and the curve of the edit |
| the exported `.xmp` beside the photo | no Develop setting differs; what is only in the catalog and what was not compared goes into the findings |
| exposure set to -0.6 in the catalog | `exposure` alone differs, 0.35 in the file, -0.6 in the catalog |
| hashes | raw and `.xmp` unchanged |
| the raw with masks | the masks counted, the `.acr` listed |

## Pre-run findings

- What is compared: every key of the catalog's own settings table that the file has too. A number is the same when it rounds to the file's decimals. The profile goes by its id and amount, curves point by point. Masks go by number only, and with an `.acr` beside the `.xmp` not at all; Point Color, spots and Lens Blur only by whether each side has any. Each of these is named in `not_compared` [handle: `engine\src\presets\sidecar.ts`; `engine\tests\read-sidecar.test.ts`].
- That the names in an `.xmp` are those of `getDevelopSettings()` is seen for presets only [handle: `engine\tests\fixtures\presets\reference-2.lrc15.xmp`]; for a sidecar the first run bears it out ("Observed"). A key only one side has is listed (`only_in_catalog`, `only_in_file`, or by name in `not_compared`), so a wrong name would show up there.
- With As Shot white balance on both sides, temperature and tint are left out: Lightroom gives none for a raw just imported [handle: `docs\reports\phase11\DEVELOP-309.md` "Run 1"].
- The reader refuses a DOCTYPE, so no entity can be defined and nothing outside the file is read; also a link, a file over 8 MB and text that is not UTF-8 [handle: `engine\tests\read-sidecar.test.ts`]. The file is found by the photo's own name, as the import does [handle: `engine\src\library\import-copy.ts` `sidecarsOf`].
- A virtual copy is compared with its original's file, and the answer says it is a copy: Lightroom keeps no `.xmp` for one [handle: GitHub issue #399, "Virtual copy portability"].
- That a keyword's parents may be written into the file is [inference]; they are not counted as a difference.
- If Lightroom's "Automatically write changes into XMP" is on, Lightroom itself rewrites the `.xmp` during the check, and the hash step fails for that reason [inference].

## Observed

2026-12-29, Lightroom Classic 16.1, PR #476 at 3021027: **FAILED** [reported from the run on Jim's PC by the parity lead thread; the result file was not opened here]. Two causes:

1. The check gave `lr_set_develop_settings` the engine's names (`exposure`), and the tool takes Lightroom's own keys. Nothing was written, and the check did not look at the answer. It now writes the keys, reads them back and stops when one was not taken.
2. The tool gave two false differences. The lead thread repeated the steps from a script with the right keys:
   - `PointColors`: the file holds one entry of nineteen times -1.000000 where Lightroom gives an empty list. Such an entry now counts as none.
   - `ToneCurveName2012`: "Custom" in the file, "Linear" from the plug-in after the curve was written through it. The name is no longer compared; the curve is.

What that script saw besides:

| Question | Seen |
|---|---|
| the `.xmp` by its path | exposure 0.35, contrast 12, orange saturation -8, sharpening 55 and the curve, as written |
| after exposure -0.6 in the catalog | 0.35 in the file, -0.6 in the catalog |
| only in the catalog | ten, all defaults of effects that were off: `lens.corrections_enable` true; `glow.directional_softness`, `range`, `spread` 50, `style` 1; `grain.frequency` 50, `size` 25; `vignette.feather`, `midpoint` 50, `style` 1 |
| only in the file | none |
| not compared | `ColorVariance` (one entry, -50.000000) and `RawFileName`; the second is a name, not a setting, and is no longer listed |

These steps WORKED in the run itself: no `.xmp` beside the photo; nothing was written; the raw with masks (5 counted, the `.acr` listed).

**Second run**, 2026-12-29, PR #476 at 32ee7c9: **WORKED** [reported by the parity lead thread; `run-2026-12-29T05-43-22-034Z` was not opened here].

## Consequences

An `.xmp` names its settings as `getDevelopSettings()` does, as far as these photos show. A photo with Point Color swatches, spots or Lens Blur has not been compared in Lightroom yet.
