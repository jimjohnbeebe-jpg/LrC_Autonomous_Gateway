---
report: AUDIT-309
phase: "11"
status: pending
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-25. Observed (Jim): nothing yet, the check asks nothing."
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

- If it says "unknown command audit_photos": File > Plug-in Manager, LrC-AVG, Reload Plug-in, then the same command again.
- If it says "is not marked as a throwaway catalog": do step 2 again, then step 3.
- If Lightroom asks whether to remove the photos: click Remove.
- If it says "put back: NO": do what the line under it says.

## Observed (Jim)

Not run yet.

## Numbers

Not run yet.

## Analysis

Not run yet.

## Consequences

Not run yet.
