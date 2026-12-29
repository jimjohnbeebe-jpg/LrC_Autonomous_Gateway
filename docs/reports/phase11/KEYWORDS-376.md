---
report: KEYWORDS-376
phase: "11"
status: WORKED, Jim: go
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-28. Observed comes from a run in Lightroom. The verdict is Jim's."
date: 2026-12-28
---

# Move a keyword, Include on Export (issue #376)

## Purpose

`lr_edit_keyword` moves a keyword under another or to the top level and sets its Include on Export flag; `lr_list_keywords` with `details: true` reads the flags. The questions: does a move keep the children, synonyms and photos, are the wrong moves refused, and does the flag keep a keyword out of an exported file?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when every step is as expected. **No-go** when a move loses a child, a synonym or a photo, or when a tool's answer differs from what Lightroom holds.

## Harness

`npm run keywords:check` (`engine\src\devtools\keywords-check.ts`, `drawn-photo-check.ts`). It draws and imports two JPEGs, asks nothing, and removes them. Its keywords stay in the throwaway catalog, under one whose name starts with `AVGkeywords`: no tool can delete a keyword.

1. A keyword with a child, a synonym and a photo moves under two new parents; first refused without `create_parents`.
2. To the top level and back.
3. Refused: under itself, under its child, and where the name is taken, case aside.
4. Include on Export off: a JPEG exported before holds the keyword, one exported after does not.
5. A parent's flag off: the child's own flag. A move and the flag in one call.

## Pre-run findings (Claude Code)

- `keyword:setParent(parent)`, nil for the top level, first in 13.0, "must be called from within an asynchronous task"; no write gate is named [handle: https://lrc.mcor.dev/modules/LrKeyword.html, setParent, read 2026-12-28]. The plugin moves inside a write gate, and tries once more outside it only when Lightroom raises an error inside. The plugin log says "setParent inside a write gate failed" when it came to that.
- Without Lightroom, the steps pass on a simulated Lightroom, and fail on one that writes a private keyword into the file [handle: `engine\tests\catalog-keyword-edit.test.ts`]; the plugin's moves and refusals pass on stub keywords [handle: `plugin\spec\KeywordMove_spec.lua`].
- [unverified] until the run: everything Lightroom does with these calls.

## Steps

1. Lightroom Classic open on `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat` with this build's plugin loaded, and Claude Desktop quit.
2. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway; npm run keywords:check
   ```
3. Do not click in Lightroom until the window says "Keywords check: WORKED" (or FAILED).

### If something goes wrong

- If it says "Lightroom still runs an older plugin": File > Plug-in Manager, select LrC-AVG, click Reload Plug-in, click Done, then step 2 again.
- If it says "is not marked as a throwaway catalog": open the catalog of step 1, then step 2 again.
- If it says "put back: NO": do what the line under it says.

## Observed

2026-12-28, Lightroom Classic 16.1: `npm run keywords:check` WORKED and the photos were put back. Run on Jim's PC by the parity lead thread and relayed by it; this session did not open the result, `%TEMP%\LrC-AVG\keywords-check\run-2026-12-28T15-17-03-297Z\keywords_check.json` [handle: that file, on the PC only]. As relayed:

- An exported file holds the keyword with Include on Export on, and not with it off.
- Turning a parent's flag off leaves the child's own flag on.
- The test keywords stay in the checks catalog.

## Numbers

_Not run yet._

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].


## Consequences / open questions

_After the run._
