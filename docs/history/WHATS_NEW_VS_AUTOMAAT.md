# LrC-AVG compared with the original Lightroom MCP

> Frozen 2026-12-26: history of the comparison with Automaat/lightroom-mcp, no longer kept current. Parity now means the Lightroom Classic SDK: [SDK_COVERAGE.md](../SDK_COVERAGE.md).

*Release-note style comparison for users. Written 2026-10-09 against LrC-AVG engine 0.23.0 / plugin 0.19.0 and the original project as vendored in this repository (commit `a160e7a`). Stale rows corrected 2026-10-27 for LrC-AVG 1.5.0 (61 tools) against the original's live repository at commit `1040453` (68 tools); the sections that describe LrC-AVG's own features are otherwise as written on 2026-10-09. The counts and the rows about what each side has were corrected again 2026-12-23 against commit `c1cda03` (v0.32.0, 110 tools), and LrC-AVG 1.10.0 (67 tools). Updated 2026-12-25 for the next release (89 tools): what is new since 1.10.0, and which tools were checked in Lightroom. Tool by tool: [`PARITY.md`](PARITY.md). Analysis behind the update: [`reports/phase10/AUTOMAAT_COMPARE_2026-10-26.md`](../reports/phase10/AUTOMAAT_COMPARE_2026-10-26.md).*

## New since 1.10.0

In this repository, not in a release yet: twenty-one new tools. 105 of the original's 110 now have an equivalent.

| Area | What you can ask for now | Checked in Lightroom 16.1 |
|---|---|---|
| Develop | Lens Blur, Point Color for the whole photo, listing, fading and deleting Remove spots, Guided Upright, Lightroom's own slider ranges, AI mask updates | `docs/reports/phase11/DEVELOP-309.md` |
| Many photos | One AI mask on up to 100 photos; your usual settings per camera and ISO; Develop settings exported to a file | same report |
| Masks | One part of a mask hidden or shown | same report |
| Collections | Renamed, moved, a smart collection's rules read and replaced, a collection set deleted | `docs/reports/phase11/LIBRARY-309.md` |
| Metadata | Metadata presets, usage terms, copyright and website links, keyword synonyms | same report |
| Library | Photos rotated, Smart Previews built and removed, up to 100 file names looked up at once, the open catalog named | same report |
| Culling | Near-identical frames grouped with a suggested keeper, keepers marked on a contact sheet of up to 20; dust, a tilted horizon and leaning walls marked on a preview | `docs/reports/phase11/REVIEW-309.md` |
| Compare and review | Up to four versions of a photo beside a reference JPEG on temporary copies; a batch's changes shown first and written once after a yes | same report |
| Delivery | Export presets read as settings Claude can export with; what is published and what changed since; a client's JPEG names matched to the raw files | same report; published collections and their photos `[unverified]` |
| Catalog audit | One look through the whole catalog: missing originals and Smart Previews, unfinished AI masks, shared file names, missing copyright, edits not published yet; alt text and GPS on request | not yet `[unverified]` |
| Interrupted batches | After a timeout, a lost connection or a restart: which photos were done, are in doubt or were not started, so that Claude goes on with the rest only | not yet `[unverified]` |
| Keywords | All keywords of a photo replaced or cleared in one write, up to 500, after a yes | `docs/reports/phase11/FIXES-2026-12.md` |
| Privacy | Exports leave the photo's GPS position out unless you ask to keep it; what an export preset would lose is named | same report |
| Read-only mode | `LRC_AVG_READ_ONLY=true`: Claude can look at the catalog and change nothing | does not reach Lightroom; tested in `engine/tests/tool-profiles.test.ts` |

LrC-AVG's own additions to these tools: a snapshot before each Develop change, a read-back after it, and the photo put back when Lightroom did not store what was asked.

## The short version

