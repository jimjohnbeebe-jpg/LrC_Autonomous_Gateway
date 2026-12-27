# LrC-AVG and Automaat/lightroom-mcp: tool map and coexistence

> Frozen 2026-12-26: history of the comparison with Automaat/lightroom-mcp, no longer kept current. Parity now means the Lightroom Classic SDK: [SDK_COVERAGE.md](../SDK_COVERAGE.md).

LrC-AVG started as a fork of [Automaat/lightroom-mcp](https://github.com/Automaat/lightroom-mcp) (MIT, Marcin Skalski) and is meant as a **complement** to it: the same reach into the Lightroom Classic catalog under `lr_*` names, plus a guarded, measured edit loop that upstream does not have (epic #207, decision D7: keep the `lr_*` names, offer no upstream aliases, and publish this table [stated: Jim, 2026-10-28, "Go with recommendations" on D6 and D7]).

- Upstream compared: `Automaat/lightroom-mcp@c1cda03` (v0.32.0, 2026-12-22), **110 tools** [handle: `docs/history/parity/upstream-tools-c1cda03.txt`, extracted from upstream `server/src/tool-contracts.ts`].
- LrC-AVG: engine 1.10.0 with issue #309 groups 1, 2 and 3 and group 4, and #330, **89 tools** [handle: `TOOL_DEFS` in `engine/src/mcp/server.ts`; `engine/tests/mcp-v1-client.test.ts` pins the count].
- **Profiles** (decision D6, issue #165): every `lr_*` tool on this page is in the `full` profile, the default. The `edit` profile (`LRC_AVG_TOOLS=edit`) has only the edit loop: `lr_help`, `lr_get_active_photo_context`, `lr_get_preview`, `lr_list_intents`, `lr_save_intent`, `lr_begin_session`, `lr_step`, `lr_set_regions`, `lr_approve_pass`, `lr_select_variant`, `lr_end_session`, `lr_crop` and the four mask tools. A row below whose LrC-AVG tool is not in that list needs `full` [handle: `EDIT_TOOLS` in `engine/src/mcp/profiles.ts`; README "Tool profiles"].
- **Read-only mode** (issue #285): `LRC_AVG_READ_ONLY=true` (or `1`) in the server's `env`, upstream's `LIGHTROOM_MCP_READ_ONLY`. It lists only the tools annotated `readOnlyHint: true`, in either profile, and refuses every other call before it reaches Lightroom, exports, preset and look writes and edit sessions included; `lr_smart_previews`' and `lr_compare_edits`' harmless uses are refused with them. Any other value stops the engine from starting. Upstream's desktop bundle has a switch for it [upstream claim: `v0.26.0:README.md:175`]; ours has not, the variable is set by hand [handle: `readOnlyMode` in `engine/src/mcp/profiles.ts`; `engine/tests/tool-profiles.test.ts`].
- Kept current by `engine/tests/parity-map.test.ts`: it fails when a pinned upstream name has no row below, when a row names an `lr_` tool the server does not register, or when a registered tool is not named anywhere on this page. How to renew the pin: [`UPSTREAM_SYNC.md`](UPSTREAM_SYNC.md).

The notes of the rows added for `c1cda03` come from reading upstream's tool contracts and our code: what upstream does is [upstream claim], and neither side was run for them.

Checked in Lightroom, each group on one PC: the catalog, Develop, preset and statistics tools of #214-#218 on 15.6 ([`CATALOG-PARITY.md`](../reports/phase11/CATALOG-PARITY.md), [`DEVELOP-PARITY.md`](../reports/phase11/DEVELOP-PARITY.md), [`PRESET-PARITY.md`](../reports/phase11/PRESET-PARITY.md), [`METRICS-PARITY.md`](../reports/phase11/METRICS-PARITY.md), each with Jim's Go); decisions D1-D3 (`lr_set_develop_settings`, `lr_undo_last_step`, `lr_remove_photos`) on 15.6 ([`DEVELOP-CATALOG-D123.md`](../reports/phase11/DEVELOP-CATALOG-D123.md)); the tools of #309 on 16.1 (group 1 [`LIBRARY-309.md`](../reports/phase11/LIBRARY-309.md), group 2 [`DEVELOP-309.md`](../reports/phase11/DEVELOP-309.md), group 3 [`REVIEW-309.md`](../reports/phase11/REVIEW-309.md)). What a report leaves open stays `[unverified]`: see its "Consequences".

## Status legend

| Status | Meaning |
|---|---|
| `have` | An `lr_*` tool reaches the same capability |
| `ours+` | Ours reaches it and adds something (snapshot first, measurements, guardrails, before/after) |
| `planned #nnn` | Not there yet, or only in part; the GitHub issue that plans it |
| `decision Dn` | Waits for Jim's decision Dn in epic #207; not decided here |
| `not planned` | Left out: upstream's local AI group, whose setup uses Python (rule 01) [stated: Jim, 2026-12-23, "Go with your recommendations"]; the Immich search, which needs the network [stated: Jim, 2026-12-25, decision D1, "Not planned"] |

Every `lr_*` write tool runs only when no edit session is open, and returns the earlier values or names the snapshot that undoes it [handle: `whenIdle` in `engine/src/session/manager.ts`; the builders' notes of #214-#218 in each child issue]. The mask tools are the exception the other way round: ours work inside an edit session (`session_id`), upstream's on any photo [handle: `engine/src/mcp/defs-masks.ts:54`].

## Upstream tool to LrC-AVG tool

| Upstream tool | LrC-AVG | Status | Note |
|---|---|---|---|
| `suggest_photo_metadata` | none | not planned | Upstream's local AI group: needs a local CLIP model run by a Python worker (rule 01) |
| `apply_photo_suggestions` | none | not planned | Upstream's local AI group: needs a local CLIP model run by a Python worker (rule 01) |
| `suggest_corrections` | `lr_suggest_corrections` | have | Dust, horizon and two verticals marked on one exact export; `lr_crop`'s box and angle and `lr_set_upright_guides`' guides ready to pass on (#309) |
| `update_visual_index` | none | not planned | Upstream's local AI group: needs a local CLIP model run by a Python worker (rule 01) |
| `search_immich` | none | not planned | Sends a query to the user's Immich server, which conflicts with our no-network-egress rule (PRD NFR-4) |
| `search_visual_index` | none | not planned | Upstream's local AI group: needs a local CLIP model run by a Python worker (rule 01) |
| `search_photos` | `lr_search_photos` | have | Camera, lens, ISO, focal length, flag, colour label, edited and file type filters added (#218) |
| `get_selected_photos` | `lr_get_selected_photos` | have | |
| `summarize_develop_settings` | `lr_summarize_develop_settings` | have | By canonical name, per camera, pipeline and ISO range; says when not every photo was read (#309); in Lightroom 16.1 [handle: `reports/phase11/DEVELOP-309.md`] |
| `get_photo_metadata` | `lr_get_metadata`, `lr_get_active_photo_context` | ours+ | Settings by canonical name; `raw: true` adds Lightroom's own SDK keys (#214) |
| `resolve_photo_uuids` | `lr_get_metadata` | have | `expect_catalog` refuses another catalog; `last_edit_time` per photo in place of a revision token (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `build_smart_previews` | `lr_smart_previews` | have | `action: "build"` (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `remove_smart_previews` | `lr_smart_previews` | have | `action: "remove"`, `confirm: true`; refused when the original is offline (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `rotate_photos` | `lr_rotate_photos` | have | A quarter turn left or right, the orientation read before and after (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `get_photo_preview` | `lr_get_preview` | ours+ | Exact export with metrics and region crops; `quality: "fast"` for Lightroom's cached preview (#216) |
| `get_photo_previews` | `lr_get_contact_sheet`, `lr_get_preview` | have | A grid of up to 20 in one call (#309); a single larger image is `lr_get_preview`; files in a folder are `lr_export_photos` |
| `get_culling_board` | `lr_get_contact_sheet` | have | Numbered grid with metrics, up to 20; `keepers` are marked KEEP (#309) |
| `find_duplicate_groups` | `lr_find_duplicates` | have | 2-100 photos, picture hash and capture time, ranked by sharpness and clipping; no continuation token, the same call goes on; no face or eye detection (upstream's `local_focus` needs its AI model) (#309). Exposure brackets and their HDR merges in a list of their own, without a keeper (#336); WORKED on LrC 16.1 [handle: `docs/reports/phase11/BRACKETS-PRESETS.md`, run of 2026-12-26] |
| `get_photo_stats` | `lr_get_photo_stats`, `lr_get_metrics` | ours+ | 1-20 photos, sharpness included (#216) |
| `set_gps` | `lr_set_gps` | have | |
| `set_location` | `lr_set_iptc` | have | Sublocation, city, state, country, ISO country code (#218) |
| `set_metadata` | `lr_set_iptc` | have | Title, caption, headline, creator, copyright, rights usage terms, copyright info URL, creator website, alt text and extended description (#309); the rights and website fields WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `list_metadata_presets` | `lr_list_presets` | have | `kind: "metadata"` (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24]; each with the fields it sets, read from its file (#330), WORKED on LrC 16.1 [handle: `docs/reports/phase11/BRACKETS-PRESETS.md`, run of 2026-12-26] |
| `apply_metadata_preset` | `lr_apply_metadata_preset` | have | `confirm: true`; answers each photo's fields that changed, before and after (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24]; `dry_run: true` shows each photo's current and new values and writes nothing (#330) |
| (none) | `lr_create_metadata_preset` | ours | A new preset from fields or from a photo's own text, shown before it is written; the SDK has no way to make one, so the plugin writes the file (#330); Lightroom lists it after a restart; WORKED on LrC 16.1 [handle: `docs/reports/phase11/BRACKETS-PRESETS.md`, run of 2026-12-26] |
| `set_ai_metadata` | `lr_set_ai_metadata` | have | |
| `get_ai_metadata` | `lr_get_ai_metadata` | ours+ | Also the `avg_edit` stamp an accepted session writes (#218 row 9) |
| `audit_catalog` | `lr_audit_catalog` | have | The same eight checks, as counts first and then the photos of one check by uuid and file name; alt text and GPS only when asked for; virtual copies do not count as duplicate names (#309) [handle: `docs\reports\phase11\AUDIT-309.md`] |
| `get_catalog_info` | `lr_get_catalog_info` | have | Path, name, platform, versions, and which release-dependent features work here (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `get_operation_status` | `lr_get_write_status` | have | Lists the latest calls that wrote to named photos, so no operation id has to be known beforehand, and tells photo by photo what is done, failed, in doubt or not started; kept in a local file, so it also answers after the engine or Lightroom restarted (#309) [handle: `docs\reports\phase11\WRITE-STATUS-309.md`] |
| `list_folders` | `lr_list_folders` | have | |
| `get_folder_photos` | `lr_search_photos` | have | `folder` with `include_subfolders` |
| `resolve_photo_ids` | `lr_search_photos` | have | `file_names`, up to 100 exact names: resolved, ambiguous, missing (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `list_collections` | `lr_list_collections` | have | |
| `get_publish_status` | `lr_get_publish_status` | have | Services, a service's collections, a collection's photos by uuid and file name with their status, at most 200 a call (#309); in Lightroom tried only with nothing published, the rest [unverified] |
| `preview_favorites` | `lr_search_photos` | have | `file_names` with `ignore_extension`: a client's JPEG names find the raws; ambiguous and missing names are listed. The AI reads the CSV; no match against an export manifest and no catalog id (#309) |
| `create_favorites_collection` | `lr_create_collection`, `lr_add_to_collection` | have | Two calls after a yes in chat; no single-use preview binding the approval, and an existing name is reused (`created: false`) |
| `create_collection` | `lr_create_collection` | have | |
| `create_smart_collection` | `lr_create_smart_collection` | have | From `lr_search_photos` filters; no folder or collection rule (#218) |
| `get_smart_collection_rules` | `lr_list_collections` | have | `collection_id` or `collection`: the rules as search filters, or as Lightroom keeps them with `editable: false` (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `set_smart_collection_rules` | `lr_edit_collection` | have | `rules`; the id stays; rules the filters cannot express are not replaced (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `rename_collection` | `lr_edit_collection` | have | `new_name` (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `move_collection` | `lr_edit_collection` | have | `move_to`, an existing set or `/` for the top level (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `add_to_collection` | `lr_add_to_collection` | have | |
| `get_collection_photos` | `lr_search_photos` | have | `collection_id` or `collection` by name |
| `remove_from_collection` | `lr_add_to_collection` | have | `remove: true` |
| `delete_collection` | `lr_delete_collection` | have | `confirm: true` |
| `delete_collection_set` | `lr_delete_collection` | have | `collection_set`; `delete_contents: true` when it is not empty, `confirm: true` always (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `set_keywords` | `lr_set_keywords` | have | Keyword paths |
| `remove_keyword_subtree` | `lr_remove_keyword_subtree` | have | |
| `list_keywords` | `lr_list_keywords` | have | The plugin keeps the walked tree 2 minutes, dropped on its own keyword writes; `refresh: true` reads it again (2026-10-28, PERF.md) |
| `rename_keyword` | `lr_rename_keyword` | have | |
| `set_keyword_synonyms` | `lr_set_keyword_synonyms` | have | Replace, add or remove (#309); WORKED on LrC 16.1 [handle: `docs/reports/phase11/LIBRARY-309.md`, run of 2026-12-24] |
| `undo_last_step` | `lr_undo_last_step` | have | `confirm: true`; refused while a session is open or left open (D2) |
| `set_rating_and_flag` | `lr_set_rating`, `lr_set_flag` | have | Two calls instead of one write; no `flag_revisions` conflict check. Replaces upstream's `set_rating` and `set_flag` |
| `set_color_label` | `lr_set_color_label` | have | |
| `remove_photos_from_catalog` | `lr_remove_photos` | have | `confirm: true`, Lightroom Classic 14.3 or later, a master refused without all its virtual copies; unpicked Variants copies after `lr_end_session` (D3, #218 row 10) |
| `import_photos` | `lr_import_photos` | have | Upstream's list of file types (#218 row 11) |
| `export_photos` | `lr_export_photos` | have | Format, quality and size. Upstream's export preset and settings arguments are not there; `lr_list_export_presets` gives a preset's settings as its arguments; JPEG XL and AVIF output is #282 |
| `list_export_presets` | `lr_list_export_presets` | have | Each preset as `lr_export_photos` arguments, and the settings those cannot carry; the files are parsed, never run (#309) |
| `export_photo_metadata` | `lr_export_metadata` | have | |
| `list_develop_presets` | `lr_list_presets` | have | |
| `get_develop_preset` | `lr_get_preset` | have | |
| `compare_develop_presets` | `lr_compare_presets` | have | |
| `create_develop_preset` | `lr_create_checkpoint`, `lr_create_preset_from_active` | have | Checkpoint hidden from the Presets panel; the second one makes a visible preset |
| `export_develop_preset` | `lr_export_preset` | have | |
| `export_develop_settings` | `lr_export_metadata` | have | `develop`: all settings (SDK names too), or chosen canonical names, in the same JSON file; at most 500 photos a call, never over a file (#309); in Lightroom 16.1 [handle: `reports/phase11/DEVELOP-309.md`] |
| `resume_operation` | `lr_get_write_status` | have | By another route: the original tool is called again with only the photos `not_started`, and those in doubt that turn out unwritten; for every tool that names photos, not only presets and copies. Nothing is written into the catalog [stated: Jim, 2026-12-25, decision D2, "A: status tool"] [handle: `docs\reports\phase11\WRITE-STATUS-309.md`] |
| `apply_develop_preset` | `lr_apply_preset` | ours+ | Snapshot per photo first, before/after values (#215) |
| `copy_develop_settings` | `lr_sync_series` | ours+ | Snapshot per photo, optional brightness matching; masks are not carried yet (#274) |
| `match_photo_style` | `lr_get_metadata`, `lr_sync_series` | have | Two calls: read the reference's settings, then sync them as `settings` with a `parameter_mask` that leaves out `white_balance` and `lens`; a snapshot per target [inference: from the two tool schemas; not tried as a pair] |
| `compare_edits` | `lr_compare_edits` | have | 1-4 variants on temporary virtual copies and an optional reference JPEG in one image, with metrics; the copies are removed again, and one that could not be is named. Variants are required; upstream's proposal from a reference JPEG alone and its named regions are not offered [upstream claim: `tool-contracts.ts`] (#309) |
| `preview_batch` | `lr_set_develop_settings` | have | `dry_run: true`: each photo's settings before and after, nothing written; `items` for each photo's own settings; AI updates are not part of it (#309) |
| `approve_batch` | `lr_set_develop_settings` | have | `proposal_id` with `confirm: true` writes exactly the dry run, once, within 30 minutes; a photo changed since is skipped (#309) |
| `set_develop_settings` | `lr_set_develop_settings`, `lr_step` (canonical names) | ours+ | Keys of the pinned dump only, the canonical ones range-checked; snapshot first, written in Develop, read back, put back when a key is not taken (D1). `lr_step` keeps the per-pass limits and clipping guard |
| `get_point_colors` | `lr_get_metadata` | have | `raw: true`, `develop.point_colors`: the stored swatches, without opening Develop; a mask's are in `lr_list_masks` (#309) |
| `edit_point_colors` | `lr_edit_point_colors` | have | Add, update, delete or clear; snapshot first, the stored list compared, put back when not taken (#309); in Lightroom 16.1 [handle: `reports/phase11/DEVELOP-309.md`] |
| `get_lens_blur` | `lr_get_metadata` | have | `raw: true`, `develop.lens_blur`, without opening Develop; the bokeh as Lightroom's number, not its name (#309) |
| `set_lens_blur` | `lr_set_lens_blur` | have | Up to 25 photos; snapshot first, the stored values compared, put back when not taken (#309); in Lightroom 16.1 [handle: `reports/phase11/DEVELOP-309.md`] |
| `get_develop_range` | `lr_get_develop_range` | ours+ | Lightroom's range and value beside this engine's static one, differences flagged; in Lightroom 16.1 [handle: `reports/phase11/DEVELOP-309.md`] (#309) |
| `set_process_version` | `lr_set_process_version` | have | `confirm: true`; a masked downgrade is skipped |
| `set_crop` | `lr_crop` | have | Box, aspect and straighten angle in the uncropped upright frame, inside an edit session; the earlier crop comes back as `crop.before`. Mirrored photos are refused. Upstream frames edges after Transform; ours with Transform on is [unverified] |
| `set_upright_guides` | `lr_set_upright_guides` | have | 2-4 guides in the preview's frame, crop included; snapshot first, each key read back, put back when Lightroom did not take it. One photo per call; upstream's takes up to 50 [upstream claim: `tool-contracts.ts`]. Straightened a test chart in Lightroom 16.1, cropped too [handle: `reports/phase11/DEVELOP-309.md` "Run 1"] (#309) |
| `create_virtual_copies` | `lr_create_virtual_copies` | have | |
| `list_develop_snapshots` | `lr_list_snapshots` | ours+ | Marks LrC-AVG's snapshots and the session that needs one |
| `create_develop_snapshot` | `lr_create_snapshot` | have | Named `AVG <name>` |
| `apply_develop_snapshot` | `lr_apply_snapshot` | ours+ | Takes an `AVG pre-apply` snapshot first |
| `delete_develop_snapshot` | `lr_delete_snapshot` | ours+ | Refuses a snapshot a session still needs |
| `apply_auto_adjustments` | `lr_apply_auto` | have | Snapshot first |
| `reset_develop_adjustments` | `lr_reset` | have | `confirm: true`, snapshot first |
| `update_ai_settings` | `lr_update_ai_settings`, `lr_apply_preset`, `lr_create_mask` | have | Snapshot first; every photo named is updated, only AI masks are detected and waited for; in Lightroom 16.1 [handle: `reports/phase11/DEVELOP-309.md`] (#309) |
| `apply_denoise` | `lr_apply_denoise` | have | Ported in PR #191 |
| `list_spots` | `lr_spots`, `lr_get_metadata` | have | Action `list`; `raw: true` gives the stored ones without opening Develop (#309); in Lightroom 16.1 [handle: `reports/phase11/DEVELOP-309.md`] |
| `update_spot` | `lr_spots` | have | Action `set_opacity`, heal spots only, as upstream; refused when the spot is no longer the one listed (#309); in Lightroom 16.1 [handle: `reports/phase11/DEVELOP-309.md`] |
| `delete_spot` | `lr_spots` | have | Action `delete`, `confirm: true`; snapshot first (#309); in Lightroom 16.1 [handle: `reports/phase11/DEVELOP-309.md`] |
| `list_masks` | `lr_list_masks` | have | A colour range's stored `sample` {l, a, b} and a depth range's trapezoid (#210) |
| `create_gradient_mask` | `lr_create_mask` | have | Linear and radial |
| `update_gradient_mask` | `lr_edit_mask` | have | |
| `create_brush_mask` | `lr_create_mask` | have | Strokes with radius (fraction of the long edge), flow, feather, density and erase (#217); Size, a screen size, is not offered |
| `add_brush_strokes` | `lr_edit_mask` | have | `geometry.strokes` on a brush adds strokes after its own, erase strokes included (#217) |
| `create_range_mask` | `lr_create_mask` | have | Luminance, colour and depth; the colour as `copy_sample_from` or `geometry.sample` {l, a, b} (#210); the engine's own point sample (the preview's RGB) is refused since `npm run masks:verify` (2026-10-28: it missed the red asked for on one photo of two) |
| `delete_masks` | `lr_delete_mask`, `lr_delete_empty_masks` | have | One mask per call, one component with `lr_edit_mask` `remove_part`. Empty masks: Lightroom's own `catalog:deleteAllEmptyMasks`, a snapshot first (upstream folded `delete_empty_masks` into this tool) |
| `set_mask_adjustments` | `lr_edit_mask` | have | |
| `get_mask` | `lr_list_masks` | have | Each mask's sliders and swatches; `live_mask_id` reads one mask's curves and swatches from Develop. Inside an edit session. Replaces upstream's three `get_mask_*` tools |
| `set_mask_visibility` | `lr_edit_mask` | have | `active` hides a whole mask, with `part` one component, written in the mask table; in Lightroom 16.1 [handle: `reports/phase11/DEVELOP-309.md`] (#309) |
| `invert_mask` | `lr_edit_mask` | have | In place with `inverted`; as a copy with `copy: true`, one-part masks, an AI copy computed afresh (#217) |
| `create_mask` | `lr_create_mask` | have | Subject, sky, background, and the landscape categories and people parts that upstream folded into this tool. One-person kinds were under check in #210 (`npm run masks:verify`); a mirrored photo refuses points and geometry. The depth-map check of `depth_range` is #297 |
| `create_mask_batch` | `lr_create_mask_batch` | have | The AI kinds that need no point; snapshot per photo, taken out again where nothing is found (#309); in Lightroom 16.1 [handle: `reports/phase11/DEVELOP-309.md`] |
| `set_mask_curves` | `lr_edit_mask` | have | `curves` main, red, green, blue as [input, output] points, through `LrDevelopController` on the photo open in Develop, each read back (#217); the main and red curves in Lightroom 15.6 [handle: `reports/phase11/MASK-CONTROLLER.md`], green and blue [unverified] |
| `edit_mask_point_colors` | `lr_edit_mask` | have | `point_colors` add, update, delete or clear, through `LrDevelopController` on the photo open in Develop (#217; the mask-table route did not show in Lightroom); a swatch added in Lightroom 15.6 [handle: `reports/phase11/MASK-CONTROLLER.md`] |
| `combine_mask` | `lr_edit_mask` | have | `combine` add, subtract, intersect, in the forms checked in Lightroom |

Count: 94 `have`, 11 `ours+`, 0 `planned`, 5 `not planned` [handle: `engine/tests/parity-map.test.ts` pins these counts].

## LrC-AVG tools with no upstream counterpart

The edit loop and its records: `lr_help`, `lr_begin_session`, `lr_step`, `lr_probe`, `lr_set_regions`, `lr_select_variant`, `lr_approve_pass`, `lr_end_session`, `lr_get_session_log`. The look library: `lr_list_intents`, `lr_get_intent`, `lr_save_intent`, `lr_delete_intent`. Upstream's nearest is a prompt-level skill with no pass cap, guardrails or session state [handle: `docs/reports/phase10/AUTOMAAT_COMPARE_2026-10-26.md` section 6.1].

Looking through a shoot: `lr_get_contact_sheet`, up to 20 photos by uuid in one numbered grid image with each cell's metrics (issues #111, #112), which the MCP prompts `lrc-avg-cull`, `lrc-avg-keyword` and `lrc-avg-batch` chain with the catalog tools [handle: `engine/src/mcp/tools-sheet.ts`, `engine/src/mcp/prompts-shoot.ts`].

## Using both servers

The two Lightroom plug-ins have different identities and ports:

| | Automaat/lightroom-mcp | LrC-AVG |
|---|---|---|
| Toolkit id | `com.lightroom.mcp` [handle: upstream `plugin/LightroomMCP.lrplugin/Info.lua:5` at `c1cda03`] | `com.lrcavg.gateway` from the setup and the release zip, `com.lrcavg.gateway.dev` from this repo [handle: `engine/src/setup/plugin-id.ts:8-11`; `plugin/LrC-AVG.lrplugin/Info.lua:36`] |
| Plug-in name | "Lightroom MCP" [handle: upstream `Info.lua:6`] | "LrC-AVG (Autonomous Vision Gateway)", or "LrC-AVG (dev)" [handle: `engine/src/setup/plugin-id.ts:10-11`; `plugin/LrC-AVG.lrplugin/Info.lua:37`] |
| Ports (127.0.0.1) | 58763 request, 58764 response [handle: upstream `plugin/LightroomMCP.lrplugin/PluginInfoProvider.lua:59-60`, `server/src/ports.ts:1`] | 8765 commands, 8766 responses, changeable in Plug-in Manager [handle: `plugin/LrC-AVG.lrplugin/Bridge.lua:2-3`, `Prefs.lua:44`; `engine/src/bridge/endpoint.ts:19-20`] |
| Platforms | macOS and Windows | Windows |

So both can be added in File > Plug-in Manager at once without a clash of id or port [inference: neither the ids nor the ports overlap; running both together has not been tried, `[unverified]`]. Upstream names MIDI2LR as a plug-in that also takes 58763/58764 [upstream claim: `server/src/port-owner.ts:192`].

**Cautions** (all `[inference]`, none observed):

- **Tool count.** Upstream lists only its `core` toolset by default (39 of its 110 tools); `develop`, `masks`, `analysis`, `workflow` and `delivery` are opted into with `--toolsets` or `LIGHTROOM_MCP_TOOLSETS` [upstream claim: `server/src/toolsets.ts` `parseToolsets`; the count from the `toolset:` lines of `server/src/tool-contracts.ts` at `c1cda03`]. So with both servers on, the AI sees about 106 tools (39 + 67), 55 with LrC-AVG's `edit` profile (39 + 16), or 177 with every upstream toolset on. Long tool lists cost context and make a wrong pick likelier; see issue #165 and decision D6 (README "Tool profiles").
- **Guardrails can be bypassed.** During an LrC-AVG edit session the AI could call upstream's (`develop` or `core` toolset) `set_develop_settings`, `apply_develop_preset`, `reset_develop_adjustments` or `undo_last_step` on the same photo. Those writes do not pass LrC-AVG's limits, clipping checks or named History steps, and LrC-AVG's pass measurements would then describe settings it did not make. **Abort** still applies the `AVG pre-session …` snapshot.
- **Two plug-ins moving the view.** Both switch Lightroom to Develop and change the selection for some tools (Denoise, Auto, snapshots, virtual copies). Two such calls at the same moment, one per server, could interleave.
- **Private metadata is per plug-in.** Upstream's `aiScore`/`aiReason` and ours are separate fields under separate toolkit ids, so a score written by one server is not read by the other.

**Which server for which job:**

| Job | Use |
|---|---|
| Editing a photo with a look, measured passes, the HUD and Abort | LrC-AVG alone: turn the Automaat server off in the AI app for that chat (where each app keeps its server list: [`CLIENTS.md`](../CLIENTS.md)) |
| Search, keywords, collections, IPTC, ratings, import, export, presets, snapshots | Either; LrC-AVG returns the earlier values and an undo hint with each write |
| One AI mask on many photos | Either; LrC-AVG's `lr_create_mask_batch` takes a snapshot of each photo and takes the mask out again where nothing is found |
| macOS | Automaat; LrC-AVG is Windows only (decision D4) |
