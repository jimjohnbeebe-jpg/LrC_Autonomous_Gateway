---
report: IMPORT-FILES-411-353
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6), 2026-12-27: purpose, harness, pre-run findings; runs 1 and 2 carried in from the saved results of Jim's runs. The verdict is Jim's."
date: 2026-12-27
---

# A raw and its sidecars, and presets at import (issues #411 and #353)

## Purpose

1. **#411:** do a raw, its `.xmp` and its `.acr` keep one name through an export of the original and an import with `copy_to`? Which sidecars does Lightroom write with an original, and what does a photo look like without its `.acr`?
2. **#353:** are a metadata preset and a Develop preset on the photos an import adds, and is the Develop preset on as it was saved?
3. **#353:** does the import compute a Develop preset's AI masks, or does the photo need `lr_update_ai_settings`?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected and question 3 has a yes or a no. **No-go** when a sidecar is parted from its raw, a preset is missing from an imported photo, or a photo already in the catalog changes.

## Harness

`npm run import-files:check -- --fixtures <folder>` (`engine\src\devtools\import-files-check.ts`, `import-files-check-cli.ts`). It asks nothing. It refuses a catalog not marked as throwaway and a plugin that does not know presets at import. It works on copies of three fixture raws, removes them from the catalog and deletes them.

1. A raw with `.xmp` and `.acr`, and the same raw without its `.acr`, imported with `copy_to`: the files copied, the AI masks, Lightroom's AI status, and how far the two pictures are apart.
2. That raw exported as the original four times (rename, rename, skip, overwrite): each name must have the same set of files.
3. An unknown preset of each kind is refused and copies nothing; a dry run names both presets.
4. A metadata and a Develop preset on three photos, with `copy_to`, a stack, and a second call with `resume_after`; then an import of the same files with another preset, which must change nothing.
5. A Develop preset with AI masks: the masks' digests and AI status right after the import and for up to a minute, before anything is exported. Then a picture before and after `lr_update_ai_settings`, and one of the same raw without the preset. The answer is yes or no only when digests and pictures agree.

Results: `%TEMP%\LrC-AVG\import-files-check\<time>\import_files_check.json`.

## Pre-run findings (Claude Code)

- The import call takes a metadata preset and a Develop preset, both as UUIDs, since 12.5 [handle: API Reference 16.1, `modules\LrCatalog.html:547-551`]. It does not say what happens to AI masks.
- Before the fix, an exported raw renamed to a new name left its `.xmp` under another name, and `copy_to` left the `.acr` behind [handle: `engine\tests\sidecars.test.ts`, 10 of 13 failed on the code before the fix].
- An export of an original wrote a `.nef` and an `.xmp` in Phase 6 [handle: `docs\reports\phase6\automaat-files-check\check.txt`]. Whether it writes the `.acr` is [unverified].
- Lightroom once put presets on at the amount last used when none was given [handle: `docs\reports\phase11\SMALL-ITEMS-357.md` "Observed", run 2]. The import call has no amount, so step 4 records whether the preset came on as saved.
- The steps ran to their end against a made-up Lightroom, for a yes and for a no [handle: `engine\tests\import-files-check.test.ts`]. That shows the harness runs, not what Lightroom does.

## Steps for Jim