LrC-AVG started from [Automaat/lightroom-mcp](https://github.com/Automaat/lightroom-mcp) (MIT license, by Marcin Skalski), a connector that lets Claude work with your Lightroom Classic catalog. That project is a **remote control**: you tell Claude to change a setting, and the setting changes.

LrC-AVG keeps the idea of connecting Claude to Lightroom, and adds an **editing assistant on top**: Claude edits a photo in several rounds, looking at the photo after each round, with limits that protect your highlights and shadows, and an easy way back at any point.

| | Original (Automaat) | LrC-AVG |
|---|---|---|
| Main idea | Claude controls Lightroom | Claude edits a photo the way a photographer does: adjust, look, refine |
| Does Claude see the photo? | On request: `get_photo_preview` and `get_photo_stats` (at `c1cda03`; the 2026-09-22 snapshot had neither) | Yes. Claude looks at a fresh preview and its measurements after every round |
| Protection against over-editing | None built in | Limits on how far each slider moves per round, and on blown highlights and crushed shadows |
| Undo | Snapshot tools and a global "undo last step" (at `c1cda03`), used when Claude or you call them | A snapshot before every edit, a named History step per round, and an **Abort** button that puts the photo back; Lightroom's global undo too, between sessions (decision D2) |
| Live view of what Claude is doing | None | A floating window (the HUD, and a separate "Deck" window) |
| Ready-made looks | None | 14 editing styles (landscape, portrait, night sky, black and white, three classic methods, and more), and your own edits saved as looks |
| Platforms | Mac and Windows | Windows only (so far) |
| AI apps | Claude Desktop, Claude Code, Codex, Cursor, and others | Claude Desktop; Claude Code also tested; set-ups for others in `docs/CLIENTS.md` |
| Tools | 110 (at `c1cda03`), of which 39 are listed by default | 88, under `lr_*` names; 105 of the original's 110 have an equivalent (see `PARITY.md`) |

## What is new in LrC-AVG

### 1. Claude edits in rounds and looks at the result

The original has Claude set sliders directly; since the snapshot LrC-AVG forked from, it can also show Claude a preview on request, and its closed loop is a written skill without pass limits or guardrails (`docs/reports/phase10/AUTOMAAT_COMPARE_2026-10-26.md` section 6.1). In LrC-AVG, Claude edits in short rounds (up to 8 by default, 1–16 in settings). Before each round it looks at a fresh preview of your photo and at measurements of it, then decides what to change next. The first round, "pass 0", sets the camera profile and lens corrections.

### 2. Guardrails keep the edit in bounds

- Each slider can only move a limited amount per round, and the allowed amount shrinks as the rounds go on, so the edit settles instead of swinging back and forth.
- By default at most 0.5 % of the pixels may be blown out and 1.0 % crushed to black. A round that goes beyond that is corrected or undone.
- Every round you can read what changed, in Lightroom's own slider names.

### 3. Every edit can be undone

- Before each edit, LrC-AVG saves a Develop snapshot named **AVG pre-session …**. **Abort** returns the photo to it.
- Each round is its own named step in History.
- Everything uses Lightroom's normal Develop sliders. There is no hidden layer, nothing is baked into pixels, and your original files are never touched.

The original does not add any of this: its changes are plain writes, with no snapshot and no named History step (see the sources table).

### 4. A live window while Claude works

- **The HUD** is a small floating window inside Lightroom. It says in plain words whose turn it is ("Claude is working. Nothing needed from you." or "Your turn: …"), what changed in the latest round, and offers **Accept** and **Abort**.
- **The Deck** is a separate always-on-top companion window that shows the same information without sitting inside Lightroom.
- Every button also has a menu item under **File > Plug-in Extras**.

### 5. You stay in charge when you want to

- **Approve each pass** mode: Claude waits for your OK before every round after the first.
- **Variants** mode: Claude makes three differently styled copies of a photo, you pick one, and the remaining rounds go to your pick.
- A settings page in **File > Plug-in Manager** for the number of rounds, clipping limits, preview size and more.

### 6. Fourteen ready-made looks ("intents")

Black and white; Landscape (blue hour, forest shade, golden hour, midday high contrast, overcast flat light); Neutral technical correction; Night (stars and Milky Way); Pet fur detail; Portrait (natural light, skin first); three classic methods (Zone System, high key, low key). You can describe your own look, or save one of your edits or presets as one, after you approve it. Looks know the difference between raw photos and JPEG/TIFF/PNG photos, and start each with the right profile and white balance.

### 7. Masks inside an edit

Claude can create, change, list and delete masks during an edit: linear and radial gradients, luminance, colour and depth ranges, brushes, and Lightroom's AI masks (sky, subject, people and others). If Lightroom is slow or stuck computing an AI mask, the HUD says so and nothing is written to the photo until Lightroom answers.

### 8. Apply an edit across a series

After you accept an edit, Claude can copy it to the selected photos (up to 500, about 40 seconds of work per request), or match each photo's brightness to the edited one (for bursts of the same scene). Each photo gets its own **AVG pre-sync …** snapshot first. Photos with a missing original file are skipped and reported.

### 9. More catalog tools

Both projects can search, rate and keyword photos, manage collections, and export and import (the original's export already offers JPEG, PNG, TIFF or the original file, with rename/overwrite/skip choices). LrC-AVG adds:

- Keywords in a hierarchy (`Places|Europe|Paris`) and a keyword-tree listing.
- Setting or removing GPS positions (the original can read GPS, not change it); not yet tried in Lightroom `[unverified]`.
- Collection sets, and taking photos out of a collection.
- A "before" value in every answer for ratings, keywords and GPS, so Claude can put them back on request.
- Saving the current settings as a Lightroom preset.

Since 2026-10-27 (version 1.5.0) LrC-AVG also has the original's newer catalog, preset and Develop tools: search by camera, lens, ISO, focal length, flag, colour label and file type; colour labels; smart collections and deleting collections; renaming keywords and removing a keyword tree; the folder list; IPTC creator, copyright and location; metadata export; Develop presets listed, read, compared, exported and applied; Auto Tone and Auto White Balance; Reset; process version; snapshots; virtual copies; sharpness and statistics for up to 20 photos; fast cached previews. Each write takes a snapshot first or returns the earlier values. These were checked in Lightroom Classic 15.6 (`reports/phase11/CATALOG-PARITY.md`, `DEVELOP-PARITY.md`, `PRESET-PARITY.md`, `METRICS-PARITY.md`).

### 10. Honest, readable errors

Claude is told clearly why something was refused: an old process version, a missing original file, a setting your Lightroom does not offer, and so on. It no longer has to guess from a raw error string. A photo that cannot be edited safely is refused up front.

### 11. A record of every edit

Each session writes a log of what was changed and why, and each accepted session also writes a "recipe" file with its final settings. Logs and your own looks live under `%LOCALAPPDATA%\LrC-AVG`.

### 12. Cleaner installation and uninstall

- Installation is explicit: a setup command adds the engine to Claude Desktop, saves a backup of Claude Desktop's config first, and changes nothing if run twice. The original copies its plugin into Lightroom's folder by itself the first time it runs.
- A one-line command removes it again, and an uninstall section lists every folder LrC-AVG uses.
- LrC-AVG talks to Lightroom only on your own computer.

## What the original does that LrC-AVG does not (yet)

*Updated 2026-12-24; the full list is [`PARITY.md`](PARITY.md).*

| Original feature | In LrC-AVG |
|---|---|
| Mac support | Not supported. Windows only so far (Jim's open decision D4, epic #207) |
| Other AI apps (Claude Code, Codex, Cursor, Windsurf, VS Code) | Claude Desktop and Claude Code tested; the others have set-ups in `docs/CLIENTS.md`, some not tested |
| One-click Claude Desktop `.mcpb` installer and standalone binaries | A Windows setup with its own Node.js (release v1.1.0); a `.mcpb` for Claude Desktop from release v1.10.0; no standalone binaries |
| Rights usage terms, copyright info URL and creator website | `lr_set_iptc` (`docs/reports/phase11/LIBRARY-309.md`, Lightroom 16.1) |
| Lens Blur, Remove spots, global Point Color | `lr_set_lens_blur`, `lr_spots`, `lr_edit_point_colors` (`docs/reports/phase11/DEVELOP-309.md`, Lightroom 16.1) |
| Guided Upright | `lr_set_upright_guides`, one photo at a time (same report) |
| Smart Previews, metadata presets, renaming and moving collections | `lr_smart_previews`, `lr_apply_metadata_preset`, `lr_create_metadata_preset` (`docs/reports/phase11/BRACKETS-PRESETS.md`), `lr_edit_collection` (`docs/reports/phase11/LIBRARY-309.md`, Lightroom 16.1) |
| Duplicate groups, exposure brackets, a culling board, suggested corrections | `lr_find_duplicates`, `lr_get_contact_sheet`, `lr_suggest_corrections` |
| Export presets, publish status | `lr_list_export_presets`, `lr_get_publish_status` (`docs/reports/phase11/REVIEW-309.md`) |
| Catalog audit | `lr_audit_catalog` |
| Status of an interrupted write | `lr_get_write_status` |
| Search on an Immich photo server | Not planned: LrC-AVG does not use the network |
| Local AI keyword suggestions and visual search (needs Python) | Not planned |

## Where LrC-AVG is limited today

- Tested on **one Windows 11 PC** with Lightroom Classic 15.5.1 and 15.6, and 16.1 for the newest tools. 15.0 is the supported baseline.
- Crop and straighten only inside an edit (`lr_crop`); Guided Upright only outside one, one photo at a time; no other geometry tools. HDR photos edit, with exposure limited to ±5.
- One edit session at a time. Catalog tools (sync, ratings, keywords and so on) wait until the session ends.
- Photos on older Lightroom process versions are refused until you update them in Develop, or with `lr_set_process_version` (1.5.0).
- Some features have been tested against a simulated Lightroom but not yet in Lightroom itself (for example setting GPS positions and depth range masks). The sources table marks them.
- The newest release is v1.10.0 (2026-10-31), as a Windows setup. What is listed under "New since 1.10.0" is not in it.

## Credit

LrC-AVG is built on the original Lightroom MCP by Marcin Skalski, used under the MIT license. The original copyright notice and license text are kept in `vendor/automaat/LICENSE` and the packaged half's `THIRD_PARTY_NOTICES.md`. LrC-AVG is not affiliated with or endorsed by Adobe or Anthropic.

## Sources for the claims above

Paths are in this repository. "Original" means the copy under `vendor/automaat/`, commit `a160e7a` (2026-09-22). The 2026-10-27 corrections compare against the original's live repository at commit `1040453` (2026-10-26), as `docs/reports/phase10/AUTOMAAT_COMPARE_2026-10-26.md` did. `[unverified]` means not yet observed in Lightroom.

| Claim | Handle |
|---|---|
| Original (at `a160e7a`) has 18 tools; none returns images; no snapshots or virtual copies; apply/copy/set develop writes have no History name | `docs/AUTOMAAT_SURVEY.md` sections 4.5–4.6, 5, 7 |
| Original runs on Mac and Windows with several AI apps, `.mcpb` bundle and binaries | `vendor/automaat/README.md` (top and "Install (other AI tools)"), `vendor/automaat/mcpb/manifest.json` |
| Original copies its plugin into Lightroom's Modules folder on start | `docs/AUTOMAAT_SURVEY.md` section 5 "Auto-install side effect" |
| Original at `c1cda03` has 110 tools, 39 listed by default; 105 have an LrC-AVG equivalent; the gaps | `docs/history/parity/upstream-tools-c1cda03.txt`; `docs/history/PARITY.md` (94 have, 11 ours+, 5 not planned), kept by `engine/tests/parity-map.test.ts`; upstream `server/src/toolsets.ts` [upstream claim] |
| LrC-AVG exposes 89 tools (issues #309, #330) | `TOOL_DEFS` in `engine/src/mcp/server.ts`; `engine/tests/parity-map.test.ts` checks that `docs/history/PARITY.md` names each |
| Tone curves since Phase 10 | `engine/src/params/canonical.ts:21` (`CurveParam`); `docs/reports/phase10/S14.md` "Verdict" |
| Releases | `gh release list`, 2026-12-24: "LrC-AVG v1.10.0, Latest, 2026-10-31T14:31:12Z", "LrC-AVG v1.1.0, 2026-10-24T23:09:47Z" |
| Claude Code tested with LrC-AVG | `docs/CLIENTS.md:30`, `docs/reports/phase8.5/clients.md` |
| Original at `c1cda03`: previews, stats, snapshot tools, undo last step | upstream `server/src/tool-contracts.ts:1019` (`get_photo_preview`), `:1845` (`undo_last_step`); the snapshot tools in `docs/history/parity/upstream-tools-c1cda03.txt` |
| HDR photos edit with exposure ±5 | `README.md` "Known limitations" |
| The 1.5.0 tools worked in Lightroom 15.6 | `docs/reports/phase11/CATALOG-PARITY.md`, `DEVELOP-PARITY.md`, `PRESET-PARITY.md`, `METRICS-PARITY.md`, "Verdict" of each |
| Rounds, guardrails, defaults, snapshot and History names | `README.md` "Your first session", "Settings"; `engine/src/mcp/defs-session.ts` |
| Rounds, clipping limits and Abort worked on the Phase 5 check | `docs/reports/phase5/PHASE5.md` "Numbers" |
| HUD and its buttons, menu items | `README.md` "The HUD", "Menu items"; `plugin/LrC-AVG.lrplugin/Info.lua` |
| The Deck was accepted by Jim | `docs/reports/phase7/PHASE7.md` "Verdict" |
| Fourteen intents; per-pipeline profile and white balance | `engine/intents/*.json`; `README.md` "What else you can ask"; `docs/reports/phase8/S10.md`. Behaviour on rendered photos in Lightroom: `[unverified]` |
| Mask tools and their stuck-Lightroom handling | `engine/src/mcp/defs-masks.ts` |
| Series sync limit (500, 40 s per request) and per-photo snapshot | `README.md` "What else you can ask"; `engine/src/sync/types.ts:18`; `engine/src/library/files.ts:35` |
| Keyword paths and GPS set/remove; the original only reads GPS | `engine/src/mcp/defs-catalog.ts`; `vendor/automaat/server/src/tool-contracts.ts:228-241`. A keyword path in Lightroom 15.6: `docs/reports/phase11/CATALOG-PARITY.md`; GPS writes `[unverified]` |
| Missing-original refusal | `engine/tests/offline-original.test.ts` (simulated Lightroom); in Lightroom: `docs/reports/phase8/offline.md` "Observed", the re-run |
| Setup backup and no-change rerun; uninstall | `README.md` "Install", "Uninstall"; `docs/reports/phase6/package-smoke/smoke.txt` |
| Windows only, one PC, LrC 15.5.1, 15.6 and 16.1 | `README.md` "Known limitations" |
