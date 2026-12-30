---
report: AUDIT-309
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, runs 1 to 3, 2026-12-25. Observed (Jim): nothing, the check asks nothing."
date: 2026-12-25
---

# Catalog audit (issue #309 group 4)

## Purpose

`lr_audit_catalog`, built against `audit_catalog` of Automaat/lightroom-mcp `c1cda03` (v0.32.0). Two questions: does it name exactly the photos it should, and does it get through a real catalog in calls that end in time?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when both runs say WORKED, the first with put back YES. **No-go** for a check of the audit whose list is wrong, until it is fixed or taken out.

## Harness

`npm run audit:check` (`engine\src\devtools\audit-check-cli.ts`; its steps in `audit-check.ts`; `call`, `step` and `verdict` from `library-check.ts`). It asks nothing. Results go to `%TEMP%\LrC-AVG\audit-check\run-<time>\audit_check.json`.

**Run A, in the check catalog:**

1. Refuses another build than `--build` names, a catalog that `npm run catalog:throwaway` did not mark (unless `--i-know`), and a plugin that does not know the command.
2. Imports `fixtures\20260906-_OZ80005.NEF` (one) and three JPEGs it draws: two of the same file name in two folders, and one whose file it then takes off the disk (lost).
3. Gives `one` a copyright notice, alt text, a GPS position, a Smart Preview and a virtual copy.
4. Audits the whole catalog with all eight checks and compares, for its own photos only, with what is expected:

   | Check | Expected |
   |---|---|
   | `offline_original` | lost |
   | `missing_smart_preview` | both of the same name, lost |
   | `ai_masks` | none |
   | `duplicate_name` | both of the same name; not `one`'s virtual copy |
   | `missing_rights` | both of the same name, lost |
   | `unpublished_edits` | none |
   | `missing_alt_text` | both of the same name, lost |
   | `gps` | one |
5. Runs the steps of `lr_get_write_status` ([WRITE-STATUS-309.md](WRITE-STATUS-309.md)).
6. Puts back: removes its photos and the virtual copy from the catalog and deletes their folder.

**Run B, `--read-only`, in Jim's own catalog:** the same audit to its end. It sends only `audit_photos` and `get_publish_status`, which write nothing, and keeps counts and times, no photo's name. Expected: every photo read, no call over 45 s (a call answers `pending` at 50 s [handle: `engine\src\mcp\deadline.ts` `CALL_DEADLINE_MS`]).

## Pre-run findings (Claude Code)

- Jim's catalog holds 18,902 photos on Lightroom 16.1 [handle: `lr_search_photos` with limit 1 answered `"count":18902`, `lr_get_catalog_info` `"lightroom_version":"16.1"`, 2026-12-25].
- One photo's develop settings took about 13 ms, sent and answered: `get_settings` lines 10-17 ms before the next command's, for 200 photos [handle: `%TEMP%\LrC-AVG\bridge.log`, 2026-12-25 08:29:16-08:29:17]. So the AI mask check of that catalog takes minutes, not seconds [inference], which is why an audit goes on over several calls.
- Tested without Lightroom: the rules, the paging, a photo that cannot be read, a catalog that changes meanwhile, and that this check fails when the audit is wrong [handle: `engine\tests\audit-catalog.test.ts`, `audit-check.test.ts`, `plugin\spec\Audit_spec.lua`, 2026-12-25].
- Before this check, all behaviour of the tool in Lightroom is [unverified].
- Not covered: an AI mask that failed or has no result, and an edited published photo, unless Jim's catalog has one; video files; a Lightroom before 13.2, which has no alt text.

## Steps for Jim

1. Quit Claude Desktop (tray icon > Quit). Use a separate PowerShell 7 window, not the terminal inside Claude.
2. In Lightroom Classic: File > Open Catalog, `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`. Lightroom restarts, which also loads the new plugin.
3. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway
   npm run audit:check -- --build <commit>
   ```
4. Do not click in Lightroom until the window says "Audit check: WORKED" (or FAILED).
5. In Lightroom: File > Open Recent, your normal catalog.
6. In PowerShell:
   ```powershell
   npm run audit:check -- --build <commit> --read-only
   ```
7. When it says WORKED (or FAILED), start Claude Desktop again and say "done".

### If something goes wrong

- If Lightroom asks "Enable address lookup?": click Disable, then do what the line under "put back: NO" says, and step 3 again.
- If it says "unknown command audit_photos": File > Plug-in Manager, LrC-AVG, Reload Plug-in, then the same command again.
- If it says "is not marked as a throwaway catalog": do step 2 again, then step 3.
- If Lightroom asks whether to remove the photos: click Remove.
- If it says "put back: NO": do what the line under it says.

## Observed (Jim)

All runs on 2026-12-25 by Claude Code, not by Jim [stated: Jim, 2026-12-25, "Run the full check"]. Claude Code opened the throwaway catalog by computer use and reopened Jim's catalog afterwards; none of it is Jim's observation. LrC 16.1, plugin and engine 1.10.0, build 09bfa4b (PR #323, which holds this PR's code). Claude Desktop stayed open; no other LrC-AVG call was made.

### Run 1, 09:35 local, run A: FAILED, put back NO

Lightroom showed "Enable address lookup?" (Confirm, buttons Enable and Disable) right after `set_gps`, the first GPS position in that catalog. The plugin wrote nothing to its log from then until the question was answered, 235 s later, so the connection was dropped after 60 s and every later step failed for that reason [handle: AUDIT-309\run1\audit_check.json; `%TEMP%\LrC-AVG\bridge.log`, "stall 235474 ms after idle", 09:39:25]. Claude Code clicked Disable and removed the four photos of the run with `lr_remove_photos`; the catalog then held no photo.

### Run 2, 09:40 local, run A: WORKED, 4 of 4 steps YES, put back YES

[handle: AUDIT-309\run2\audit_check.json]. Lightroom did not ask again. Two of the four steps belong to [WRITE-STATUS-309.md](WRITE-STATUS-309.md).

### Run 3, 09:42 local, run B in Jim's catalog: WORKED

Only `hello`, 19 `audit_photos` and 3 `get_publish_status` were sent [handle: `%TEMP%\LrC-AVG\bridge.log`, 09:42:37 on]. What was found in Jim's catalog is not in this public repository.

## Numbers

| Field | Value | Source |
|---|---|---|
| Checks whose list was right in the check catalog | 8 of 8 | run 2, "names exactly the check's photos" |
| Photos read in Jim's catalog | 18,902 of 18,902 | run 3, `scanned` |
| Photos a check could not judge | 0 in each of the 8 checks | run 3, `not_checked` |
| Whole audit, all eight checks | 69.6 s | run 3, `ms` |
| Calls, and the time of each | 3: 31.6, 34.0 and 4.0 s | run 3, `calls_ms` |

## Analysis

- Run 1 failed on Lightroom's question, not on the audit: the audit was not reached.
- The guess in the pre-run findings was wrong: reading the AI masks of the whole catalog took about a minute, not minutes.

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Suggested by Claude Code: **go**. By the go rule, runs 2 and 3 say WORKED and run 2 put everything back. The verdict is Jim's.

## Consequences / open questions

- `lr_set_gps` now says in its text that the first position in a catalog can bring up Lightroom's question. Whether Lightroom asks once per catalog is [inference]: it did not ask again in run 2.
- An edited published photo was not there to find in either catalog: that check's list is [unverified] beyond its empty answer.
- The README and the tool's own text no longer say "not yet tried in Lightroom".
