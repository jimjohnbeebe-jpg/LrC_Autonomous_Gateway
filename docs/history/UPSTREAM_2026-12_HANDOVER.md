---
document_type: handover
project: LrC_Autonomous_Gateway
subject: Automaat v0.32.0 comparison and PR 306 (bridge listener retry, Lightroom quit)
status: closed 2026-12-24; what is left is tracked in issue 309
authored_by: Claude Code (Opus 5.6), cloud session (Linux container), 2026-12-23
---

# Handover: upstream comparison and PR 306, 2026-12-23

> Frozen 2026-12-26: history of the comparison with Automaat/lightroom-mcp, no longer kept current. Parity now means the Lightroom Classic SDK: [SDK_COVERAGE.md](../SDK_COVERAGE.md).

> **Self-attribution.** Written by Claude Code in a cloud session without Lightroom, Windows or the Obsidian vault. It compared upstream with this repo, then built [PR 306](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/pull/306) on branch `claude/modest-ramanujan-6serwf`. Upstream's statements about Lightroom are [upstream claim]. PR, CI and issue states below are as of this date: read them again before acting.

> **Update, 2026-12-24 (Claude Code): closed.** PRs #306, #307 and #310 to #313 are merged, and so are groups 1 (#314 to #316) and 2 (#317 to #319) of [issue #309](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/309), which tracks what is left of the comparison: groups 3 and 4. Read-only mode is issue #285, the Deck's monitor issue #308. The sections below are the state of 2026-12-23.

## 1. Next actions, in order

1. **Read PR 306 on GitHub first**: checks, Greptile's review, any triage table. The cloud session was watching the PR and may have pushed; `git pull` before working, and do not let two sessions push to it at once.
2. **Run the gate on Windows**, on the branch: `npm install`, `npm run build`, `npm test`, `npm run typecheck`, `npm run arch:check`. The engine suite has not been run on Windows for this PR.
3. **Jim's Lightroom check** (section 3).
4. Triage Greptile, then merge, by `.claude\rules\04-workflow.md`. **Do not merge before 2 and 3** [inference: Jim, 2026-12-23, "Proceed where you can without those checks, but do not risk breaking things"].
5. Update the vault `LrC_AVG_STATE.md` (not reachable from the cloud, so not done), then ask Jim which item of section 4 comes next.

Jim's direction [stated: Jim, 2026-12-23]: tests that cannot run in the Linux VM are run on his Windows PC; no extraordinary work to force compatibility. He was away from home and could not do Lightroom checks.

### Also open: PR 307, the dependency updates

[PR 307](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/pull/307), branch `fix/deps-2026-12`, head `78907eb`: six Dependabot security updates in one PR (`ws` 8.23.4, `cookie`, `cross-spawn`, `vite`, `hono`, `@hono/node-server`) [stated: Jim, 2026-12-23, "Combine 6 & close 295"]. #295 is closed. CI is green and Greptile's one finding is fixed and triaged. It is independent of PR 306.

1. On Windows, on that branch: `npm install`, `npm run build`, `npm test`, `npm test -w hud`. The Rust tests have not been run for it anywhere.
2. Jim's Deck check: restart Claude Desktop, open the Deck with Lightroom running, start an edit. The Deck should connect and follow it.
3. Merge when Jim says so, then close #292, #298, #302, #303, #304 and #305 if Dependabot has not. **Do not merge those six themselves**: #304 alone fails `engine/tests/setup-bundle.test.ts:22`, which CI does not run.

Engine tests on Linux: 18 failed, all of them also failing in earlier runs without these updates. Left over: 4 moderate `npm audit` findings in `vitest` and `dependency-cruiser`, no PR yet.

## 2. What PR 306 does

| Problem | Fix | Upstream source |
|---|---|---|
| `Sockets.lua` cleared its rebind flags after `LrSocket.bind`, so a loss reported during the bind was wiped: nothing listened, nothing retried | `bindAgain`: flags cleared before the bind; a bind that dies is bound afresh after 2, 4, 8, 16, then 30 s (`Sockets.due`, used by `Bridge.lua` `tendSockets`) | `76c350f`, PR 518 |
| At Lightroom's quit the monitor loop could bind the ports again, and a connected engine could hold the quit up | New `PluginShutdown.lua` (`LrShutdownApp` in `Info.lua`) stops the bridge | `070695c`, PR 483 |

