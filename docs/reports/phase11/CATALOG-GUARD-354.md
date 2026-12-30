---
report: CATALOG-GUARD-354
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6), 2026-12-28: purpose, harness, pre-run findings. Observed: run 1, by the Claude session with access to Jim's PC. Jim's look: 2026-12-29."
date: 2026-12-28
---

# Approved catalogs (issue #354)

## Purpose

1. Is a change to a catalog that is not approved refused, by the engine before it sends the change and by the plugin itself?
2. Do the reading tools keep working there?
3. Does Lightroom give the open catalog's path in a form the list matches (a file, a folder, capitals, slashes)?
4. Do the field and the two buttons on the Plug-in Manager page work?

**Go rule** (proposed [inference]): **go** when every step of the check is as expected and Jim answers question 4 with yes.

## What was built

- The list is on the Plug-in Manager page [stated: Jim, 2026-12-28, issue #354's comment]: catalog files and folders, separated by `|`. Blank means any catalog, as before.
- The plugin refuses every bridge command that is not on its list of reads (`plugin\LrC-AVG.lrplugin\CatalogGuard.lua`, called from `Dispatch.lua`), and reads the path and the list anew for each one. A command added later counts as a change until it is listed [handle: `plugin\spec\CatalogGuard_spec.lua` "keeps the reads"; `engine\tests\catalog-guard.test.ts` holds the list to the engine's].
- The engine asks once per call, so a batch is refused whole (`engine\src\mcp\catalog-guard.ts`). `lr_end_session` is not refused up front, so that an open edit can be abandoned.
- A list that cannot be read refuses every change. The issue asked that the engine not start then; with the list on the page the engine can start, and the AI can say what is wrong.
- No bridge command reads the list in or changes it, so the AI cannot widen it.
- Refused as well: exports and Smart Preview builds, since their tools are not read-only. Not covered: what the user clicks in the HUD (Abort, Put back), and tools that never touch Lightroom, such as `lr_save_intent`.

## Harness

`npm run catalog-guard:check` (`engine\src\devtools\catalog-guard-check.ts`). It asks nothing and takes one catalog, marked with `npm run catalog:throwaway`, that holds at least one photo. Its one write is that photo's own rating, written again. It cannot set the user's list. It lays a second list over it for at most 60 s (`catalog_guard` `try_list`), which can refuse more and never less.

Result: `%TEMP%\LrC-AVG\catalog-guard-check\<time>\result.json`.

## Pre-run findings

- `catalog:getPath` gives "the absolute path of the .lrcat file" [handle: as quoted in `plugin\LrC-AVG.lrplugin\Bridge.lua` `catalogPath`].
- The harness runs to its end against a stand-in, and fails when the plugin lets the command through [handle: `engine\tests\catalog-guard-check.test.ts`]. That shows the harness works, not what Lightroom does.
- That a button's new text shows in the field at once was open before the session of 2026-12-29 ("Observed").

## Steps for Jim

For the test session, one step:

1. Choose **File > Plug-in Manager**, click **LrC-AVG**, and under **Approved catalogs** click **Add the open catalog**. The field shows the path of the open catalog.
2. Click **Clear the list**. The field is empty.
3. Click **Done**.

Question: did the field fill, and then empty? (y/n)

## If something goes wrong

- If the check says `Wrong build`, choose **File > Plug-in Manager**, click **LrC-AVG**, click **Reload Plug-in**, then **Done**, and run it again.
- If a tool still says `CATALOG_NOT_ALLOWED` after the check was stopped half way, wait 60 s: the check's list ends by itself.

## Observed

Run 1, 2026-12-28, Lightroom 16.1, on the build that combines the pull requests of merge batch 1: **WORKED**. Run by the Claude session that has access to Jim's PC, not by Jim [handle: `%TEMP%\LrC-AVG\catalog-guard-check\2026-12-28T14-59-35-705Z\result.json` on Jim's PC, as that session reported it; the file itself was not opened here].

The page, test session of 2026-12-29: the field showed the path of the open catalog after **Add the open catalog**, and was empty after **Clear the list** [stated: Jim, 2026-12-29, steps 1.7 and 1.8, y and y; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md)].

## Verdict

Jim's. By the proposed go rule: **go**, as every step was as expected and question 4 has a yes.
