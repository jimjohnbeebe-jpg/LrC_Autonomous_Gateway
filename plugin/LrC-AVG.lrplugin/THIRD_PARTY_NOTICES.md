# Third-party notices: LrC-AVG Lightroom plugin

Parts of this plugin are derived from **Automaat/lightroom-mcp** (https://github.com/Automaat/lightroom-mcp), commit `a160e7aa250b3264694d88e51418f7f512f417de`, which stood unmodified in the repository at `vendor\automaat\` until 2026-12-30 and stays in its git history. The repo survey is `docs\AUTOMAAT_SURVEY.md`.

| File in this plugin | Derived from | What was taken |
|---|---|---|
| `Json.lua` | `plugin/LightroomMCP.lrplugin/JSON.lua` | The encoder/decoder structure, the UTF-8 code-point and surrogate handling. Escaping, number output and error handling changed; see the file header. |
| `Bridge.lua` | `plugin/LightroomMCP.lrplugin/PluginInfoProvider.lua` (lines 87-127, 313-319, 384-589) | The dual `LrSocket` pattern: callbacks set flags and a monitor loop acts on them, the generation-guarded rebind of a socket, and the rebind of the send socket on a new receive-side client. The per-start token written to a file in the home folder and checked on every command. |
| `PluginInit.lua` | `plugin/LightroomMCP.lrplugin/PluginInit.lua` | Starting the server in its own function context from the init script. |
| `Preview.lua` | `plugin/LightroomMCP.lrplugin/HandlerExport.lua` (lines 71-104) | The `LrExportSession` settings for a JPEG in a chosen folder without a collision prompt, as spike S1 ran them (`plugin\spikes\S1.lrplugin\S1Run.lua`). |

From upstream commits after the snapshot (plugin 0.10.0, GitHub issue #60), rewritten, not copied; the commits are listed in `engine\THIRD_PARTY_NOTICES.md`:

| File in this plugin | Derived from | What was taken |
|---|---|---|
| `KeywordTree.lua`, `Library.lua` (`setKeywords`, `listKeywords`) | `KeywordTree.lua`, `HandlerKeywords.lua`, `HandlerOrganization.lua` at `11c0b93` | Keyword paths with `\|`, missing levels created one write gate per depth, case-aside matching, the sorted depth-first walk. |
| `Library.lua` (`setGps`) | `HandlerMetadata.lua` at `9ba2ed6` | `setRawMetadata("gps", { latitude, longitude })` in a write gate, with range checks. |
| `Sockets.lua` (`logBindFailure`) | `PluginInfoProvider.lua` at `923f27d` | The throttled log line for a socket that failed to open. |
| `Sockets.lua` (`bindAgain`) | `PluginInfoProvider.lua` at `76c350f` (PR #518) | Clearing the rebind flags before the bind, and a pause before binding again after a bind that closed at once. |
| `PluginShutdown.lua` | `PluginShutdown.lua` at `070695c` (PR #483) | Stopping the server from `LrShutdownApp` and calling `doneFunction` at once. |
| `Presets.lua` | `HandlerDevelop.lua` at `1040453` (preset handlers from `92b0b55`, the AI-mask note from `efce08f`) | Listing `developPresetFolders` and `getDevelopPresetsForPlugin` presets, a plain copy of `getSetting()`, `applyDevelopPreset` with `_PLUGIN` for a checkpoint and without `updateAISettings`, `addDevelopPresetForPlugin` refused over an existing name. |
| `Preview.lua` (`thumbnailPreview`, issue #216) | `HandlerPreview.lua` at `1040453` | `requestJpegThumbnail` held until its first callback, polled with `LrTasks.sleep`, within a 20 s wait. |
| No file here: `import_photo` is given the paths the engine chose (GitHub issue #283) | `HandlerImport.lua` at `b7c2ad1` (PR #464) and `c01bb3c` (PR #467) | Taking a RAW+JPEG pair as one photo at import, done in the engine: `engine\src\library\raw-jpeg.ts`. |

From upstream commit `05b7a39` (PR #288; GitHub issue #190, plugin 1.1.0), rewritten, not copied:

| File in this plugin | Derived from | What was taken |
|---|---|---|
| `Denoise.lua` | `HandlerDevelop.lua` at `05b7a39` (`apply_denoise`) | AI Denoise through `LrDevelopController` on the photo active in Develop, one photo per command, the amount read back. |

From upstream at `1040453` (2026-10-26; GitHub issue #214), rewritten, not copied:

| File in this plugin | Derived from | What was taken |
|---|---|---|
| `DevelopSession.lua` (used by `Denoise.lua`) | `DevelopSession.lua` | One photo at a time in Develop: select it alone, retried, through All Photographs when outside the source; the module, sources and selection put back. |
| `DevelopTools.lua` | `HandlerDevelop.lua` (`applyAutoAdjustments`, `resetDevelopAdjustments`, `setProcessVersion`) | Auto Tone / Auto WB with the settle wait (2 s, 1 s still, 8 s), Reset, `getProcessVersion`/`setProcessVersion` with "Version N" and the masked-downgrade refusal. |
| `Snapshots.lua` | `HandlerSnapshots.lua` | Listing, applying in Develop and deleting snapshots by id, with the deletion read back. |
| `Copies.lua` | `HandlerVirtualCopies.lua` | One virtual copy per photo with an optional name, the selection and source put back. |

From upstream commit `1040453` (plugin 1.5.0, GitHub issue #218), rewritten, not copied:

| File in this plugin | Derived from | What was taken |
|---|---|---|
| `CollectionEdit.lua` | `HandlerCollections.lua` (`createSmartCollection`, `deleteCollection`, `getCollectionPhotos`) | A smart collection from a search descriptor; deleting a collection in a write gate; a smart collection's `getPhotos` outside the read gate (also in `Library.lua`, `Transfer.lua`). |
| `Folders.lua` | `HandlerFolders.lua` (`listFolders`) | The depth-first folder walk from `getFolders` with each folder's own photo count. |
| `KeywordEdit.lua` | `HandlerKeywords.lua` (`renameKeyword`), `HandlerOrganization.lua` (`removeKeywordSubtree`) | Rename by `setAttributes({ keywordName })`, the sibling clash check, the case-only rename through a temporary name; the subtree's photos for a catalog-wide removal. |
| `MetadataDefinition.lua`, `PluginMetadata.lua` | `AiMetadataDefinition.lua`, `HandlerAiMetadata.lua` | The private fields `aiScore` and `aiReason` (schema version 1) and writing them with `setPropertyForPlugin`, nil to clear. |
| `Metadata.lua` (`setIptc`, `setColorLabel`) | `HandlerMetadata.lua` (`setMetadata`, `setLocation`), `HandlerOrganization.lua` (`setColorLabel`) | The creator, copyright, location and accessibility keys, the 13.2 accessibility gate, `colorNameForLabel`. |

From upstream at `1040453` (plugin 1.6.0, GitHub issue #217), rewritten, not copied; the commits are listed in `engine\THIRD_PARTY_NOTICES.md`:

| File in this plugin | Derived from | What was taken |
|---|---|---|
| `MaskClean.lua` | `HandlerMaskDelete.lua` (`deleteEmptyMasks`) | `catalog:deleteAllEmptyMasks` with the photos always passed, in a write gate, checked to exist first. |
| `MaskControl.lua` | `MaskSelection.lua`, `HandlerMaskCurves.lua`, `MaskCurves.lua`, `MaskSettle.lua` (commit `581ad7c`, #328) | Selecting a mask by id in Develop (listed by `getAllMasks`, Masking opened, `selectMask` again each second until it reads selected, the mask before put back); a local curve set with `setValue` and confirmed by `getValue` within 1, tried twice, every curve put back on a failure, `stopTracking(true)`, the wait for the photo's settings to change. Here the names and values come from the engine. |
| `MaskSwatches.lua` | `HandlerMaskPointColors.lua`, `MaskPointColors.lua` (commit `581ad7c`, #328) | Point Color add, update, delete and clear through the `*PointColorSwatch` calls with `isForMasking`, each confirmed by `getValue("local_PointColors")` within 0.01, a swatch Lightroom did not keep deleted again or put back. Here the field names come from the engine. |

From upstream at `1040453` (decisions D1-D3 of GitHub epic #207; issues #214, #218), rewritten, not copied:

| File in this plugin | Derived from | What was taken |
|---|---|---|
| `DevelopTools.lua` (`setSettings`, `undoLastStep`) | `HandlerDevelop.lua` (`setDevelopSettings`), `HandlerUndo.lua` (`undoLastStep`) | Writing Develop settings by SDK key; one `LrUndo.undo()` behind `confirm`, answering `undone` and `can_undo`. |
| `Remove.lua` | `HandlerRemoveFromCatalog.lua` (`removePhotos`, PR #424) | `LrSelection.removeFromCatalog` behind `confirm` and the 14.3 check, 100 photos at most, a master refused without all its virtual copies, the Library grid on All Photographs, the selection read back as exactly the photos before and the removal waited for after, the surviving selection put back. |

From upstream commits up to `c1cda03` (v0.32.0; GitHub issue #286 and the December 2026 comparison), rewritten, not copied; the commits are listed in `engine\THIRD_PARTY_NOTICES.md`:

| File in this plugin | Derived from | What was taken |
|---|---|---|
| `Folders.lua` (`of`), used by `DevelopSession.lua` and `Remove.lua` | `PhotoSources.lua`, `DevelopSession.lua` (`activate`) at `4a32e33` (PR #506); `HandlerRemoveFromCatalog.lua` at `4bb9dfe` (PR #481) | The photos' own folders as the source before All Photographs, refused when a folder is missing on disk; 3 s in the current source first. |
| `DevelopTools.lua` (`reset`) | `HandlerDevelop.lua` at `9a658e6` (PR #545) | Reading the settings after a Reset instead of trusting a call that raised nothing. |
| `DevelopTools.lua` (`currentVersion`) | `ProcessVersionLabel.lua` at `e508895` (PR #563) | The process version read from a label that is not English, and asked for in English. |
| `DevelopRange.lua` | `HandlerDevelopRange.lua` at `c1cda03` (`get_develop_range`) | Reading `getRange` and `getValue` per slider on the photo active in Develop, and that a nil value marks a name Lightroom does not know. |
| `CollectionTree.lua`, `CollectionEdit.lua` (`get`) | `HandlerCollections.lua` at `c1cda03` (`changeCollection`, `deleteCollectionSet`, `getSmartCollectionRules`) | Renaming, moving and re-ruling a collection in one checked gate; deleting a set's contents explicitly, checked again in the gate that deletes. |
| `MetadataPresets.lua`; `KeywordEdit.lua` (`synonyms`, `setSynonyms`); `Metadata.lua` (rights fields) | `HandlerMetadataPresets.lua`, `HandlerKeywords.lua` (`setKeywordSynonyms`), `HandlerMetadata.lua` at `c1cda03` | Listing and applying metadata presets by listed id; writing synonyms with a check that the list is still the one read; three SDK metadata keys. |
| `LensBlur.lua`, `PointColors.lua`, `Spots.lua` | `HandlerLensBlur.lua`, `HandlerMaskPointColors.lua`, `HandlerSpots.lua` at `c1cda03` | Lens Blur on first and each value read back; the swatch calls with isForMasking false; the Remove tool opened for one spot, that spot checked, the tool and the selected spot put back. |
| `Rotate.lua`, `SmartPreviews.lua`, `CatalogInfo.lua` | `HandlerRotation.lua`, `HandlerSmartPreviews.lua`, `HandlerCatalog.lua` at `c1cda03` | One photo turned once and read back; a Smart Preview built or removed and read back, one at a time per original; the open catalog's path and the platform. |
| `Publish.lua` | `HandlerPublish.lua` at `c1cda03` | The publish services, their collections and each photo's status, read only; SDK errors never passed on. |
| `Audit.lua` | `HandlerAudit.lua` at `c1cda03` | Which facts a catalog audit reads per photo, in batches and with a time limit per page. |
| `Writes.lua` | `OperationStatus.lua` at `c1cda03` | How the last writes went, kept in memory under their ids; a running one is never forgotten. |
| `Upright.lua` | `HandlerUpright.lua` at `c1cda03` | Guided chosen through `LrDevelopController` after the guides are written with the matrix cleared; the waits (6, 7, 7 s) and the last try that writes them again. |
| `Metadata.lua` (`capture_seconds`) | `HandlerPreview.lua` at `c1cda03` (`find_duplicate_groups`) | Capture times compared by `getRawMetadata("dateTimeOriginal")`. |

The engine's derived files are listed in `engine\THIRD_PARTY_NOTICES.md`.

The engine's derived files are listed in `engine\THIRD_PARTY_NOTICES.md`, among them the depth range version rule of `GuardedMaskWrite.lua` at `3f4bc5f` (#495; GitHub issue #297), which has no file in this plugin.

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
