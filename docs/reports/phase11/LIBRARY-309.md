---
report: LIBRARY-309
phase: "11"
status: template
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-23. Jim: Observed (empty until he runs it)."
date: 2026-12-23
---

# Collections, metadata presets, synonyms, rotation, Smart Previews and lookup (issue #309 group 1)

## Purpose

The tools of issue #309 group 1, built against Automaat/lightroom-mcp `c1cda03` (v0.32.0) in three PRs: collections, metadata and keywords, photos and lookup. The question: does Lightroom do and read back what each tool says it did?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when the check says WORKED, that is every step YES, every answer y and put back YES. **No-go** for the PR whose step says NO.

## Harness

`npm run library:check` (`engine\src\devtools\library-check-cli.ts`, its steps in `library-check.ts`; `ask` in `mask-carry-probe.ts`, the throwaway guard in `throwaway.ts`). It calls the engine's tools by name through `TOOL_DEFS`, with their own argument schemas. It needs all three PRs in one build: a tool that is not there makes its step NO. Results go to `%TEMP%\LrC-AVG\library-check\library_check_<time>.json`. Jim answers in the PowerShell window, as for `npm run import:check`.

What it does, in order:
1. Refuses a catalog that `npm run catalog:throwaway` did not mark (unless `-- --i-know`), and a plugin without these commands.
2. Copies `fixtures\20260906-_OZ80005.NEF` and `fixtures\20260907-_OZ80093.jpg` under new names to `%TEMP%\LrC-AVG\library-check\photos-<time>\`, imports them and makes one virtual copy of the NEF.
3. Lookup: `lr_get_catalog_info`; `lr_search_photos` with `file_names` (one in another case, one missing, a virtual copy, 100 names); `lr_get_metadata` with the right and a wrong `expect_catalog`.
4. Metadata: rights usage terms, copyright info URL and creator website; the metadata preset "AVG check", listed and applied twice (the second changes nothing); synonyms set, changed and cleared.
5. Collections: rename, a change of case, moves into a set and to the top level, a name already there; a smart collection's ten rules read, replaced and put back; a set refused while not empty, then deleted with its contents.
6. Smart Previews: built, refused for removal while the original is away (the check renames its own file for a moment), removed.
7. Rotation: the NEF and the JPEG a quarter turn right, one y/n, then back; the virtual copy must not turn.
8. A snapshot made and deleted, the delete timed.
9. Puts back: removes its photos from the catalog and deletes their folder. Its test keyword "AVG library check <time>" stays: no SDK call deletes a keyword.

It asks two y/n, and a third the first time, when the preset has to be made by hand.

## Pre-run findings (Claude Code)

- The step code was not run against Lightroom. Its pure parts are tested in `engine\tests\library-check.test.ts` (no tool, no answer and no put-back can count as WORKED) [handle: `npx vitest run tests/library-check.test.ts` in `engine\`, 2026-12-23, 3 passed].
- All behaviour of the new plugin commands in Lightroom is [unverified] until this check.
- Not covered: a rotation of a photo with a crop or masks, or of a flipped photo; a metadata preset that sets more than the copyright; collection sets with a "/" in their own name; published collections.

## Steps for Jim

1. Quit Claude Desktop (tray icon > Quit).
2. In Lightroom Classic: File > Open Catalog, `D:\LrC-AVG-Checks-16`, the `.lrcat` file in it. Lightroom restarts.
3. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway
   npm run library:check
   ```
4. Do not click in Lightroom until a question comes. Do what each question says, then type y or n and press Enter.
5. Wait for "Library check: WORKED" (or FAILED), then tell Claude Code "done".

### If something goes wrong

- If it says "older LrC-AVG plugin": File > Plug-in Manager, LrC-AVG, Reload Plug-in, then step 3 again.
- If it says "is not marked as a throwaway catalog": do step 2 again, then step 3.
- If Lightroom asks whether to remove the photos: click Remove.
- If it says "put back: NO": do what the line under it says.

## Observed (Jim)

Results file:

Headline:

put back:

Answers:

## Numbers

Time for 100 names, time to delete a snapshot, and what the virtual copy's Smart Preview status was: from the results file.

## Verdict

## Consequences / open questions
