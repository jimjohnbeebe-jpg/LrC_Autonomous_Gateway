---
report: LIBRARY-309
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-23. Jim: ran it and answered, 2026-12-24. Claude Code (Opus 5.6): Observed, Numbers and the suggested verdict, copied from the results file and `bridge.log`, 2026-12-24."
date: 2026-12-24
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
- Before this check, all behaviour of the new plugin commands in Lightroom was [unverified].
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

Recorded by Claude Code from the results file and `bridge.log`. Jim ran the check on 2026-12-24 and said: "Worked. As a note, I forgot to close Claude, but it looks like it worked anyway." [stated: Jim, 2026-12-24, to the session that started this work, which passed it on].

Results file: `docs\reports\phase11\LIBRARY-309\run-2026-12-24\library_check_2026-12-24T13-42-08-118Z.json` (plugin and engine 1.10.0, LrC 16.1, the throwaway catalog `D:\LrC-AVG-Checks-16`). Build: the three PRs together, commit `2afac06` on `fix/309-group1-combined`.

Headline: WORKED (15 of 15 steps YES)

put back: YES (3 photos removed from the catalog)

Answers: y (the metadata preset "AVG check" made by hand), y (no "AVG library check" collection or set left), y (the raw, not its virtual copy, and the JPEG turned a quarter turn to the right)

### Deviation: Claude Desktop was open

Step 1 asks Jim to quit Claude Desktop, because its engine could take the plugin's one connection. It was open during this run. **No effect found**: from the plugin's start at 05:41:31 to the end of the check at 05:47:10 (local time), `bridge.log` has one "engine connected" on each socket and one `hello`, at 05:42:08, when the check started, so every command in between came over the check's connection. The three commands the plugin refused in that time are the three the check makes fail on purpose (`wrong_catalog`, `already_exists`, `set_not_empty`) [handle: `%TEMP%\LrC-AVG\bridge.log` lines 1269-1277 and to the end, read 2026-12-24]. Whether Claude Desktop had started its LrC-AVG engine at all is not known: no log of it was found.

## Numbers

| Field | Value | Source |
|---|---|---|
| Steps YES | 15 of 15 | `steps` |
| `lr_search_photos` with 100 names | 256 ms, in a catalog of 3 photos | `hundred_ms` |
| Build one Smart Preview, with the reads around it | 1586 ms | step `ms` |
| The virtual copy's Smart Preview after building the original's | present | step "build", `copy` |
| `lr_delete_snapshot` | 963 ms, by `id_global` in Develop at the first try | `delete_ms`; `bridge.log` 05:47:08.389 |
| Orientation, right then left | AB, BC, AB; the virtual copy stayed AB | steps "lr_rotate_photos" |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Suggested by the rule above: **go** for all three PRs. The decision is Jim's.

## Consequences / open questions

- Found and fixed after the run: `lr_get_metadata` gave `last_edit_time` "2001-01-01T00:00:00.000Z" for a photo just imported and never edited (Lightroom's 0), where the tool promises null. 0 now reads as null, tested in `engine\tests\photos-lookup.test.ts`; not run again in Lightroom. The check only looked that the field was there, so a real edit time from Lightroom is still [unverified].
- Still [unverified]: a rotation of a photo with a crop or masks, or of a flipped photo; a metadata preset that sets more than the copyright; a set with a "/" in its own name; published collections; any of this on a release other than 16.1; the time for 100 names in a large catalog.
- The keyword "AVG library check 12-24T13-42-08" and the metadata preset "AVG check" stay: the check does not delete them.
