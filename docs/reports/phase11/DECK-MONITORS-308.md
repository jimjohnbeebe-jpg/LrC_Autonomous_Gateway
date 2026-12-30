---
report: DECK-MONITORS-308
phase: "11"
status: "built, not run on two monitors yet"
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-29. Observed comes from Jim's run. The verdict is Jim's."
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

Results: `%TEMP%\LrC-AVG\deck-monitors\`. `window.json` is put back at the end.

## Pre-run findings (Claude Code)

- **Placement and the file:** the tests in `place.rs` and `store.rs` passed, 12 of 12, on Linux, with the two files compiled into a crate of their own. They cover a spot on one monitor with Lightroom on the other, both ways round, at scales 1.5 and 1.0; the file from before; a Deck left over the taskbar.
- **The window code** passed `cargo check --tests --target x86_64-pc-windows-gnu`. It was not run: `cargo test` in `hud\src-tauri` on Windows, and a release build, are still to do.
- [unverified] until the run: that the drag is recognised while the bar is held, and what a change of scale does to the Deck's width.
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

_Not run yet._

## Numbers

_Not run yet._

## Verdict

_Jim's._

## Consequences / open questions

_After the run._
