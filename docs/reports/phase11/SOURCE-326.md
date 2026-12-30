---
report: SOURCE-326
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-25. Observed: Jim's runs of 2026-12-25 and 2026-12-26, read by Claude Code from the saved results. The verdict is Jim's."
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

### Collections made by hand

Issue #326's comment of 2026-12-25 asks what the tools say of a saved web, print, slideshow or book collection ("Web Gallery" was open and `lr_list_collections` did not find it), and the main list asks for a published one. Jim made one of each in the checks catalog, since the plugin has no command for it (`--saved`, build `3fe3329`).
After each one is opened, the probe reads `lr_get_catalog_info` and looks the collection up by its name and, if it got an id, by that. **Expected:** not known. A step is YES when the tool names the open collection or says that it cannot read it, and NO when it says none or another. Where Lightroom's menus have these items: https://helpx.adobe.com/lightroom-classic/help/photo-collections.html and https://helpx.adobe.com/lightroom-classic/help/export-hard-drive-using-publish.html; the book's is [community].

The four saved ones were to be made inside the probe's own collection set, so its removal also shows whether `lr_delete_collection` on a set mentions a collection the plugin does not list. The Hard Drive publish service and its folder stay in the checks catalog. Observed: see "Collections made by hand: first run" below.

**After the fixes** the same command asks for less: a new saved web collection, and the published one that is still there. Expected: `kind: "unsupported"` for the first; id, name and a search by id for the second; the set with the web collection in it not deleted without `delete_contents`, and refused with it (`UNSEEN_COLLECTIONS`). The last rests on `getChildren()` holding what `getChildCollections()` leaves out; if it does not, the warning in `SET_NOT_EMPTY` is all the plugin can do.

```powershell
Set-Location D:\Developer\LrC_Autonomous_Gateway
npm run source:probe -- --build <commit> --saved
```

Observed: see "Collections made by hand: second run" below.

## Observed (Jim)

Run of 2026-12-25, 17:23 local time, LrC 16.1, build `e38259c` [handle: `SOURCE-326\source_probe.json`]: **FAILED: 7 of 9 YES, two clicks got no answer, put back reported NO.** No answer was wrong.

| Click | Result |
|---|---|
| Collection "Plain" | YES: id, name, set, and the search with its id |
| The same, Ctrl+D | YES, `selected_count` 0 |
| Smart collection "Smart" | YES |
| Both, with Ctrl | no answer: `BRIDGE_DISCONNECTED` |
| The set | YES |
| Any folder | YES |
| All Photographs | no answer: `BRIDGE_DISCONNECTED` |
| Quick Collection | YES |
| Previous Import | YES |

- **Why two got no answer: a fault of the probe.** Lightroom stalled 4.4 to 5.6 s, twice in a row, after those clicks, and the probe's connection gave up after about 6 s of silence [handle: `bridge.log`, 17:27:41-17:27:46 and 17:28:23-17:28:27]. The other checks allow 60 s (`SESSION_SILENCE_MS`); this one did not. Fixed.
- **Put back.** The connection dropped the same way while the photo was being removed. Lightroom did remove it: "removed in folders, 1 removed, 0 not, 0 missing" [handle: `bridge.log`, 17:29:10.789], and the collections were deleted (`put_back` in the results).

**The two missing clicks**, run of 2026-12-25, 18:25 local time, build `bfda085`, `--missed` [handle: `SOURCE-326\source_probe-missed.json`]: **WORKED, 2 of 2, put back YES.** Both marked gave `smart_collection` and `collection`; All Photographs gave `all_photographs`.

Two earlier starts did nothing to Lightroom: the open catalog was not the checks catalog (17:14), and Lightroom was not connected yet (17:15).

### Collections made by hand: first run

Run of 2026-12-26, 10:19 local time, LrC 16.1, build `3fe3329` [handle: `SOURCE-326\source_probe-saved.json`]: **FAILED: 1 of 5 YES, put back YES.**

| Open | `active_sources` | Found by its name | Search with its id |
|---|---|---|---|
| Saved web, slideshow, print, book (each) | `[]`, one photo selected | no | no id |
| Published folder "AVG published" | `published_collection`, id, name | no | no: "no collection has id 17348" |

- **Lightroom names nothing while a saved collection is open**, and the plugin's list leaves it out. This is the "Web Gallery" case of issue #326.
- **A set was deleted with its saved collections, without a word about them.** The answer of `lr_delete_collection` lists "Plain" and "Smart" only, and none of the four is in the catalog afterwards [handle: `source_probe-saved.json` `put_back`; `LrC-AVG-Checks-16.lrcat` read with node:sqlite, `AgLibraryCollection`: only "Unsaved Web Gallery" and the like]. That they were inside the set is what Jim was asked to do; the probe could not check it. By the code, a set with only saved ones counted as empty and needed no `delete_contents` [handle: `CollectionTree.lua` at `3fe3329`, `deleteSet`].
- The log since 2026-12-06 shows this command only on sets of the checks: 2026-12-24 `library:check`, the others `source:probe` [handle: `bridge.log`, `delete_collection_set`; whose they were is [inference] from the times].

### Collections made by hand: second run

Run of 2026-12-26, 11:34 local time, LrC 16.1, build `f46b787` [handle: `SOURCE-326\source_probe-saved-run2.json`]: **FAILED: 2 of 3 YES, put back YES.**

- Saved web collection open: YES, `kind: "unsupported"` with the note.
- "AVG published" open: YES, and the search with its id was taken. It holds no photo, so that its photos come back is [unverified].
- The set with "Web" in it: not deleted without `delete_contents`, and the refusal warned of saved collections. **With `delete_contents` it was deleted, not refused**: `getChildren()` does not show the web collection either. As in the first run, that "Web" was in the set is what Jim was asked to do; it is not in the catalog afterwards. The guard was taken out again.

## Numbers

| Field | Value |
|---|---|
| Steps YES | 9 of 9 over two runs; 0 wrong |
| Made by hand | 1 of 5 before the fixes, 2 of 3 after |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Jim's. By the proposed go rule: **go**, all nine YES (seven in the first run, two in the second).

## Consequences / open questions

- Fixed after the first run of the ones made by hand: `kind: "unsupported"` with a note, a search by a published collection's id, and `delete_contents` with a warning for every set.
- **No SDK call we tried shows a saved collection in a set**, so `lr_delete_collection` cannot tell whether a deletion takes one along. It can only warn, or leave the set itself for the user to delete. Decided: the warning is enough [stated: Jim, 2026-12-26, "Warning is enough"].
- The product's own read tools have the same 6 s limit outside a session, so a read right after such a stall can answer `BRIDGE_DISCONNECTED`; issue #325 is about the same limit. Not part of this change.
- An open edit session in Converge mode still stops when the user selects another photo, as before (issue #326, "Related"); not part of this change.
