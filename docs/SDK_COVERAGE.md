# SDK coverage and feature list

Parity means the current Lightroom Classic SDK, 16.1 [stated: Jim, 2026-12-26]. The SDK is pinned by name in [`docs/sdk/sdk-16.1.json`](sdk/sdk-16.1.json). `engine/tests/sdk-coverage.test.ts` checks this page against the pin and the engine's tool definitions, so a registered tool or an SDK module that is missing, an unknown name, or a row that contradicts its own status fails the tests. It does not check that every single function has a row: `sdk:diff` lists the new ones of an SDK, and the functions no row names are variations of the ones here [inference].

**Keep it true:** a PR that adds or changes a feature updates its row in the same PR.

| Status | Meaning |
|---|---|
| have | Implemented in code and reached by a tool |
| partial | Part of it is there; the issue, where one is linked, has the rest |
| planned #n | Not there; issue #n plans it |
| not planned | Not there and no open issue plans it |
| internal | Used by the plugin or the project itself; no feature of its own |

"have" means implemented in code, not checked in Lightroom. Lightroom checks are recorded in [`docs/reports`](reports). **Version** is the first release with the feature, or `unreleased` when it came after v1.10.0. **Added** is the date it reached `main`. Both belong to the first part of a row; a part that came later is dated in the Feature cell.

**For a new SDK:** `npm run sdk:pin -- <kit>`, then `npm run sdk:diff -- <old> <new>`, then a row and an issue for each new feature.

## The Lightroom version a feature needs

LrC-AVG supports Lightroom Classic 15.0 and later; the plugin loads from 13.0. On an older Lightroom than a row names, the tool or argument is refused before anything is sent, and a whole tool is left out of the tool list. The words behind it (such as "AI kinds") are not refused there: only the photo can tell, so the plugin or the photo's own settings decide. The list is `engine/src/mcp/lightroom-support.ts`; the same test checks it against the SDK pin and this table (#394). AI Denoise is offered from 14.5 although Adobe documents one of its calls from 15.3: the plugin looks for that call and says so when it is missing.

| Feature | Lightroom Classic | Tools |
|---|---|---|
| Accessibility text | 13.2 | lr_set_iptc alt_text and extended_description; lr_get_metadata |
| Mask Point Color | 13.2 | lr_edit_mask point_colors |
| Point Color | 13.2 | lr_edit_point_colors; lr_match_color |
| Lens Blur | 13.3 | lr_set_lens_blur |
| Computing an AI mask | 13.3 | lr_update_ai_settings; lr_create_mask_batch; AI kinds in lr_create_mask and lr_edit_mask, AI masks of a preset in lr_apply_preset |
| Deleting empty masks | 14.0 | lr_delete_empty_masks |
| The Remove tool's spots | 14.1 | lr_spots; lr_spot_variations |
| Removing photos from the catalog | 14.3 | lr_remove_photos; lr_compare_edits; lr_inspect_mask |
| AI Denoise | 14.5 | lr_apply_denoise |
| Reflection removal | 14.5 | lr_set_reflection_removal |
| Distracting people removal | 14.5 | lr_remove_people |
| Raw Details and Super Resolution | 15.3 | lr_set_enhance |
| Color grading in a mask | 16.0 | lr_create_mask grading; lr_edit_mask grading |
| Glow in a mask | 16.0 | local.glow of lr_create_mask, lr_edit_mask and lr_create_mask_batch |
| Glow and Projection | 16.0 | settings of lr_step, lr_set_develop_settings, lr_compare_edits, looks, checkpoints and lr_sync_series |
| Copying AI masks to other photos | 16.0 | lr_sync_series masks |
| Zooming to fit or fill | 16.0 | lr_show_photos zoom fit and fill |
| The list of AI edits | 16.0 | lr_update_ai_settings ai_edits |
| The Quick Collection | 16.1 | lr_add_to_collection quick_collection |
| Showing or hiding the filter bar | 16.1 | lr_set_library_filter show_filter_bar |

## SDK features

### Foundation

| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |
|---|---|---|---|---|---|---|---|---|
| F01 | SDK 16.1 baseline: eight new Develop keys by name, declared version 16.1 | `LrDevelopController` | `lr_set_develop_settings` | have | [#345](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/345) | P1 | unreleased | 2026-12-27 |

### Library and catalog

| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |
|---|---|---|---|---|---|---|---|---|
| LIB-01 | Photo search; by up to 500 exact file names (2026-12-28) | `catalog:findPhotos`, `catalog:findPhotoByUuid` | `lr_search_photos` | have | [#369](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/369) | P3 | 1.1.0 | 2026-10-02 |
| LIB-02 | Read the selection, the filmstrip and the open source | `catalog:getTargetPhotos`, `catalog:getTargetPhoto`, `catalog:getActiveSources`, `catalog:getMultipleSelectedOrAllPhotos` | `lr_get_selected_photos`, `lr_get_catalog_info` | have | - | - | 1.1.0 | 2026-10-02 |
| LIB-03 | Show a source and select photos on screen | `catalog:setSelectedPhotos`, `catalog:setActiveSources` | `lr_show_photos` | have | - | - | unreleased | 2026-12-28 |
| LIB-04 | Folders | `catalog:getFolders`, `folder:getPhotos`, `LrFolder` | `lr_list_folders`, `lr_search_photos` | have | - | - | 1.1.0 | 2026-10-13 |
| LIB-05 | Read collections | `catalog:getChildCollections`, `collection:getPhotos`, `LrCollection`, `LrCollectionSet` | `lr_list_collections`, `lr_search_photos` | have | - | - | 1.1.0 | 2026-10-02 |
| LIB-06 | Create and fill collections | `catalog:createCollection`, `catalog:createCollectionSet`, `collection:addPhotos`, `collection:removePhotos` | `lr_create_collection`, `lr_add_to_collection` | have | - | - | 1.1.0 | 2026-10-04 |
| LIB-07 | Delete collections; rename and move (unreleased, 2026-12-24) | `collection:setName`, `collection:setParent`, `collection:delete`, `collectionSet:delete` | `lr_edit_collection`, `lr_delete_collection` | have | - | - | 1.10.0 | 2026-10-27 |
| LIB-08 | Smart collections | `catalog:createSmartCollection`, `collection:setSearchDescription` | `lr_create_smart_collection`, `lr_edit_collection`, `lr_list_collections` | have | - | - | 1.10.0 | 2026-10-27 |
| LIB-09 | Quick Collection | `catalog:addToQuickCollection`, `catalog:removeFromQuickCollection` | `lr_add_to_collection` | have | - | - | unreleased | 2026-12-28 |
| LIB-10 | Library filter bar; by flag (2027-01-01) | `catalog:setViewFilter`, `catalog:getCurrentViewFilter` | `lr_set_library_filter`, `lr_get_catalog_info` | have | - | - | unreleased | 2026-12-28 |
| LIB-11 | Virtual copies | `catalog:createVirtualCopies` | `lr_create_virtual_copies` | have | - | - | 1.10.0 | 2026-10-27 |
| LIB-12 | Remove from catalog | `LrSelection.removeFromCatalog` | `lr_remove_photos` | have | - | - | 1.10.0 | 2026-10-28 |
| LIB-13 | Rotate | `photo:rotateLeft`, `photo:rotateRight` | `lr_rotate_photos` | have | - | - | unreleased | 2026-12-24 |
| LIB-14 | Smart Previews | `photo:buildSmartPreview`, `photo:deleteSmartPreview` | `lr_smart_previews` | have | - | - | unreleased | 2026-12-24 |
| LIB-15 | Catalog health check | `catalog:batchGetRawMetadata`, `catalog:getAllPhotos` | `lr_audit_catalog` | have | - | - | unreleased | 2026-12-25 |
| LIB-16 | Catalog information | `catalog:getPath`, `LrApplication.versionTable` | `lr_get_catalog_info` | have | - | - | unreleased | 2026-12-24 |

### Metadata and keywords

| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |
|---|---|---|---|---|---|---|---|---|
| MET-01 | Read metadata | `photo:getRawMetadata`, `photo:getFormattedMetadata` | `lr_get_metadata`, `lr_get_active_photo_context` | have | - | - | 1.1.0 | 2026-09-26 |
| MET-02 | Ratings and flags; color labels (1.10.0, 2026-10-27); only on photos without such a mark (unreleased, 2026-12-27) | `photo:setRawMetadata` | `lr_set_rating`, `lr_set_flag`, `lr_set_color_label` | have | - | - | 1.1.0 | 2026-10-02 |
| MET-03 | Core text fields | `photo:setRawMetadata` | `lr_set_iptc` | have | - | - | 1.1.0 | 2026-10-13 |
| MET-04 | Extended IPTC and PLUS fields: the text ones and the copyright state; not the fields that take tables (locations, artworks, registry, licensor) | `photo:setRawMetadata` | `lr_set_iptc`, `lr_get_metadata`, `lr_export_metadata` | partial | [#359](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/359) | P2 | unreleased | 2026-12-28 |
| MET-05 | GPS position | `photo:setRawMetadata` | `lr_set_gps` | have | - | - | 1.1.0 | 2026-10-03 |
| MET-06 | GPS altitude and direction | `photo:setRawMetadata` | `lr_set_gps`, `lr_get_metadata`, `lr_get_active_photo_context` | have | [#352](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/352) | P2 | unreleased | 2026-12-28 |
| MET-07 | Keywords on photos | `photo:addKeyword`, `photo:removeKeyword`, `catalog:createKeyword` | `lr_set_keywords`, `lr_remove_keyword_subtree` | have | - | - | 1.1.0 | 2026-10-02 |
| MET-08 | Keyword list; rename (1.10.0, 2026-10-27), synonyms (unreleased, 2026-12-24) | `catalog:getKeywords`, `keyword:setAttributes`, `LrKeyword` | `lr_list_keywords`, `lr_rename_keyword`, `lr_set_keyword_synonyms` | have | - | - | 1.1.0 | 2026-10-03 |
| MET-09 | Move a keyword, Include on Export | `keyword:setParent`, `keyword:setAttributes`, `keyword:getAttributes` | `lr_edit_keyword`, `lr_list_keywords` | have | - | - | unreleased | 2026-12-28 |
| MET-10 | Metadata presets | `LrApplication.metadataPresets`, `photo:applyMetadataPreset` | `lr_list_presets`, `lr_apply_metadata_preset`, `lr_create_metadata_preset` | have | - | - | unreleased | 2026-12-24 |
| MET-11 | Private plug-in metadata | `photo:setPropertyForPlugin`, `photo:getPropertyForPlugin` | `lr_set_ai_metadata`, `lr_get_ai_metadata` | have | - | - | 1.10.0 | 2026-10-27 |
| MET-12 | Metadata to a file, up to 5,000 photos in one (2026-12-28) | `catalog:batchGetFormattedMetadata` | `lr_export_metadata` | have | - | - | 1.10.0 | 2026-10-27 |

### Import, export and publishing

| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |
|---|---|---|---|---|---|---|---|---|
| IO-01 | Import files in place, or copied first with their sidecars (`.acr` as well as `.xmp` from 2026-12-27, unreleased); the answer names the folders Lightroom lists the photos under (2026-12-31, unreleased) | `catalog:addPhoto`, `catalog:findPhotoByPath` | `lr_import_photos` | have | - | - | 1.1.0 | 2026-10-04 |
| IO-02 | Presets at import: a metadata preset, a Develop preset or both | `catalog:addPhoto`, `LrApplication.developPresetByUuid` | `lr_import_photos` | have | [#353](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/353) | P2 | unreleased | 2026-12-27 |
| IO-03 | Stack at import | `catalog:addPhoto` | `lr_import_photos` | have | - | - | 1.10.0 | 2026-10-29 |
| IO-04 | Export photos; an original and its sidecars keep one name (2026-12-27, unreleased); an older `.acr` beside an overwritten raw is renamed, and a virtual copy is named in the answer, its original coming with its own settings (2026-12-28, unreleased); four color spaces (2026-12-29, unreleased) | `LrExportSession`, `exportSession:doExportOnCurrentTask` | `lr_export_photos` | have | - | - | 1.1.0 | 2026-10-04 |
| IO-05 | Export presets: listed as arguments; applied by name (2026-12-27); no free-form export settings | `LrExportSession` | `lr_list_export_presets`, `lr_export_photos` | partial | [#351](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/351) | P1 | unreleased | 2026-12-25 |
| IO-06 | Export record: which file came from which photo ([format](EXPORT_RECORD.md)) | `LrExportSession` | `lr_export_photos` | have | [#346](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/346) | P2 | unreleased | 2026-12-28 |
| IO-07 | JPEG XL (also without loss) and AVIF output | `LrExportSession` | `lr_export_photos` | have | [#282](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/282) | P3 | unreleased | 2026-12-28 |
| IO-08 | Video export | `LrExportSettings.applyVideoExportPreset`, `LrVideoExportPreset` | none | planned #381 | [#381](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/381) | P3 | - | - |
| IO-09 | Publish status | `catalog:getPublishServices`, `publishedPhoto:getEditedFlag`, `LrPublishService`, `LrPublishedCollection`, `LrPublishedCollectionSet`, `LrPublishedPhoto` | `lr_get_publish_status` | have | - | - | unreleased | 2026-12-25 |
| IO-10 | Publish now: one collection, after a yes, off by default | `pubCollection:publishNow`, `publishService:getPublishSettings` | `lr_publish_collection` | have | [#377](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/377) | P3 | unreleased | 2026-12-28 |

### Develop: global editing

| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |
|---|---|---|---|---|---|---|---|---|
| DEV-01 | Write Develop settings; the photo is opened in Develop only for a key whose range is not known (#394); a JPEG with one grey channel too, without white balance and profile (#424, unreleased) | `photo:applyDevelopSettings`, `photo:getDevelopSettings`, `LrPhoto` | `lr_set_develop_settings`, `lr_step` | have | - | - | 1.1.0 | 2026-09-26 |
| DEV-02 | Batch write with AI recalculation (used one photo at a time, for AI masks in a sync) | `catalog:applyDevelopSettings` | `lr_sync_series` | have | [#347](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/347) | P1 | unreleased | 2026-12-27 |
| DEV-04 | Slider ranges | `LrDevelopController.getRange` | `lr_get_develop_range` | have | - | - | unreleased | 2026-12-24 |
| DEV-05 | Auto Tone and white balance | `LrDevelopController.setAutoTone`, `LrDevelopController.setAutoWhiteBalance` | `lr_apply_auto` | have | - | - | 1.10.0 | 2026-10-27 |
| DEV-06 | Reset | `LrDevelopController.resetAllDevelopAdjustments` | `lr_reset` | have | - | - | 1.10.0 | 2026-10-27 |
| DEV-07 | Process version (no second route for Windows 16.0) | `LrDevelopController.setProcessVersion`, `LrDevelopController.getProcessVersion` | `lr_set_process_version` | have | [#371](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/371) | P3 | 1.10.0 | 2026-10-27 |
| DEV-08 | Crop and straighten, in a session or on many photos in one call; a shape placed around each photo's subject; one photo in several shapes, the ones that cut the subject marked, kept as virtual copies | `photo:applyDevelopSettings` | `lr_crop` | have | [#363](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/363) | P3 | 1.10.0 | 2026-10-29 |
| DEV-09 | Guided Upright on many photos in one call, each with its own guides; guides suggested for many photos, or, where that is not sure, lines with letters to pick two from | `photo:applyDevelopSettings` | `lr_set_upright_guides` | have | [#364](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/364) | P3 | unreleased | 2026-12-24 |
| DEV-10 | Point Color, whole photo | `LrDevelopController.addPointColorSwatch`, `LrDevelopController.updateSelectedPointColorSwatch`, `LrDevelopController.deletePointColorSwatch` | `lr_edit_point_colors` | have | - | - | unreleased | 2026-12-24 |
| DEV-17 | Match one color across photos: Point Color adjusted, rendered and measured until close | `LrDevelopController.addPointColorSwatch`, `LrDevelopController.updateSelectedPointColorSwatch` | `lr_match_color` | have | [#427](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/427) | P2 | unreleased | 2026-12-28 |
| DEV-11 | Lens Blur | `LrDevelopController.setLensBlurBokeh` | `lr_set_lens_blur` | have | - | - | unreleased | 2026-12-24 |
| DEV-12 | Glow: seven named parameters, refused on a photo without them; not in the preset files we write | `LrDevelopController.setValue`, `Glow`, `GlowStyle`, `GlowRange`, `GlowSpread`, `GlowWarmth`, `GlowDirection`, `GlowDirectionalSoftness` | `lr_step`, `lr_set_develop_settings`, `lr_sync_series` | have | [#348](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/348) | P1 | unreleased | 2026-12-27 |
| DEV-13 | Reshape, the slider Projection in the Transform panel: 0 to 100, bends the picture and leaves empty corners; not in looks or syncs | `photo:applyDevelopSettings`, `ReshapeAmount` | `lr_set_develop_settings` | have | [#383](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/383) | P3 | unreleased | 2026-12-28 |
| DEV-14 | HDR editing: the switch, the limit and the seven SDR sliders with their ranges, the SDR version tuned to the edit without HDR; point curves in HDR (1.10.0) | `photo:applyDevelopSettings` | `lr_set_hdr`, `lr_set_develop_settings`, `lr_step` | have | [#360](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/360) | P2 | unreleased | 2026-12-28 |
| DEV-15 | Copy settings to other photos, with masks when asked (masks added 2026-12-27, unreleased; brushes, color and depth ranges and one person's masks stay behind; `copySettings`, `pasteSettings` and the settings groups are not used) | `photo:applyDevelopSettings`, `photo:copySettings`, `catalog:pasteSettings`, `LrDevelopSettingsGroups` | `lr_sync_series` | partial | [#274](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/274) | P1 | 1.1.0 | 2026-09-27 |

### Develop: AI and retouching

| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |
|---|---|---|---|---|---|---|---|---|
| AI-01 | AI Denoise | `LrDevelopController.setEnhance`, `LrDevelopController.changeDenoiseAmount`, `LrDevelopController.getEnhancePanelState` | `lr_apply_denoise` | have | - | - | 1.1.0 | 2026-10-24 |
| AI-02 | Raw Details and Super Resolution, and whether a print needs it | `LrDevelopController.setEnhance`, `LrDevelopController.getEnhancePanelState` | `lr_set_enhance`, `lr_check_print_size` | have | [#422](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/422) | P2 | unreleased | 2026-12-28 |
| AI-03 | Update AI edits | `photo:updateAISettings` | `lr_update_ai_settings` | have | - | - | unreleased | 2026-12-24 |
| AI-04 | AI edit status and photo lock: a locked photo refuses a Develop write, the edits named on 16; not for snapshot deletion, copies, removal or metadata writes | `photo:needsUpdateAISettings`, `photo:isAvailableForEditing`, `catalog:getPhotosAvailableForEditing` | `lr_update_ai_settings` | partial | [#350](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/350) | P1 | unreleased | 2026-12-27 |
| AI-05 | Remove tool spots | `LrDevelopController.getAllSpots`, `LrDevelopController.deleteSelectedSpot`, `LrDevelopController.setSelectedSpotParams` | `lr_spots` | have | - | - | unreleased | 2026-12-24 |
| AI-06 | Move spots, change type, new results, and all generated results in one picture to pick from | `LrDevelopController.moveSelectedSpot`, `LrDevelopController.setSelectedSpotType`, `LrDevelopController.gotoNextVariation`, `LrDevelopController.refreshSelectedSpot` | `lr_spots`, `lr_spot_variations` | have | - | - | unreleased | 2026-12-28 |
| AI-07 | Reflection removal | `LrDevelopController.toggleReflectionRemoval`, `LrDevelopController.changeReflectionRemovalAmount`, `LrDevelopController.changeReflectionRemovalQuality`, `LrDevelopController.getReflectionRemovalPanelState` | `lr_set_reflection_removal` | have | [#424](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/424) | - | unreleased | 2026-12-27 |
| AI-08 | Distracting people found and removed, with a picture of exactly what was altered (faint specks of Lightroom's rendering left out and counted) | `LrDevelopController.detectDistractingPeople`, `LrDevelopController.applyRemovalOnDetectedDistractingPeople` | `lr_remove_people` | have | - | - | unreleased | 2026-12-28 |

### Masking

| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |
|---|---|---|---|---|---|---|---|---|
| MASK-01 | List and read masks | `LrDevelopController.getAllMasks` | `lr_list_masks` | have | - | - | 1.1.0 | 2026-10-04 |
| MASK-02 | Subject, Sky, Background | `LrDevelopController.createNewMask` | `lr_create_mask` | have | - | - | 1.1.0 | 2026-10-04 |
| MASK-03 | Landscape and People parts | `photo:applyDevelopSettings`, `photo:updateAISettings` | `lr_create_mask` | have | - | - | 1.1.0 | 2026-10-04 |
| MASK-04 | One chosen person | `photo:applyDevelopSettings`, `photo:updateAISettings` | `lr_create_mask` | have | - | - | 1.1.0 | 2026-10-04 |
| MASK-05 | Gradients; brush (2026-10-24); placed through the photo's lens correction (2027-01-01, unreleased) | `photo:applyDevelopSettings` | `lr_create_mask`, `lr_edit_mask` | have | - | - | 1.1.0 | 2026-10-04 |
| MASK-06 | Range masks: luminance; color and depth (2026-10-24); depth only on photos that carry their own, refused on others by looking at the render (2026-12-28, unreleased); no script route to 16.0's generated depth maps was found | `photo:applyDevelopSettings` | `lr_create_mask` | partial | [#361](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/361) | P2 | 1.1.0 | 2026-10-04 |
| MASK-07 | Mask sliders | `photo:applyDevelopSettings` | `lr_edit_mask` | have | - | - | 1.1.0 | 2026-10-04 |
| MASK-08 | Color grading inside a mask (14 parameters); shown by `lr_list_masks` with `live_mask_id` | `LrDevelopController.setValue`, `local_ColorgradeShadowHue`, `local_ColorgradeShadowSat`, `local_ColorgradeShadowLum`, `local_ColorgradeMidtoneHue`, `local_ColorgradeMidtoneSat`, `local_ColorgradeMidtoneLum`, `local_ColorgradeHighlightHue`, `local_ColorgradeHighlightSat`, `local_ColorgradeHighlightLum`, `local_ColorgradeGlobalHue`, `local_ColorgradeGlobalSat`, `local_ColorgradeGlobalLum`, `local_ColorgradeBlending`, `local_ColorgradeBalance` | `lr_create_mask`, `lr_edit_mask` | have | [#349](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/349) | P1 | unreleased | 2026-12-27 |
| MASK-09 | Mask curves and Point Color | `LrDevelopController.setValue`, `LrDevelopController.getValue`, `LrDevelopController.addPointColorSwatch`, `LrDevelopController.selectMask` | `lr_edit_mask` | have | - | - | 1.10.0 | 2026-10-28 |
| MASK-10 | Add, subtract, intersect | `photo:applyDevelopSettings` | `lr_edit_mask` | have | - | - | 1.1.0 | 2026-10-12 |
| MASK-11 | Invert, hide, delete | `photo:applyDevelopSettings` | `lr_edit_mask`, `lr_delete_mask` | have | - | - | 1.1.0 | 2026-10-04 |
| MASK-12 | Clear empty masks | `catalog:deleteAllEmptyMasks` | `lr_delete_empty_masks` | have | - | - | 1.10.0 | 2026-10-27 |
| MASK-13 | One mask on many photos | `LrDevelopController.createNewMask` | `lr_create_mask_batch` | have | - | - | unreleased | 2026-12-24 |
| MASK-14 | A mask's Amount and Glow; one mask at several Amounts on one sheet | `photo:applyDevelopSettings` | `lr_create_mask`, `lr_edit_mask`, `lr_balance_mask` | have | - | - | unreleased | 2026-12-28 |
| MASK-15 | A mask's real shape as a picture, and whether its edge sits on the photo's (halo, spill, named only when one can see them); measured on a temporary copy | `catalog:createVirtualCopies`, `photo:applyDevelopSettings` | `lr_inspect_mask` | partial | [#400](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/400) | P2 | unreleased | 2026-12-28 |

### Presets, snapshots and history

| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |
|---|---|---|---|---|---|---|---|---|
| PRE-01 | List, read, compare presets | `LrApplication.developPresetFolders`, `preset:getSetting`, `LrDevelopPreset`, `LrDevelopPresetFolder` | `lr_list_presets`, `lr_get_preset`, `lr_compare_presets` | have | - | - | 1.10.0 | 2026-10-27 |
| PRE-02 | Apply a preset | `photo:applyDevelopPreset` | `lr_apply_preset` | have | - | - | 1.10.0 | 2026-10-27 |
| PRE-03 | Preset amount, 0 to 200; says when Lightroom did not scale the preset | `photo:applyDevelopPreset` | `lr_apply_preset` | have | [#357](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/357) | P2 | unreleased | 2026-12-27 |
| PRE-04 | Create presets | `LrApplication.addDevelopPresetForPlugin` | `lr_create_checkpoint`, `lr_create_preset_from_active` | have | - | - | 1.1.0 | 2026-09-27 |
| PRE-05 | Export a preset file | `preset:getFile` | `lr_export_preset` | have | - | - | 1.10.0 | 2026-10-27 |
| PRE-06 | Develop settings to a file, up to 5,000 photos in one (2026-12-28) | `photo:getDevelopSettings` | `lr_export_metadata` | have | [#369](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/369) | P3 | 1.10.0 | 2026-10-27 |
| PRE-07 | Snapshots | `photo:createDevelopSnapshot`, `photo:applyDevelopSnapshot`, `photo:deleteDevelopSnapshot`, `photo:getDevelopSnapshots` | `lr_list_snapshots`, `lr_create_snapshot`, `lr_apply_snapshot`, `lr_delete_snapshot` | have | - | - | 1.10.0 | 2026-10-27 |
| PRE-08 | Undo | `LrUndo.undo` | `lr_undo_last_step` | have | - | - | 1.10.0 | 2026-10-28 |
| PRE-09 | Redo | `LrUndo.redo` | `lr_redo_last_step` | have | [#378](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/378) | P3 | unreleased | 2026-12-28 |
| PRE-10 | Develop History recording: read, and a warning when it is off (no tool changes it) | `catalog:getRecordDevelopHistory`, `catalog:recordDevelopHistory` | `lr_get_catalog_info`, `lr_begin_session` | have | [#362](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/362) | P2 | unreleased | 2026-12-27 |

### Previews, comparison and on screen

| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |
|---|---|---|---|---|---|---|---|---|
| VIEW-01 | Preview image and exact render | `photo:requestJpegThumbnail`, `LrExportSession` | `lr_get_preview` | have | - | - | 1.1.0 | 2026-09-26 |
| VIEW-05 | Compare edits (image, not interactive) | `catalog:createVirtualCopies` | `lr_compare_edits` | partial | [#365](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/365) | P3 | unreleased | 2026-12-25 |
| VIEW-06 | Summary of past edits | `photo:getDevelopSettings` | `lr_summarize_develop_settings` | have | - | - | unreleased | 2026-12-24 |
| EDIT-03 | Variants A, B, C | `catalog:createVirtualCopies` | `lr_select_variant`, `lr_begin_session` | have | - | - | 1.1.0 | 2026-09-27 |
| EDIT-07 | On-screen HUD and Deck | `LrDialogs.presentFloatingDialog` | `lr_begin_session` | have | - | - | 1.1.0 | 2026-09-29 |
| EDIT-08 | Notice the user's own slider moves in an edit and leave them alone (compares the settings at each pass; the observer does not say what changed) | `LrDevelopController.addAdjustmentChangeObserver` | `lr_step`, `lr_end_session` | have | [#379](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/379) | P2 | unreleased | 2026-12-28 |
| SAFE-01 | Link to Lightroom (one engine at a time) | `LrSocket.bind` | `lr_get_active_photo_context` | partial | [#260](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/260) | P2 | 1.1.0 | 2026-09-26 |
| SAFE-04 | Approved catalogs: a list on the Plug-in Manager page; changes to any other catalog are refused | `catalog:getPath` | `lr_get_catalog_info`, `lr_help` | have | [#354](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/354) | P2 | unreleased | 2026-12-28 |
| SAFE-09 | Photo locks: a locked photo is refused by every tool that edits, rotates or removes it; only the user unlocks | `photo:setPropertyForPlugin`, `photo:getPropertyForPlugin`, `catalog:withPrivateWriteAccessDo`, `catalog:findPhotosWithProperty` | `lr_lock_photos` | have | [#403](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/403) | P2 | unreleased | 2026-12-28 |
| SAFE-07 | System report, saved beside the status file by the menu item LrC-AVG - Status (no tool) | `LrSystemInfo.getAll` | none | internal | [#382](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/382) | P3 | unreleased | 2026-12-28 |
| UI-01 | Module, zoom and view; a slider's Develop panel | `LrApplicationView.switchToModule`, `LrApplicationView.showView`, `LrDevelopController.revealPanel`, `LrApplicationView.zoomToOneToOne`, `LrApplicationView.zoomToFit`, `LrApplicationView.zoomToFill` | `lr_show_photos` | have | - | - | unreleased | 2026-12-28 |
| UI-02 | Tethered capture | `LrTether.startTether`, `LrTether.triggerCapture` | none | planned #380 | [#380](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/380) | P3 | - | - |
| UI-03 | Slideshow, sounds, haptics, FTP | `LrSlideshow.startSlideshow`, `LrSounds.playSystemSound`, `LrApplication.addHapticObserver`, `LrFtp` | none | not planned | - | - | - | - |
| UI-04 | Second display and screen modes | `LrApplicationView.toggleSecondaryDisplay`, `LrApplicationView.showSecondaryView`, `LrApplicationView.nextScreenMode` | none | not planned | - | - | - | - |
| UI-05 | Step through and extend the selection | `LrSelection.nextPhoto`, `LrSelection.previousPhoto`, `LrSelection.selectAll`, `LrSelection.selectInverse`, `LrSelection.extendSelection` | none | not planned | - | - | - | - |
| UI-06 | Lightroom's own import and export dialogs | `catalog:triggerImportUI`, `photo:openExportDialog` | none | not planned | - | - | - | - |
| UI-07 | Edit in Photoshop (raws), or a new TIFF to an editor the user approved, stacked above its photo | `LrDevelopController.editInPhotoshop`, `catalog:addPhoto` | `lr_edit_in` | have | [#398](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/398) | P2 | unreleased | 2026-12-29 |
| UI-08 | Quick Develop steps (sliders are written directly) | `photo:quickDevelopAdjustImage`, `photo:quickDevelopSetTreatment`, `photo:quickDevelopCropAspect` | none | not planned | - | - | - | - |

### Modules with no feature of their own

| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |
|---|---|---|---|---|---|---|---|---|
| SDK-01 | Tasks and async context | `LrTasks`, `LrFunctionContext` | none | internal | - | - | - | - |
| SDK-02 | Files and paths | `LrFileUtils`, `LrPathUtils` | none | internal | - | - | - | - |
| SDK-03 | Plug-in object and preferences | `LrPlugin`, `LrPrefs` | none | internal | - | - | - | - |
| SDK-04 | Dialogs, views, bindings and display text | `LrDialogs`, `LrView`, `LrBinding`, `LrView child layout properties`, `LrView control view properties`, `LrView edit view properties`, `LrView node layout properties`, `LrView text properties`, `LrView view properties`, `LrObservableTable`, `LrLocalization` | none | internal | - | - | - | - |
| SDK-05 | Dates and strings | `LrDate`, `LrStringUtils` | none | internal | - | - | - | - |
| SDK-06 | Application, catalog and selection namespaces | `LrApplication`, `LrCatalog`, `LrSelection`, `LrApplicationView` | none | internal | - | - | - | - |
| SDK-07 | Sockets and export renditions | `LrSocket`, `LrExportRendition` | none | internal | - | - | - | - |
| SDK-08 | Hashes, math and colors | `LrMD5`, `LrDigest`, `LrMath`, `LrColor` | none | not planned | - | - | - | - |
| SDK-09 | Network, shell and web views | `LrHttp`, `LrShell`, `LrWebViewFactory`, `LrXml` | none | not planned | - | - | - | - |
| SDK-10 | Logging and errors (the plugin has its own log) | `LrLogger`, `LrErrors` | none | not planned | - | - | - | - |
| SDK-11 | Progress, recursion guard | `LrProgressScope`, `LrRecursionGuard` | none | not planned | - | - | - | - |
| SDK-12 | Stored passwords | `LrPasswords` | none | not planned | - | - | - | - |
| SDK-13 | Export and publish providers, filters, photo info | `SDK - Export service provider`, `SDK - Publish service provider`, `SDK - Metadata tagset provider`, `LrExportContext`, `LrExportSettings`, `LrFilterContext`, `LrPhotoInfo` | none | not planned | - | - | - | - |

## Not from the SDK

| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |
|---|---|---|---|---|---|---|---|---|
| F02 | SDK coverage page and check | - | none | internal | [#384](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/384) | P0 | unreleased | 2026-12-26 |
| F03 | Refusing at once what this Lightroom is too old for; whole tools left out of the tool list | - | `lr_get_catalog_info` | have | [#394](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/394) | - | unreleased | 2026-12-27 |
| EDIT-01 | Edit session: passes, guardrails, revert | - | `lr_begin_session`, `lr_step`, `lr_end_session` | have | - | - | 1.1.0 | 2026-09-26 |
| EDIT-02 | Slider test and protected regions; color drift of each region (CIEDE2000, on one even patch, with an opt-in limit; one color compared across photos; unreleased, 2026-12-28, Lightroom check open) | - | `lr_probe`, `lr_set_regions`, `lr_get_photo_stats` | have | - | P2 | 1.1.0 | 2026-09-26 |
| EDIT-04 | Approval of each pass | - | `lr_approve_pass` | have | - | - | 1.1.0 | 2026-09-30 |
| EDIT-05 | Looks | - | `lr_list_intents`, `lr_get_intent`, `lr_save_intent`, `lr_delete_intent` | have | - | - | 1.1.0 | 2026-09-26 |
| EDIT-09 | Look back through an edit; combine parts of passes | - | `lr_review_renders`, `lr_step` | have | - | - | unreleased | 2026-12-28 |
| MEM-01 | Memory: what the user asks to be remembered, kept in their words and returned in the results of the tools already in use; a record of each ended edit session; and learning from it: a slider the user keeps moving by hand after the AI's edits is proposed, with its numbers, as a starting offset for that kind of edit, and used only after their yes; and habits: how imports, exports and searches for near-identical photos are usually done, counted from those calls, proposed with the numbers and used for "as usual" only after their yes | - | `lr_remember`, `lr_review_memory`, `lr_get_memory` | have | [#482](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/482) | P3 | unreleased | 2026-12-29 |
| EDIT-06 | Edit log | - | `lr_get_session_log` | have | - | - | 1.1.0 | 2026-09-26 |
| VIEW-02 | Image measurements | - | `lr_get_metrics`, `lr_get_photo_stats` | have | - | - | 1.1.0 | 2026-09-26 |
| VIEW-03 | Contact sheet (not interactive) | - | `lr_get_contact_sheet` | partial | [#365](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/365) | P3 | 1.10.0 | 2026-10-29 |
| VIEW-04 | Duplicates, bursts and brackets | - | `lr_find_duplicates` | have | - | - | unreleased | 2026-12-25 |
| VIEW-07 | Client favorites: a pasted list or CSV matched through the export records, then by file name, shown, and made a collection after a yes | - | `lr_client_favorites` | have | [#367](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/367) | P3 | unreleased | 2026-12-28 |
| VIEW-11 | Scenes: a shoot split by its light, a key photo each; each scene synced from its edited photo, a sunset blended between two, over the photos the user picked | - | `lr_segment_scenes`, `lr_sync_scenes` | partial | [#401](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/401) | P2 | unreleased | 2026-12-28 |
| VIEW-13 | Check of a shoot's exported files against similar photos of their scene and their neighbors' Exposure, with a proposed correction for each odd one | - | `lr_audit_exports` | have | [#401](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/401) | P2 | unreleased | 2026-12-28 |
| VIEW-09 | Look through a card or folder before import. Built and removed before release: Claude Desktop shows a tool's picture only small, inside the tool box [stated: Jim, 2026-12-31, "Drop the feature"]. Importing only named photos of a folder stays (`files` of `lr_import_photos`) | - | none | not planned | [#405](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/405) | - | - | - |
| VIEW-14 | Read the `.xmp` beside a raw and compare it with the catalog: Develop settings, rating, label, texts, keywords; masks by number only; `.acr` listed, not read; nothing written | - | `lr_read_sidecar` | have | [#399](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/399) | P3 | unreleased | 2026-12-29 |
| VIEW-08 | Local visual search and tagging | - | none | not planned | - | - | - | - |
| DEV-03 | Review before a batch write (text only) | - | `lr_set_develop_settings` | partial | [#365](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/365) | P3 | unreleased | 2026-12-25 |
| DEV-16 | Match a reference photo, in two calls (route added to `lr_help` 2026-12-27) | - | `lr_get_metadata`, `lr_sync_series` | have | [#368](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/368) | P3 | unreleased | 2026-12-27 |
| AI-09 | Dust and horizon suggestions | - | `lr_suggest_corrections` | have | - | - | unreleased | 2026-12-25 |
| SAFE-02 | Read-only mode (LRC_AVG_READ_ONLY) | - | `lr_help` | have | - | - | unreleased | 2026-12-26 |
| SAFE-03 | Tool profiles: full and edit; groups that combine (library, culling, develop, masks, files; unreleased, 2026-12-28) | - | `lr_help` | have | [#366](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/366) | P2 | 1.10.0 | 2026-10-28 |
| SAFE-05 | Interrupted writes | - | `lr_get_write_status` | have | - | - | unreleased | 2026-12-25 |
| SAFE-10 | What Lightroom is doing now, and a newer engine on disk | - | `lr_get_write_status` | have | - | - | unreleased | 2026-12-28 |
| SAFE-06 | Built-in help and prompts | - | `lr_help` | have | - | - | 1.1.0 | 2026-10-16 |
| SAFE-08 | macOS | - | none | not planned | - | - | - | - |
| X01 | Deck opens on Lightroom's monitor, at the spot it was left at there | - | `lr_begin_session` | have | [#308](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/308) | P3 | unreleased | 2026-12-29 |
| X02 | Best of 3 candidates per pass | - | none | planned #279 | [#279](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/279) | P3 | - | - |
| X03 | Publish to package registries | - | none | planned #273 | [#273](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/273) | P2 | - | - |
| X04 | Signed Windows setup | - | none | planned #171 | [#171](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/171) | P3 | - | - |
| X09 | A picture of what a mask pass changed (first slice; the mask's own shape is still to come) | - | `lr_create_mask`, `lr_edit_mask`, `lr_delete_mask` | partial | [#400](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/400) | P2 | unreleased | 2026-12-28 |
| X17 | Undo one batch of ratings, flags and labels, keeping later edits | - | `lr_undo_marks` | have | [#418](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/418) | P2 | unreleased | 2026-12-28 |
| X18 | Leave a photo alone when it has any mark | - | `lr_set_rating`, `lr_set_flag`, `lr_set_color_label` | have | [#419](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/419) | P3 | unreleased | 2026-12-28 |
