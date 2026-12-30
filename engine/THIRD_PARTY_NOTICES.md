# Third-party notices: LrC-AVG engine

Parts of the engine are derived from **Automaat/lightroom-mcp** (https://github.com/Automaat/lightroom-mcp), commit `a160e7aa250b3264694d88e51418f7f512f417de`, which stood unmodified in the repository at `vendor\automaat\` until 2026-12-30 and stays in its git history. The repo survey is `docs\AUTOMAAT_SURVEY.md`.

| File in the engine | Derived from | What was taken |
|---|---|---|
| `src/bridge/client.ts` | `server/src/plugin-socket.ts`, `server/src/dispatcher.ts` | The TCP client to the plugin's two listeners, with reconnect; the id-correlated table of pending requests, with per-request timeouts. |
| `src/mcp/main.ts` | `server/src/index.ts` | Exiting when stdin ends, so an orphaned engine does not keep the plugin's sockets. |
| `src/params/develop-range.ts` | `plugin/LightroomMCP.lrplugin/HandlerDevelopRange.lua` at `c1cda03` | Trying a slider name with and without the `2012` suffix. |

The plugin's derived files are listed in `plugin\LrC-AVG.lrplugin\THIRD_PARTY_NOTICES.md`.

### Later upstream commits (engine 0.15.0, plugin 0.10.0)

Three commits made upstream after the snapshot were rewritten into this project's patterns (photos by uuid, `lr_` tools, zod-checked arguments, before/after read-back) for GitHub issue #60 [stated: Jim, 2026-10-03, "Keyword hierarchy, set_gps, MCP SDK 1.32.0" plus the bind-failure log line]. No upstream file was copied; the snapshot stayed at `a160e7a`. Same MIT licence and copyright as below.

| Upstream commit | What was taken | Files here |
|---|---|---|
| `11c0b9332cc9547e3cafcfdfc52ab8931c11ec2d` (#246, "address keywords by hierarchy path") | Keywords named by a `\|`-separated path, missing levels created one write gate per depth, names compared case aside, a sorted depth-first listing of the tree | `src/library/keywords.ts`, `src/mcp/tools-catalog.ts`, `src/mcp/defs-catalog.ts` (`lr_set_keywords`, `lr_list_keywords`); plugin `KeywordTree.lua`, `Library.lua` |
| `9ba2ed613bfef1a1c76b89404694632bde04deaa` (#247, "add set_gps tool") | Writing a photo's position with `setRawMetadata("gps", { latitude, longitude })`, range-checked | `src/mcp/tools-catalog.ts`, `src/mcp/defs-catalog.ts` (`lr_set_gps`), `src/library/write.ts`; plugin `Library.lua` |
| `923f27d29a61f66b4690ee82a2a8373d01544a9d` (#236, "diagnose hijacked plugin ports"), the plugin half only | Logging a socket's "failed to open", throttled to once per 10 s per socket, naming the port and the likely holder | plugin `Sockets.lua` |
| `76c350f6426f364aa63b77db588513682610a18d` (#518, "keep retrying a listener that closes while binding") | Clearing the rebind flags before the bind, and a pause before the next one | plugin `Sockets.lua` |
| `070695c051b8e7349c22eb6f18cc64e346a5a69b` (#483, "stop server loop at Lightroom quit") | Stopping the server from `LrShutdownApp` | plugin `PluginShutdown.lua` |
| `92b0b555629868e28e245844bdc0d5cab5ca60f3` (#192, "Lightroom round-trip v2") as of `1040453a5db79e42d44dbd33d1ca9dd549f2bde0`, and `efce08f7715f6024e3ec7a170237f20909b30e3f` (#313, "recompute AI masks on preset or copy"), for GitHub issue #215 | Listing presets with plugin checkpoints as their own scope, choosing one by uuid (aliases of one uuid as one preset) or by an unambiguous name, comparing two without the mask ids renewed on every read, a checkpoint through `addDevelopPresetForPlugin` refused over an existing name, exporting a preset's file without overwriting and with its extension, and the AI-mask recompute in a write gate of its own, never through `applyDevelopPreset`'s argument | `src/presets/lightroom.ts`, `apply.ts`, `checkpoint.ts`, `export.ts`, `src/params/preset-read.ts`, `src/mcp/tools-presets.ts`, `src/mcp/defs-presets.ts`; plugin `Presets.lua` |
| `1040453` (GitHub issue #218; upstream PRs #249, #258, #264, #265, #272, #294, #406, #408, #413, #417, #418, #420, #425) | The Library search filters as findPhotos entries; colour labels; the creator, copyright, location and accessibility fields; rename and subtree removal of keywords; the folder list; smart collections, delete, collections by name with ambiguous names refused; the metadata export; the import file types; the plug-in metadata fields `aiScore` and `aiReason` (#419) | `src/library/search.ts`, `src/library/metadata.ts`, `src/library/files.ts`, `src/mcp/tools-collections.ts`, `src/mcp/tools-keywords.ts`, `src/mcp/tools-export-metadata.ts`, `src/mcp/defs-organize.ts`, `src/mcp/tools-ai-metadata.ts`; plugin `CollectionEdit.lua`, `Folders.lua`, `KeywordEdit.lua`, `Metadata.lua`, `MetadataDefinition.lua`, `PluginMetadata.lua` |
| `b7c2ad157d7fddc79c747971539bf89502496d90` (#464, "pair RAW+JPEG files on import") and `c01bb3ceb7f1dd7859691e7313b7ba56432d79cf` (#467, the single-file check by the names on disk), for GitHub issue #283 | A JPEG left out of an import when a non-DNG raw has exactly its name, the raw extensions that count, a single paired JPEG refused naming its raw, `separate_jpegs` and `skipped_sidecar_jpegs`; the catalog query of `tests/e2e/live/raw-jpeg-pairs.mjs` | `src/library/raw-jpeg.ts`, `src/library/files.ts`, `src/mcp/tools-files.ts`, `src/mcp/defs-files.ts`, `src/devtools/import-check-cli.ts` |

### Develop parity (GitHub issue #214, epic #207)

Rewritten from upstream at `1040453` (2026-10-26; PRs #405, #407, #410, #411, #412), not copied; same MIT licence and copyright as below.

| Upstream | What was taken | Files here |
|---|---|---|
| `server/src/tool-contracts.ts` `apply_auto_adjustments`, `reset_develop_adjustments`, `set_process_version`, `list/create/apply/delete_develop_snapshot`, `create_virtual_copies` | The tools' scope: Auto Tone / Auto WB, Reset with `confirm`, Version 1-6 with masked downgrades refused, snapshots by id, up to 25 virtual copies with an optional name, per-photo outcomes within a time budget | `src/mcp/tools-develop.ts`, `src/mcp/tools-snapshots.ts`, `src/mcp/defs-develop.ts`; plugin `DevelopTools.lua`, `Snapshots.lua`, `Copies.lua` |
| `plugin/LightroomMCP.lrplugin/DevelopSession.lua` | One photo at a time in Develop, the view (module, sources, selection) put back | plugin `DevelopSession.lua` (out of `Denoise.lua`, which ported PR #288 for issue #190) |
| `server/src/tool-contracts.ts` `set_develop_settings`, `undo_last_step`, `remove_photos_from_catalog` (PR #424); `HandlerUndo.lua`, `HandlerRemoveFromCatalog.lua` (decisions D1-D3 of epic #207) | Develop settings by SDK key; one global undo behind `confirm`; removal from the catalog behind `confirm` and LrC 14.3, 100 photos at most, a master refused without all its virtual copies, the selection checked before and after | `src/params/sdk-passthrough.ts`, `src/mcp/tools-develop.ts`, `src/mcp/tools-remove.ts`, `src/mcp/defs-develop.ts`; plugin `DevelopTools.lua`, `Remove.lua` |

### Issue #216 (metrics and preview parity), from upstream commit `1040453`

Rewritten, not copied, in this project's patterns (sharp decodes; the preview crosses as a file):

| Upstream file at `1040453` | What was taken | Files here |
|---|---|---|
| `server/src/photo-stats.ts` (`photoStats`) | The sharpness definition: four-neighbour Laplacian variance of the Rec. 709 luma after area resampling to a 512 px long edge | `src/metrics/sharpness.ts` |
| `plugin/LightroomMCP.lrplugin/HandlerPreview.lua` | The image limits (3.5 MB, 2000 px) checked against `src/mcp/image-cap.ts`; the thumbnail request held until its first callback, with a 20 s wait | `src/mcp/image-cap.ts`, plugin `Preview.lua` (`thumbnailPreview`) |

### Issue #190 (PR #191, engine 1.1.0) and issue #219, from upstream PRs after the snapshot

Rewritten, not copied; same MIT licence and copyright as below.

| Upstream commit (PR) | What was taken | Files here |
|---|---|---|
| `336c77d` (#259, `get_photo_preview`) | A preview of any catalog photo by uuid, without selecting it | `src/mcp/tools-context.ts`, `src/preview/service.ts` (`lr_get_preview` `uuid`) |
| `05b7a39` (#288, `apply_denoise`) | AI Denoise one photo at a time in Develop, the amount read back, about 10 s per photo | `src/mcp/tools-denoise.ts`; plugin `Denoise.lua` |
| `2abacea` (#324) and `0e9efcb` (#334), range masks | The colour range and depth range component fields | `src/params/mask-range.ts`, `src/params/mask-table.ts` |
| `d102ced` (#326, brush masks from strokes) | Brush components written from strokes, the radius as a fraction of the long edge | `src/params/mask-brush.ts`, `src/params/mask-table.ts` |
| `server/src/skill-prompt.ts` at `1040453` (#219) | The shape of an MCP prompt that carries the usage text | `src/mcp/prompts.ts` |

### Issue #210, from upstream PRs after the snapshot

Rewritten, not copied; same MIT licence and copyright as below. Nothing of these was ported into the plugin.

| Upstream commit (PR) | What was taken | Files here |
|---|---|---|
| `2acd90c` (#339, "take stored Lab in color ranges") | A colour range's sample as l, a, b written verbatim and read back; its 14 Lightroom-authored samples as test data | `src/params/mask-range.ts`, `src/params/mask-summary.ts`, `tests/params-mask-color.test.ts` |
| `c695468` (#341, "copy a color range sample") | `copy_sample_from`: the stored sample, pin and amount of one colour range with exactly one sample point, refused for anything else | `src/params/mask-range.ts` (`colorRangeOf`, `copiedSample`), `src/params/mask-ops.ts` (`withCopiedSample`), `src/session/masks.ts` |
| `plugin/LightroomMCP.lrplugin/ImageFrame.lua` at `1040453` (`e1ca0c6`, #331) | The four mirrored orientation codes' mapping between the displayed and the stored frame | `src/params/crop-frame.ts` |
| `f58f22e` (#345, "accept omitted zero local adjustments") | A `Local` field written 0 and missing from the read-back counts as equal | `src/params/mask-table.ts` (`covers`) |

### Issue #217, from upstream PRs after the snapshot

Rewritten, not copied; same MIT licence and copyright as below. The plugin side is in `plugin\LrC-AVG.lrplugin\THIRD_PARTY_NOTICES.md`.

| Upstream commit (PR) | What was taken | Files here |
|---|---|---|
| `6028491` (#320, "delete masks from photos") | `delete_empty_masks`: Lightroom's own clean-up of empty masks on photos named by id, outside Develop | `src/mcp/tools-develop.ts` (`deleteEmptyMasks`), `src/mcp/defs-develop.ts` |
| `bccec44` (#318, "invert a mask in place or as copy") | The inverted copy beside the mask, its local adjustments kept; here built on the mask table, not through `duplicateAndInvertMask` | `src/params/mask-copy.ts`, `src/params/mask-ops.ts`, `src/session/mask-parts.ts` (`putBackPart`) |
| `581ad7c` (#328, "set mask tone curve and point color") | Point Color swatch fields, their ranges and order, up to 8 swatches; the mask's local curves as 2-32 input/output pairs 0-255 under `local_Maincurve`, `local_Redcurve`, `local_Greencurve`, `local_Bluecurve`; both through `LrDevelopController` on the mask selected in Develop (the plugin side: `MaskControl.lua`, `MaskSwatches.lua`) | `src/params/mask-point-colors.ts`, `src/params/mask-controller.ts`, `src/params/mask-summary.ts`, `src/session/mask-controller.ts`, `src/mcp/defs-masks.ts` |
| `e69320d` (#340, "brush feather, density and erase"), `BrushStrokes.lua` and `BrushFeather.lua` at `1040453` | The feather curve (radius scale and CenterWeight by feather), density as MaskValue, an erase stroke as MaskValue 0, the "h" dab token, strokes appended to a brush, Size not offered | `src/params/mask-brush.ts`, `src/params/mask-build.ts` |

### Issue #286 and the December 2026 comparison, from upstream commits up to `c1cda03` (v0.32.0)

Rewritten, not copied; same MIT licence and copyright as below. The plugin side is in `plugin\LrC-AVG.lrplugin\THIRD_PARTY_NOTICES.md`.

| Upstream commit (PR) | What was taken | Files here |
|---|---|---|
| `9a658e6` (#545, "verify reset_develop_adjustments") | The settings a Reset is checked against, and that one which moved to another value counts as reset | `src/params/reset-check.ts`, `src/mcp/tools-develop.ts` (`resetOutcome`); plugin `DevelopTools.lua` |
| `4a32e33` (#506, "select photos in their own folder before All Photographs"), `4bb9dfe` (#481, "select removals in photo folders") | The photos' own folders as the source before All Photographs, refused when missing on disk | plugin `Folders.lua`, `DevelopSession.lua`, `Remove.lua` |
| `e508895` (#563, "normalize import paths and localized process versions"), the label only | A process-version label that is not English | plugin `DevelopTools.lua` |

### Issue #309 group 1, from upstream at `c1cda03` (v0.32.0)

Rewritten, not copied; same MIT licence and copyright as below. The plugin side is in `plugin\LrC-AVG.lrplugin\THIRD_PARTY_NOTICES.md`.

| Upstream file | What was taken | Files here |
|---|---|---|
| `HandlerCollections.lua` (`getSmartCollectionRules`, `setSmartCollectionRules`, `renameCollection`, `moveCollection`, `deleteCollectionSet`), `HandlerSearch.lua` (`savedFilters`) at `c1cda03` | Editable only when the rules decode to our filters and encode back the same; the id stays; the contents of a set listed again in the gate that deletes them | `src/library/search-rules.ts`, `src/mcp/tools-collection-edit.ts`, `src/mcp/tools-collections.ts`; plugin `CollectionTree.lua`, `CollectionEdit.lua` |
| `HandlerMetadataPresets.lua`, `HandlerKeywords.lua` (`setKeywordSynonyms`), `HandlerMetadata.lua` (`rightsUsageTerms`, `copyrightInfoUrl`, `creatorUrl`) at `c1cda03` | Only a preset of the current listing is applied, an ambiguous name refused; a synonym list replaced or changed, compared case aside, read back | `src/mcp/tools-metadata-presets.ts`, `src/mcp/tools-keywords.ts`, `src/library/metadata.ts`; plugin `MetadataPresets.lua`, `KeywordEdit.lua`, `Metadata.lua` |
| `HandlerRotation.lua`, `HandlerSmartPreviews.lua`, `HandlerCatalog.lua` (`getCatalogInfo`), `HandlerFolders.lua` (`resolvePhotoIds`), `HandlerSearch.lua` (`resolvePhotoUuids`) at `c1cda03` | The quarter-turn table, mirrored frames included, and never repeating a turn; Smart Preview states and one build at a time per original; names matched exactly into resolved, ambiguous and missing; refusing another catalog | `src/library/rotation.ts`, `src/library/by-name.ts`, `src/mcp/tools-photos.ts`; plugin `Rotate.lua`, `SmartPreviews.lua`, `CatalogInfo.lua` |
| `ExportPresets.lua`, `ExportSettings.lua`, `HandlerPublish.lua` at `c1cda03` | The `.lrtemplate` grammar and that a preset file is parsed, never run; where the preset folders are; which settings must have which type and that only Hard Drive presets can be carried; the publish status of a photo | `src/library/lrtemplate.ts`, `src/library/export-presets.ts`, `src/library/export-preset-args.ts`; plugin `Publish.lua` |

### Issue #309 group 2, from upstream at `c1cda03` (v0.32.0)

Rewritten, not copied; same MIT licence and copyright as below.

| Upstream file | What was taken | Files here |
|---|---|---|
| `HandlerLensBlur.lua`, `HandlerMaskPointColors.lua` (the photo's own swatches), `HandlerSpots.lua` at `c1cda03` | The controller parameters and the stored field each fills, the focus range's four numbers, Lens Blur on before its values; judging a change by the stored settings; opacity on heal spots only | `src/params/develop-panels.ts`, `src/mcp/tools-develop-panels.ts`, `src/mcp/defs-develop-panels.ts`; plugin `LensBlur.lua`, `PointColors.lua`, `Spots.lua` |
| `UprightGuides.lua`, `HandlerUpright.lua`, `server/src/tool-contracts.ts` (`set_upright_guides`) at `c1cda03` | The stored form of a guide and its key names, 2-4 guides at least 0.02 long, the read-back within 1e-6 | `src/params/upright.ts`, `src/mcp/tools-upright.ts`; plugin `Upright.lua` |
| `HandlerStyleSummary.lua`, `HandlerMaskBatch.lua`, `HandlerMaskVisibility.lua`, `server/src/tool-contracts.ts` (`export_develop_settings`) at `c1cda03` | The ISO buckets, the defaults and the median of an even count; one AI mask on many photos; hiding one component; Develop settings in a file | `src/params/settings-summary.ts`, `src/mcp/tools-develop-summary.ts`, `src/mcp/tools-mask-batch.ts`, `src/params/mask-combine.ts`, `src/mcp/tools-export-metadata.ts` |

### Issue #309 group 3, from upstream at `c1cda03` (v0.32.0)

Rewritten, not copied; same MIT licence and copyright as below.

| Upstream file | What was taken | Files here |
|---|---|---|
| `server/src/duplicate-groups.ts` (`hashPreview`, `groupSamples`, `rankGroup`) at `c1cda03` | The 64-bit difference hash; groups in which every pair is within both limits; the ranking and its reasons to review | `src/metrics/dhash.ts`, `src/mcp/tools-duplicates.ts` |
| `server/src/correction-features.ts`, `server/src/corrections.ts` at `c1cda03` | Finding dark spots, a tilted horizon and two verticals in a preview, with the thresholds; the marks on the image | `src/metrics/correction-features.ts`, `src/preview/overlay.ts`, `src/mcp/tools-corrections.ts` |
| `HandlerCompareEdits.lua`, `server/src/comparison.ts`, `server/src/reference-jpeg.ts` at `c1cda03` | Variants on temporary virtual copies removed again, a photo with AI masks refused, a local reference JPEG | `src/mcp/tools-compare-edits.ts`, `src/mcp/compare-copies.ts`, `src/preview/reference.ts` |
| `BatchReview.lua`, `server/src/batch-review.ts` at `c1cda03` | A dry run per photo, and an approval bound to it and good once | `src/mcp/tools-develop-review.ts` |

### Issue #309 group 4, from upstream at `c1cda03` (v0.32.0)

Rewritten, not copied; same MIT licence and copyright as below.

| Upstream file | What was taken | Files here |
|---|---|---|
| `HandlerAudit.lua` at `c1cda03` | The eight checks; paging with a kept scan and a time limit; saying which checks could not run | `src/library/audit.ts`, `src/mcp/tools-audit.ts`; plugin `Audit.lua` |
| `OperationStatus.lua` at `c1cda03` | Remembering in the plugin how the last writes went, never forgetting a running one | plugin `Writes.lua` |

### Issue #297, from an upstream PR after the snapshot

Rewritten, not copied; same MIT licence and copyright as below.

| Upstream commit (PR) | What was taken | Files here |
|---|---|---|
| `3f4bc5f` (#495, "allow guarded mask-geometry writes on Lightroom Classic 16.0") | That the missing depth sample does not mark a photo without a depth map on Lightroom Classic 16.0; upstream refuses a depth range there, here the pass carries a warning | `src/bridge/lightroom.ts` (`maskVersionWarnings`), `src/session/masks.ts` |

npm dependencies keep their own licences; they are listed with their versions in `docs\DEPENDENCIES.md`.

## Automaat/lightroom-mcp licence

```
MIT License

Copyright (c) 2026 Marcin Skalski

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
