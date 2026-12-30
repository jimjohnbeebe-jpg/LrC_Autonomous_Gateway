---
report: DECK-MONITORS-308
phase: "11"
status: "run 3 WORKED on two monitors at 150 %; runs 1 and 2 stopped at a drag"
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-29. Observed: Jim's three runs of 2026-12-30, relayed by the parity lead thread. The verdict is Jim's."
date: 2026-12-29
---

# The Deck opens on Lightroom's monitor (issue #308)

## Purpose

With Lightroom on the second monitor, the Deck opened on the first [stated: Jim, 2026-12-23, issue #308]. Does it now open on the monitor Lightroom is on, at the spot it was left at there?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when every line of the check says YES.

## What was built

- One spot per monitor [stated: Jim, 2026-12-28, option A of issue #308, relayed by the parity lead thread]. The Deck opens at the spot remembered for Lightroom's monitor; the first time there, at the bottom centre (`hud\src-tauri\src\place.rs` `place`, `remember`).
- `window.json` keeps the newest spot where the one spot was, and the others in `others`. The spot stored today is read as it is and carried over; a Deck of an older version still reads the file (`store.rs`).
- The spot is saved once the user lets go of the Deck. Before, it was saved every 250 ms during the drag, which on the way to another monitor would have moved the spot of the monitor it left (`window.rs` `dragging`).
- A Deck placed on a monitor of another scale keeps the width meant for it. Its window library resizes a window that changes scale [handle: `tao-0.37.1` `platform_impl/windows/event_loop.rs:1916-1923`], so the Deck is put back at its place after that (`window.rs` `set_rect`, `refit`).

## Harness

`npm run deck:monitors` (`hud\probe\monitors.ts`). It starts the built Deck without installing it and plays an engine with made-up edits, so no photo is edited. Jim moves Lightroom and drags the Deck; the Deck's log says where it opened, compared within 2 px.

| Line | What |
|---|---|
| M1 | First edit on the first monitor: bottom centre |
| M2 | Lightroom on the second monitor, first time there: bottom centre of that one |
| M3 | Lightroom back on the first: the spot and width left there |
| M4 | Lightroom on the second again: that one's spot and width |
| M5 | The Deck dragged off Lightroom's monitor: back at its spot at the next edit |

When the Deck has saved no spot after a drag, the check says so and asks again, three times at most; the results list each time under `asked_again`. This came after the three runs below, in which the first missing save ended the run.

Results: `%TEMP%\LrC-AVG\deck-monitors\`. `window.json` is put back at the end.

## Pre-run findings (Claude Code)

- **Placement and the file:** the tests in `place.rs` and `store.rs` passed, 12 of 12, on Linux, with the two files compiled into a crate of their own. They cover a spot on one monitor with Lightroom on the other, both ways round, at scales 1.5 and 1.0; the file from before; a Deck left over the taskbar.
- **The window code** passed `cargo check --tests --target x86_64-pc-windows-gnu`. Before the merge it was built and its unit tests ran on Jim's PC [handle: `LrC_AVG_NIGHT_REPORT_2026-12-29.md`, the row of PR 471, written by the parity lead thread].
- [unverified] what a change of scale does to the Deck's width: both monitors of the runs were at 150 %.
- Not covered: Lightroom's secondary display window. The Deck stays with the main window.
- When monitors are arranged anew in Windows, a spot belongs to the monitor that lies at its place now [inference]. The spots of the last eight places are kept.

## Steps for Jim

1. Connect both monitors, open Lightroom Classic on the first one, and quit Claude Desktop (File > Exit).
2. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway; npm run deck:monitors
   ```
3. Do what the window asks, and answer y or n. Its last line says WORKED or FAILED.

### If something goes wrong

- If it says "The Deck is not built yet": tell Claude Code; it runs `npm run deck:build`.
- If it says "Lightroom is still on the same monitor": click Lightroom's title bar, press Windows+Shift+Right arrow again, then press Enter in PowerShell.

## Observed

Jim's second test session, 2026-12-30 (UTC), local build 14d6a6cf, Lightroom Classic 16.1, two monitors, both at 150 %. As the parity lead thread reported them from the results and the Deck's logs; this session did not see the files.

| Run | Result | What the Deck's log shows |
|---|---|---|
| 1 | Stopped at the drag after M2: "the Deck did not save the spot it was dragged to" | No click on the Deck and no drag. The mouse never reached it; Lightroom's window was moved and made narrower instead [inference] |
| 2 | Stopped at the drag of M5, with the same message | No click on the Deck and no drag. The mouse was over it for 10 s. That it was not dragged is likely, not proven |
| 3 | WORKED, M1 to M5 | The drags were saved |

Jim answered y to every question he was asked.

## Numbers

| | |
|---|---|
| Runs | 3: 1 WORKED, 2 stopped at a drag |
| Scale | 150 % on both monitors |

## Verdict

Merged as a078101 at Jim's word, after run 3 [handle: https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/pull/471].

## Consequences / open questions

- The check asks again when no drag was saved, and says that the Deck is to be dragged, not Lightroom's window. That version has not been run on two monitors yet.
- Not tried: two monitors at different scales. The placement is unit tested for it; the live window is not.
- Open: whether the Deck missed a drag in run 2. If `asked_again` in a later run has an entry although the Deck was dragged, that is a fault of the Deck.
