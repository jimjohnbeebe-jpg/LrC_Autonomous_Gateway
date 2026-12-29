---
report: FILTER-KEPT-467
phase: "11"
status: "WORKED in Lightroom 16.1, all 6 steps, 2026-12-28"
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-28. Observed comes from a run in Lightroom. The verdict is Jim's."
date: 2026-12-28
---

# The user's Library filter after a tool that opens another source (issue #467)

## Purpose

Lightroom turns a Library filter off when its source is left, and going back does not turn it on. Which tools leave the user without their filter, and does the put-back give it back?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when after every tool of the check the source, the filter and the selection are as before. **No-go** when one of them is not, and the answer does not say so.

## Harness

`npm run parity:auto`, check `filter-kept` (`engine\src\devtools\parity\auto\filter-kept.ts`). It asks nothing. It imports four copies of a JPEG and one raw, opens a collection of its own that holds one of them, rated five stars, and sets a five-star filter. Then, each from that same start:

1. A preview of a photo outside the collection.
2. `lr_apply_auto` on one photo outside, and on two.
3. `lr_apply_denoise` on the raw outside.
4. `lr_compare_edits` on the photo that is open: its temporary copies are removed through `remove_photos`.
5. `lr_remove_photos` on a photo outside.

It reads the source, the filter and the selection before and after, and keeps how long each took. At the end it opens again what was open, with its filter, and removes its collection and photos.

## Pre-run findings (Claude Code)

- **A filter belongs to its source** [handle: `docs\reports\phase11\SHOW-358-374.md` "Observed", a relayed run].
- **Before the change** [reported from the run on Jim's PC by the parity lead thread, Lightroom 16.1, `filter-side-check\run-2026-12-28T19-27-34-826Z`; the file was not opened here]: with a collection open, five stars set and a photo outside it, `lr_remove_photos` left the filter off and answered `selection_restored: true`; `lr_get_preview` by uuid, through an export, left source and filter as they were.
- **One place now does it**: `DevelopSession.captureView` reads the filter with the rest of the view, and `restoreView` turns it on again when the source was switched. Every command that runs through `withPhoto` goes through these two, and so do batches (`hold_view`, `release_view`), `Remove.lua` and `ShowPhotos.lua`. `Denoise.lua` works through `withPhoto`. `Folders.lua` only names folders and switches nothing.
- **What it costs**: with a filter on and a switch made, 2 s once a call or once a batch, as Lightroom loads a source's own filter late; else nothing is waited for.
- The answers carry `filter_restored`, only when there was a filter to turn on again, with `filter_note` when that failed.
- Within an edit session the answers do not carry it: a filter that could not be turned on again is then only in the plugin's `bridge.log` ("restore: the Library filter from before is not on again").
- In `lr_show_photos` the filter is now turned on before the selection is made, not between two selections, so `show:check` was run again: WORKED (`docs\reports\phase11\SHOW-358-374.md`).
- Without Lightroom, on stubs: `plugin\spec\PhotoSource_spec.lua`, `plugin\spec\ViewFilter_spec.lua`, `engine\tests\held-view.test.ts`.
- [unverified]: that a filter can be turned on while the user's own module is Develop; what the lock of the filter bar changes.
- Not covered: a photo that the filter hides while All Photographs is open. There is no other source to go to, so a tool that must select it may fail [inference].

## Steps

1. Lightroom Classic 16.1 open on `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat` with this build's plugin loaded, and Claude Desktop quit.
2. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway; npm run parity:auto -- --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures --only filter-kept
   ```
3. Do not click in Lightroom until the window says WORKED (or FAILED).

### If something goes wrong

- If it says "Lightroom still runs an older plugin": File > Plug-in Manager, select LrC-AVG, click Reload Plug-in, click Done, then step 2 again.
- If it says "not put back": open in the Library what was open before.

## Observed

Lightroom 16.1, 2026-12-28 [reported from the runs on Jim's PC by the parity lead thread; the run files were not opened here].

- **Run 1, on 5d8d19e, `parity\auto\run-2026-12-28T19-43-30-717Z`: FAILED, 5 of 6 steps WORKED.** After the preview, the Develop command, the batch of two, Denoise and the removal, the source, the filter and the selection were as before; the four that switch source answered `filter_restored: true`. Everything was put back.
- The step that failed, "two edits compared on the photo that is open", was refused after 18 ms with `UNKNOWN_PARAMETER`: the check passed `exposure`, and `lr_compare_edits` takes `Exposure2012`. The check was wrong, not the tool; it now passes `Exposure2012`.
- **The same step by hand on 5d8d19e, with `Exposure2012`, `filter-compare-check\run-2026-12-28T19-48-25-811Z`: WORKED.** `filter_restored: true`, the copies removed, the photo unchanged.
- **Run 2, the corrected check on 346fd24, `parity\auto\run-2026-12-28T19-58-42-711Z`: WORKED, all 6 steps.** The five that switch source answered `filter_restored: true`. Everything was put back.

## Numbers

From the same runs, reported the same way; each is one call, the wait for the filter included.

| Step | Run 1 | Run 2 |
|---|---|---|
| Preview | 0.7 s | 0.7 s |
| One Develop command | 9.5 s | 9.6 s |
| Batch of two | 12.1 s | 12.1 s |
| Denoise | 20.6 s | 20.7 s |
| Two edits compared | 11.9 s, by hand | 11.8 s |
| Removal | 8.1 s | 8.2 s |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].


## Consequences / open questions

- The go rule is met by run 2 [inference]; Jim: go.
- Still open: the two `[unverified]` points and the one not covered, under "Pre-run findings".
