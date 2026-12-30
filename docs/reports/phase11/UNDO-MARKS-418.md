---
report: UNDO-MARKS-418
phase: "11"
status: "observed; Jim: go"
authored_by: "Claude Code (Opus 5.6), 2026-12-28: purpose, harness, pre-run findings. Observed and Verdict wait for the run and for Jim."
date: 2026-12-28
---

# Undoing a batch of marks, and leaving marked photos alone (issues #418, #419)

## Purpose

1. Does `lr_undo_marks` put back what a cull wrote, in one call for several, and keep a mark changed since?
2. Does a custom colour label come back by its text?
3. Is another catalog refused by the plugin itself?
4. With `protection_mode: "skip_marked_photos"`, is a photo with any mark left alone by all three tools, and is a photo LrC-AVG itself flagged a moment before still rated and labelled?

**Go rule** (proposed [inference]): **go** when all steps are as expected. **No-go** when a mark the user made is changed.

## What was built

- **The journal** (`engine\src\log\write-journal.ts`) keeps the catalog of each call and, for ratings, flags and labels, each photo's value before and after, a label's text too. It is a file on this computer; nothing of it goes into the catalog. It keeps the last 100 calls, as before.
- **`operation_id`** is in the answer of `lr_set_rating`, `lr_set_flag`, `lr_set_color_label` and `lr_undo_marks`, and in their error when the call stopped half way.
- **`lr_undo_marks`** takes one or more of these ids. The plugin compares each mark inside its write gate and writes only one that still holds what the batch left (`plugin\LrC-AVG.lrplugin\MarksUndo.lua`). Several calls go back as one, but not past a change the user made between them. The undo is in the journal too, so undoing it puts the marks on again.
- A call that runs out of time says `not_yet`; the same call again goes on with the photos that are left, which the journal knows. Once anything else was written, it looks at every photo again.
- The value before is read inside the write gate, by `set_rating`, `set_flag` and `set_color_label` too (`plugin\spec\SetMarks_spec.lua`). After a write that failed, a value other than the one asked for is the user's and is not put down.
- **`skip_marked_photos`**: "the same cull" is a choice of this build [inference]: marks set with this mode, in this catalog, in the last 12 hours, and still as LrC-AVG left them (`engine\src\mcp\own-marks.ts`). Whenever that is in doubt, the photo is left alone and listed.
- An older plugin does not know the two new commands: it refuses and writes nothing.
- Calls made before this version have no values in the journal and are refused (`UNDO_NOT_POSSIBLE`).

## Harness

`npm run audit:check -- --marks --build <commit>`, the check of issue #404, with five more steps (`engine\src\devtools\undo-marks-steps.ts`). It asks nothing. It draws and imports three JPEGs into a catalog marked with `npm run catalog:throwaway`, and removes them at the end. "The user" in it is a bare bridge command, which the journal does not see.

Result: `%TEMP%\LrC-AVG\audit-check\run-<time>\audit_check.json`.

## Pre-run findings

- The five steps pass against a stand-in, and four fail when the plugin puts everything back regardless [handle: `engine\tests\undo-marks.test.ts`]. That shows the harness works, not what Lightroom does.
- `setRawMetadata` takes "label: (string) The name of assigned color label" [handle: https://lrc.mcor.dev/modules/LrPhoto.html, read 2026-12-28]. That a text outside the active label set comes back so is [unverified]: step 5 asks it.

## Steps for Jim

None beyond the run: the check asks nothing.

## Observed

2026-12-28, Lightroom 16.1, joined batch 2 at 0b75295, one commit before the merged code: **WORKED**, #418 and #419, run-2026-12-28T17-07-42-282Z. Reported by the parity run's session on Jim's PC; `%TEMP%\LrC-AVG\parity\auto\<run>\results.json` was not opened here.

2026-12-30, Lightroom 16.1, QA of 1.11.0 (5a48366), a real cull in a chat: **FAILED in one point** [reported from the run on Jim's PC; the logs were not opened here]. A photo that had no stars before did not go back: Lightroom answered "Invalid rating: 0", and a flag written in the same gate stayed too. No stars is `nil` there, as `Library.lua` setRating writes it. The run of 2026-12-28 had only gone back to stars. Fixed in `Marks.lua` `put` [handle: `plugin\spec\MarksUndo_spec.lua`, whose stand-in now refuses 0 as well], and seen fixed in Lightroom on 1d6cf94: stars from nothing, stars with a flag, and 2 raised to 4 went back, a photo with 5 stars of its own was left alone.

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].
