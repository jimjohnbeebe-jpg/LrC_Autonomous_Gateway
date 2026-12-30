---
report: METADATA-352-359
phase: "11"
status: WORKED, Jim: go
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-28. Observed comes from a run in Lightroom. The verdict is Jim's."
date: 2026-12-28
---

# GPS altitude and direction, and extended IPTC (issues #352, #359; probe P7)

## Purpose

`lr_set_gps` sets, keeps or clears position, altitude and direction one by one. `lr_set_iptc` writes 28 more contact, job, content and release fields and the copyright status. The questions: does Lightroom keep each, can altitude and direction be cleared, and what does a new position do to them?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when every step is as expected. The ANSWER lines are findings, not failures: a coded field that Lightroom drops or rewords is a **go** when the tool says so. **No-go** when a plain text field is lost, or a tool's answer differs from what Lightroom holds.

## Harness

`npm run metadata:check` (`engine\src\devtools\metadata-check.ts`, `drawn-photo-check.ts`). It draws and imports two JPEGs, asks nothing, and removes them.

1. Position, altitude and direction set together and read back; an altitude alone, below sea level.
2. A new position alone: the tool's `note` must say what happened to the old altitude and direction.
3. Altitude cleared alone, direction cleared alone, `before` passed back; the position removed, which must take the other two along.
4. Each of the 28 fields written and read back one at a time; the file of `lr_export_metadata` holds them.
5. Five spellings each of the two release statuses, and the three copyright states: what Lightroom then holds.
6. `""` empties all fields.

## Pre-run findings (Claude Code)

- The keys, their types and "only up to four digits beyond the decimal point are stored" for the direction are Adobe's; `nil` is documented to clear the position only [handle: https://lrc.mcor.dev/modules/LrPhoto.html, setRawMetadata, read 2026-12-28].
- Without Lightroom, the steps pass on a simulated Lightroom that keeps everything and on one that rewords a status and drops "copyrighted", and fail when a phone number is lost or the tool misreports a clear [handle: `engine\tests\metadata-check.test.ts`].
- **Probe P7**, run in Lightroom 16.1 on the checks catalog, 2026-12-28 [unverified in this report: relayed by the parity lead thread, the probe code and its results file are not in the repo yet]: altitude and direction are kept without a position, stay when it moves or is cleared, and nil clears them; a direction of 400 was stored. All 28 fields and the copyright status can be written. `dateCreated` came back as the same time with milliseconds. An empty text clears a text field, nil stores the word "nil".
- What followed from it: removing the position also clears the altitude and direction (a new position keeps them, with a note); `date_created` is compared as a time; the plugin checks the ranges; the tools only ever send `""` to empty a text field.
- [unverified] until the run: the tools themselves in Lightroom.

## Steps

1. Lightroom Classic open on `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat` with this build's plugin loaded, and Claude Desktop quit.
2. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway; npm run metadata:check
   ```
3. Do not click in Lightroom until the window says "Metadata check: WORKED" (or FAILED).

### If something goes wrong

- If it says "Lightroom still runs an older plugin": File > Plug-in Manager, select LrC-AVG, click Reload Plug-in, click Done, then step 2 again.
- If it says "is not marked as a throwaway catalog": open the catalog of step 1, then step 2 again.
- If Lightroom asks "Enable address lookup?": click either button; the check goes on.
- If it says "put back: NO": do what the line under it says.

## Observed

2026-12-28, Lightroom Classic 16.1: `npm run metadata:check` printed WORKED and the photos were put back. It ran on the combined build of batch 1, not on this branch alone. Run on Jim's PC by the parity lead thread and relayed by it; this session did not open the result, `%TEMP%\LrC-AVG\metadata-check\run-2026-12-28T14-59-40-165Z\metadata_check.json` [handle: that file, on the PC only].

## Numbers

_Not run yet._

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].


## Consequences / open questions

_After the run._