1. Quit Claude Desktop: right-click its icon in the taskbar's notification area, then **Quit**.
2. In Lightroom choose **File > Open Catalog** and open the throwaway catalog.
3. Choose **File > Plug-in Manager**, click **LrC-AVG**, click **Reload Plug-in**, then **Done**.
4. In PowerShell, in the repo folder this build is in, run:

   ```powershell
   npm run import-files:check -- `
     --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures
   ```

5. Do not click in Lightroom until the window says `Import files check: WORKED` or `FAILED`.
6. Tell Claude Code "done".

## If something goes wrong

- If it says the catalog is not marked as a throwaway catalog, run `npm run catalog:throwaway`, then step 4 again.
- If it says presets at import need a newer plugin, restart Lightroom, then do step 4 again.
- If Lightroom asks whether to remove photos, click **Remove**.
- If it says `put back: NO`, tell Claude Code. Do not delete anything by hand.

## Observed (Jim)

**Run 1.** Jim ran it on 2026-12-27, 17:20 local, on Lightroom Classic 16.1 with plugin and engine 1.10.0, on a build of the four open pull requests together (`386fd84`). **Headline FAILED, 4 of 5 steps YES, put back YES** [handle: `%TEMP%\LrC-AVG\import-files-check\2026-12-28T01-20-08-498Z\import_files_check.json`].

- **Sidecars, import:** `copy_to` brought the `.xmp` and the `.acr` with the raw. The dry run named both and copied nothing.
- **Sidecars, export:** Lightroom writes an exported original with its `.xmp` and its `.acr`. Over four exports (rename, rename, skip, overwrite) every name kept all three files.
- **The raw without its `.acr`:** the same two AI mask digests, nothing to update, and a picture 0.1 of 255 apart.
- **Presets:** the unknown ones were refused and copied nothing. "AI Dreamy Spring Sunrise" and the metadata preset "AVG check" were on all three photos, the Develop preset with the values it was saved with. The import of files already in the catalog changed nothing.
- **AI masks at import: not answered.** The step used the preset "Pop" (Adaptive: Subject) on a photo in which Lightroom finds no subject, so there was no mask to compute: `lr_update_ai_settings` answered that the mask found nothing, and the pictures with and without the preset were the same. For 62 s after the import the mask had no digest and Lightroom said it needed an update. After an export it no longer said so.

**Run 2.** The same command; step 5 now takes a Sky preset, and Lightroom masks a sky on this photo [handle: [DEVELOP-WRITE-394.md](DEVELOP-WRITE-394.md), case "sky"]. The step also counts a mask that the first export computed as one the import did not compute. Expected before the run [inference]: no digest until the export or `lr_update_ai_settings`, so the answer is **no**.

Jim ran it on 2026-12-27, 18:10 to 18:13 local, on Lightroom Classic 16.1 with plugin and engine 1.10.0, on the combined test build `b542797` (from the main folder's git reflog; the result file records no commit). **Headline WORKED, 5 of 5 steps YES, put back YES** [handle: `%TEMP%\LrC-AVG\import-files-check\2026-12-28T02-10-24-105Z\import_files_check.json`].

- **Steps 1 to 4:** as in run 1. The raw without its `.acr` again had the same two mask digests and a picture 0.1 of 255 apart.
- **AI masks at import: no.** The import with "Blue Drama" (Adaptive: Sky) took 1.3 s. In all 31 reads, from 1.3 s to 61.9 s after it, the mask had no digest and Lightroom said it needed an update.
- **The first export computed the mask:** after it the mask had a digest and nothing needed an update. `lr_update_ai_settings` then answered `unchanged`. It was not tried before an export, so this run does not show it computing the mask.

**Issue #424, both open questions**, Lightroom 16.1, 2026-12-29 [reported by the parity lead thread from `run-2026-12-29T05-31-19-470Z`; the file was not opened here]: `npm run parity:auto`, check `import-presets-424`, **WORKED** in 26.5 s.

- **The strength last used does not carry over.** "AI Dreamy Spring Sunrise" was used at 40 percent on one photo and then given at import: the new photo got it as saved (share 1 for contrast, highlights, shadows, clarity, vibrance and saturation).
- **`lr_update_ai_settings` right after the import computes the masks.** "Blue Drama": the import had not computed its sky mask; the update did, in 6.9 s, before any export or render.

## Numbers

| Question | Run 1 | Run 2 |
|---|---|---|
| Files Lightroom writes with an original | `.nef`, `.xmp`, `.acr` | the same |
| Difference without the `.acr` (0 to 255) | 0.1 | 0.1 |
| The Develop preset came on as saved | yes, on three photos | yes, on three photos |
| AI masks computed by the import | not answered | no |
| Difference before and after `lr_update_ai_settings` | 0, nothing to mask | 0, the export had computed it |
| Difference with and without the preset | 0 | 6.07 |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

_Jim's._ Suggested, by the go rule: #411 go; #353 go.

## Consequences / open questions

- The tool text of `lr_import_photos` and the README say that a preset comes on as saved, also after a use at another strength, and that `lr_update_ai_settings` computes its AI masks after the import. Seen with one preset each.
- An overwriting export leaves an older `.acr` in the folder when the new export has none; now issue #423. Not seen in run 1, where every export had one.
