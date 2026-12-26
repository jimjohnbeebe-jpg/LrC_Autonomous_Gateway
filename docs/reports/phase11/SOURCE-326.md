---
report: SOURCE-326
phase: "11"
status: template
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-25. Observed (Jim): empty, the probe has not run."
date: 2026-12-25
---

# Which collection or folder is open in Lightroom (issues #326 and #324)

## Purpose

"The user can change collections at will without affecting the session. The first step of a 'current collection' request is to read and verify the current collection." [stated: Jim, 2026-12-25, issue #326]. The question: does `active_sources` name what is open in Lightroom, for each kind of source, with and without a photo selected, and anew after each change?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when all nine steps are YES. **Conditional** when only a kind other than collection, smart collection and folder is wrong. **No-go** when a collection's id, name or set is wrong.

## Harness

`npm run source:probe -- --build <commit>` (`engine\src\devtools\source-probe-cli.ts`). It imports one JPEG it draws, and makes one collection set with a collection (holding that photo) and a smart collection. Jim clicks nine sources one after another. After each `y` the probe reads `lr_get_catalog_info` once and compares it with what was asked for:

| Click | Expected |
|---|---|
| Collection "Plain" | `collection`; its id, name and set; `lr_search_photos` with that id finds its photo |
| The same, Ctrl+D | the same, `selected_count` 0 |
| Smart collection "Smart" | `smart_collection`, its id |
| Both, with Ctrl | one of each |
| The set | `collection_set`, its name |
| Any folder | `folder`; `lr_search_photos` takes its path |
| All Photographs, Quick Collection, Previous Import | `all_photographs`, `quick_collection`, `previous_import` |

It removes its photo, its set and its collections.

## Pre-run findings (Claude Code)

- Adobe's reference lists what the call gives: collections, sets, published ones, folders, or one of five constants [handle: `D:\Developer\LightRoom Classic Dev Kit\API Reference\modules\LrCatalog.html`, `getActiveSources`]. It does not list the names that `type()` returns, which the plugin relies on to tell them apart [handle: the same folder, `LrCollection.html`]: [unverified] until this probe.
- Tested without Lightroom: every kind, a source that cannot be read, no photo selected, a batch under way, an older plugin [handle: `plugin\spec\Sources_spec.lua`, `engine\tests\active-source.test.ts`, 2026-12-25].
- The checks catalog holds no photo and 19 folders [handle: `LrC-AVG-Checks-16.lrcat` read with node:sqlite, `select count(*) from Adobe_images` → 0, 2026-12-25], so the probe brings its own.
- **Not covered by the probe**: published collections, which it cannot make.

## Steps for Jim

One go covers this report and [VIEW-324.md](VIEW-324.md). Before step 1, Claude Code puts `D:\Developer\LrC_Autonomous_Gateway` on the commit to test and says so.

1. Quit Claude Desktop (tray icon > Quit). Use a separate PowerShell 7 window, not the terminal inside Claude.
2. In Lightroom Classic: File > Open Catalog, `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`. Lightroom restarts, which also loads the new plugin.
3. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway
   npm run view:probe -- --build <commit>; npm run source:probe -- --build <commit>
   ```
4. Do what the window asks, one click at a time, and type `y` when what it names is open.
5. Wait for "Source probe: WORKED" (or FAILED) and "put back".
6. In Lightroom: File > Open Recent, your normal catalog. Start Claude Desktop again and say "done".

### If something goes wrong

- If it says "is not marked as a throwaway catalog": do step 2 again, then step 3.
- If it says "Wrong build": say so to Claude Code; nothing was sent to Lightroom.
- If Lightroom asks whether to remove the photos: click Remove.
- If it says "put back: NO": do what the line says.

## Observed (Jim)

Not run yet.

## Numbers

| Field | Value |
|---|---|
| Steps YES | |

## Verdict

Jim's.

## Consequences / open questions

- `getActiveSources` stays [unverified] in the plugin's comments until this probe has run.
- An open edit session in Converge mode still stops when the user selects another photo, as before (issue #326, "Related"); not part of this change.