Why it differs from upstream: a bind that dies skips the once-a-minute limit in `rebindOr`, which would otherwise call `reconnect()` on a dead listener; the growing pause is there because socket work can freeze Lightroom (#174). The figures are [inference].

**Checked** (at `98a25d1`): `busted` 65 passed, and the 4 new listener specs fail on the old `Sockets.lua`; `selene` clean; build, typecheck and `arch:check` pass; CI `arch-check`, `selene` and `busted` green.

**Engine tests on Linux:** 23 failures in the full run. One was this PR's own pattern in `lua-plugin.test.ts`, fixed since. The other 22 also failed on untouched `main` (`9ce6a4f`) in the same container: Windows path assumptions and 5 s timeouts, in `capture-date`, `catalog-files`, `catalog-import-resume`, `cleanroom`, `import-stacks`, `mcp-tools`, `phase2-check`, `settings-tools` and `settings`. If one of these fails on Windows too, compare with `main` before blaming the PR.

**[unverified]:** that Lightroom on Windows reports a loss during the bind; that it hangs at quit; that `PluginShutdown.lua` shares `_G` with the bridge task (if not, the bridge is not stopped and quitting behaves as before [inference]).

## 3. Lightroom check for Jim

1. With the branch checked out, quit Lightroom Classic and open it again.
2. In Claude Desktop, ask: "Use lrc-avg to list my Lightroom collections." You should see your collections.
3. Leave Claude Desktop open and quit Lightroom with File > Exit. It should close normally.
4. Open Lightroom and repeat step 2. You should see your collections again.
5. Say "done".

Claude Code then reads `%TEMP%\LrC-AVG\bridge.log`: "plugin: Lightroom is quitting", then "bridge: stopped (plugin disabled or Lightroom quitting)". No "stopped" line means `_G` was not shared.

**If something goes wrong:** if Lightroom has not closed a minute after step 3, quit Claude Desktop (tray icon > Quit) and say so.

## 4. The comparison, and what is left

Upstream `c1cda03` (v0.32.0, 2026-12-21) has 110 tools; ours at `9ce6a4f` (v1.10.0) has 67. Our pin is `1040453` (68 tools), 184 commits behind; 50 names are new since, 8 are gone [handle: a fresh clone, `git rev-list --count 1040453..HEAD`; tool names grepped from upstream `server/src` and from `engine/src/mcp/defs-*.ts`]. The license is still MIT.

### Upstream fixes that apply to our code

| Problem | Ours (at `9ce6a4f`) | Upstream | Issue |
|---|---|---|---|
| `lr_reset` answers `reset` without checking; a reset that did nothing shows only as an empty `changed` | `DevelopTools.lua:144` | `9a658e6`, PR 545 | none |
| A photo outside the current source: 10 s wait, then All Photographs; upstream tries the photo's own folder first | `DevelopSession.lua:64` | `4a32e33`, PR 506 | none |
| Process version read only as English "Version N" | `DevelopTools.lua:150` | `e508895`, PR 563 | none |
| RAW+JPEG pairs import as two photos | `engine\src\library\files.ts` `importFiles` | `b7c2ad1`, PR 464 | #283 |
| Removing photos on a very large catalog | `Remove.lua:126` | `4bb9dfe`, PR 481 (merged after #286 was written). Skip folders missing on disk: making one the source opens a dialog that blocks the plugin (PR 506) | #286 |
| Depth masks on LrC 16.0 without a depth map | `engine\src\session\masks.ts:263` | `3f4bc5f`, PR 495 | #297 (its refuse-or-warn choice is Jim's) |

Checked and already covered here: duplicate photos in a batch, virtual-copy identity, Windows import paths, root-level `oneOf`/`anyOf`/`allOf` in tool schemas, photos addressed by uuid.

### New upstream tool names since the pin

`apply_metadata_preset apply_photo_suggestions approve_batch audit_catalog build_smart_previews compare_edits create_favorites_collection delete_collection_set delete_spot edit_point_colors export_develop_settings find_duplicate_groups get_catalog_info get_culling_board get_develop_range get_lens_blur get_mask get_operation_status get_photo_previews get_point_colors get_publish_status get_smart_collection_rules list_export_presets list_metadata_presets list_spots match_photo_style move_collection preview_batch preview_favorites remove_smart_previews rename_collection resolve_photo_ids resolve_photo_uuids resume_operation rotate_photos search_immich search_visual_index set_crop set_keyword_synonyms set_lens_blur set_mask_visibility set_rating_and_flag set_smart_collection_rules set_upright_guides suggest_corrections suggest_photo_metadata summarize_develop_settings update_ai_settings update_spot update_visual_index`

Removed: `create_landscape_mask create_people_mask delete_empty_masks get_mask_adjustments get_mask_curves get_mask_point_colors set_flag set_rating`.

Upstream now lists only its 39 core tools by default, so the "about 133 tools" caution in `PARITY.md` is out of date.

## 5. Decisions for Jim

1. **Order of the rest.** Recommended: renew the pin (#284 targets v0.26.0; retarget to v0.32.0), then one fix PR for `lr_reset`, the folder-first selection and #286, then #283 and #297.
2. **Features to take.** Recommended first: read-only mode (#285), an allowed-catalog list, recovery of timed-out writes. Then the Develop group (Lens Blur, Remove spots, global Point Color, Guided Upright, slider ranges). Not recommended: the local AI group, whose setup uses Python (rule 01).
3. **Lightroom 16.** Our newest tested version is 15.6 (`engine\src\bridge\lightroom.ts`). Upstream has tested 16.0 and one macOS build of 16.1; it lists 16.1 on Windows as unverified.
