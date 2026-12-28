---
report: STATUS-402
phase: "11"
status: ready for the test session
authored_by: "Claude Code (Opus 5.6), 2026-12-28: purpose, harness, pre-run findings. Observed: not run yet."
date: 2026-12-28
---

# What Lightroom is doing now (issue #402)

## Purpose

A call that takes over 50 s answers `pending` and tells Claude to call again. Until now it did not say what Lightroom was doing. Two things change:

1. The `pending` answer names the Lightroom command that runs, how long it has run, how long the whole call has run, and whether Lightroom is connected or not answering.
2. `lr_get_write_status` answers the same at any time under `now`, with the tool calls still running or with a result waiting. It also says when the engine on disk is another one than the one this chat runs.

Hot reload, the other half of #402, is left to [#260](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/260) [stated: Jim, 2026-12-28, "Launch, I approve each merge batch", which took over the plan's recommendations].

**Go rule** (proposed [inference]): **go** when the three steps are as expected. **No-go** when asking the status makes the contact sheet start again, or when the status takes 3 s or more.

## Harness

`npm run status:check` (`engine\src\devtools\status-check.ts`). It asks nothing and only reads, so any catalog with a few photos will do. It runs the MCP server in its own process, as an app would use it, with the 50 s limit cut to 0.5 s:

1. The status with nothing running: Lightroom connected, no command, no call.
2. A contact sheet of 8 photos as exact exports: the answer is `pending` and names the export.
3. The status while the sheet is being made, then the same sheet call until it is there: the status is there within 3 s and names no photo, and the sheet is not started again.

## Pre-run findings (Claude Code)

- The steps pass against a stand-in [handle: `engine\tests\status.test.ts` "passes the steps of npm run status:check"].
- With Lightroom closed the status answers within 3 s [handle: same file, "answers within 3 s with Lightroom closed"].
- `lr_undo_last_step` still takes the last write back after a status call [handle: `engine\tests\develop-catalog-decisions.test.ts` "applies that write's snapshot instead of Edit > Undo"].
- "Not answering" means that no line came from the plugin for 3 s, 1.5 heartbeats, while a command or an edit lets it be silent [handle: `engine\src\bridge\client.ts` `pluginPaused`]. That an open dialog is the usual cause is [inference].
- The word is `running`, not "queued": the plugin starts each command in a task of its own, and which of two Lightroom works on first cannot be read.
- A build that was only copied with its old file times and the same version is not seen as a new one [inference: `engine\src\log\build-on-disk.ts` compares the version and the file time].

## Steps for the test session

1. Open Lightroom on any catalog with at least 8 photos. Quit Claude Desktop.
2. Run `npm run status:check`. The last line but one says **WORKED**.

## If something goes wrong

- If it says that another LrC-AVG engine is using the bridge, quit Claude Desktop and every Claude Code session that uses LrC-AVG, then run it again.
- If step 2 says "NOT as expected: pending", the eight exports took under 0.5 s: that is the check's fault, not the tool's.

## Observed

Not run yet.

## Verdict

Jim's.
