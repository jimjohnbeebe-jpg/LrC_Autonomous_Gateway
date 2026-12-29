---
report: VIEW-324
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-25. Observed: Jim's run of 2026-12-25, read by Claude Code from the saved results. The verdict is Jim's."
date: 2026-12-25
---

# The selection after a batch of Develop writes (issue #324)

## Purpose

Three `lr_set_develop_settings` writes left Lightroom on a photo nobody had chosen, and the tool did not say so [handle: issue #324]. The question: after the fix, does a batch of Develop writes leave Lightroom's module, source and selection where the user had them, also when Lightroom stalls, and does the tool say when it did not?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when all five checks of the step are YES and Jim answers y. **No-go** when the selection is another one than before, whatever the tool says about it. **Conditional** when the selection is right and no stall over 2 s was seen: the fix for stalls has then not been tried in Lightroom.

## Harness

`npm run view:probe -- --build <commit>` (`engine\src\devtools\view-probe-cli.ts`, `view-probe.ts`). One write batch, no retries. It imports two photos of its own (a copy of a fixtures NEF, and a plain brown JPEG it draws), gives the NEF a Sky mask, makes three virtual copies of it, and a collection with the NEF and the JPEG. The copies are thus outside the source shown. Then:

| Step | Expected |
|---|---|
| Jim opens the collection and selects the brown photo | Lightroom reports exactly that photo |
| One `lr_set_develop_settings` call on the three copies | three set; `selection_restored` true |
| The selection read afterwards | the brown photo alone |
| The brown photo's settings and `last_edit_time` | as before |
| `bridge.log` from the start of the call | no "did not hold" line; the stalls are listed |
| y/n | Lightroom shows the collection's grid, only the brown photo selected |

It then removes its photos and its collection, and saves `view_probe.json` with the time per photo.

## Pre-run findings (Claude Code)

- **The cause.** The waits were measured by the wall clock. After a stall longer than the 5 s of the put-back, its time was already up; since the selection must hold for 0.5 s to count, it gave up even when the selection was right [handle: `plugin\LrC-AVG.lrplugin\DevelopSession.lua` at `0d922d8`, `waitFor`, `selectAgain`].
- **Shown to fail before the fix.** On `0d922d8`, 4 of the 15 specs of `PhotoSource_spec.lua` fail: with simulated stalls of 6.7, 14 and 18.2 s the selection ends on the photo written, and a stall during the first selection switches the source to All Photographs without need [handle: `plugin\spec\PhotoSource_spec.lua`, "when Lightroom stalls", run by Claude Code with a LuaJIT stand-in for busted, 2026-12-25]. They pass with the fix; CI runs them with busted.
- **What changed.** A gap over 2 s between two looks at the clock counts as a stall, after which the time allowed starts again, up to a cap (50 s to select a photo, 45 s for the put-back). The engine puts `hold_view` and `release_view` around a tool call: one capture, one put-back. A put-back that failed keeps the view it was for. The answer has `selection_restored`, and `selection_note` when it is not true.
- **The order of the put-back changed**: sources, module, then the selection, so that what is checked is what the user is left with. That Lightroom keeps the selection better this way is [unverified].
- **If the engine dies during a batch**, the plugin puts the view back after 120 s without a command. Tested with the simulated clock only.
- **Not covered by the probe**: a stall of a chosen length (Lightroom decides), the 120 s case, and Loupe or Compare view in Library, which are not put back [handle: `DevelopSession.captureView` stores module, sources, selection].

## Steps for Jim

Before step 1, Claude Code puts `D:\Developer\LrC_Autonomous_Gateway` on the commit to test and says so.

1. Quit Claude Desktop (tray icon > Quit). Use a separate PowerShell 7 window, not the terminal inside Claude.
2. In Lightroom Classic: File > Open Catalog, `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`. Lightroom restarts, which also loads the new plugin.
3. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway
   npm run view:probe -- --build <commit>
   ```
4. When the window asks, click the collection and the brown photo it names, then type `y`.
5. Do not click in Lightroom until the window asks the second question. Answer `y` or `n`.
6. Wait for "View probe: WORKED" (or FAILED) and "put back".
7. In Lightroom: File > Open Recent, your normal catalog. Start Claude Desktop again and say "done".

### If something goes wrong

- If it says "is not marked as a throwaway catalog": do step 2 again, then step 3.
- If it says "Wrong build": say so to Claude Code; nothing was sent to Lightroom.
- If Lightroom asks whether to remove the photos: click Remove.
- If it says "put back: NO": do what the line under it says.

## Observed (Jim)

Run of 2026-12-25, 17:19 local time, LrC 16.1, build `e38259c` (the branch of issue #326, which holds this fix) [handle: `VIEW-324\view_probe.json`]: **WORKED, put back YES.**

- Jim's answer to "Does Lightroom show the Library grid of the collection, with only the brown photo selected?": **y**.
- `selection_restored` true, and the selection read afterwards was the brown photo alone.
- No "did not hold" line. 13 stalls of 2.3 to 14.5 s during the writes, so the fix was tried with stalls longer than the old 5 s limit.
- The three writes took two calls: the first ran out of its time after one photo and gave the other two as `not_yet`. Each call put the view back.

Two earlier starts did nothing to Lightroom: at 17:14 the open catalog was not the checks catalog, and at 17:15 Lightroom was not connected yet [handle: `%TEMP%\LrC-AVG\view-probe\run-2026-12-26T01-14-23-635Z`, `run-2026-12-26T01-15-20-494Z`].

## Numbers

| Field | Before | After |
|---|---|---|
| Three copies | about 148 s of commands (sum of the three) | 104.8 s, two calls with their put-backs |
| Per photo | 53.1, 47.8, about 47 s [handle: issue #324] | 32.3, 26.2, 10.4 s, without the put-back |
| Stalls seen | 6.7-18.2 s [handle: issue #324] | 2.3-14.5 s |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Jim's. By the proposed go rule: **go**. One run on one photo set; the times before and after come from different photos, so they are no measure of speed.

## Consequences / open questions

- The put-back and `selection_restored` held in this run. That the new order of the put-back is better than the old one was not compared: still [unverified].
