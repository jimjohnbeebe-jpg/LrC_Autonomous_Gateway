---
report: MARKS-404
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-27. Observed carried in from the saved results of Jim's run. The verdict is Jim's."
date: 2026-12-27
---

# Ratings, flags and labels that keep the user's own marks (issue #404, first slice)

## Purpose

`lr_set_rating`, `lr_set_flag` and `lr_set_color_label` take `protection_mode: "fill_empty_fields"`: a photo that already has a mark of that kind keeps it and is listed in `passed_over`. The question: does Lightroom keep every mark that was there, a custom label included, and is each photo told rightly?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when all six steps are as expected. **No-go** when a mark that was there is replaced in this mode, or a photo passed over is told as written.

Not in this slice: before and after values in the journal, `operation_id` in each answer and `lr_undo_marks`, now issue #418; `skip_marked_photos`, now issue #419.

## Harness

`npm run audit:check -- --marks` (`engine\src\devtools\marks-steps.ts`, `audit-check-cli.ts`). It draws and imports three JPEGs of its own: one it marks, one without marks, one with the label text "AVG custom label" in its XMP. Then:

1. to 3. For rating, flag and label: the marked photo gets 5, reject or blue; then both get 2, pick or red with `fill_empty_fields`. The first must be passed over, the second written, Lightroom must hold both, and `lr_get_write_status` must tell the same.
4. The photo with the custom label is passed over, and its label stays.
5. Ten times, a plain rating of 5 and a `fill_empty_fields` rating of 2 are sent for one unrated photo at the same moment. Whichever comes first, 5 must be left.
6. Without the mode, a mark is replaced as before.

It removes its photos from the catalog and deletes their files.

## Pre-run findings (Claude Code)

- Without Lightroom: a mark set while the plugin waits for the write gate is kept; a label read as "white", or as "gray" with a label text, counts as marked; a busy gate writes nothing [handle: `plugin\spec\Marks_spec.lua`, its nine cases passed under LuaJIT with a small stand-in for busted, 2026-12-27; busted itself runs in CI].
- Without Lightroom: a plugin without `fill_mark` refuses every photo with FEATURE_UNAVAILABLE and nothing is overwritten; the steps above fail against a plugin that overwrites [handle: `engine\tests\fill-empty-fields.test.ts`, 2026-12-27].
- A label outside the active color label set reads "white" [handle: SDK 16.1 `LrPhoto.html`, getRawMetadata colorNameForLabel].
- [unverified] until the run: that getRawMetadata inside the write gate gives a mark set while the gate was awaited; that an unlabelled photo's `label` text reads empty (if not, step 3 passes over the unmarked photo); that Lightroom takes the label from the XMP of an imported JPEG (if not, step 4 says that the photo did not come in with a custom label).
- Step 5 cannot tell which of the two commands came first, so it can show the fault but not prove that the check in the gate was used [inference]. The case is made on purpose in `Marks_spec.lua` only.

## Steps for Jim

1. Quit Claude Desktop (tray icon > Quit). Use a separate PowerShell 7 window, not the terminal inside Claude.
2. In Lightroom Classic: File > Open Catalog, `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`. Lightroom restarts, which also loads the new plugin.
3. In PowerShell, with the build Claude Code gives in place of `<commit>`:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway
   npm run audit:check -- --marks --build <commit>
   ```
4. Do not click in Lightroom until the window says "Marks check: WORKED" (or FAILED).
5. In Lightroom: File > Open Recent, your normal catalog.
6. Start Claude Desktop again and say "done".

### If something goes wrong

- If it says "Lightroom still runs the older plugin": quit Lightroom, start it again, then step 3 again.
- If it says "is not marked as a throwaway catalog": do step 2 again, then step 3.
- If Lightroom asks whether to remove the photos: click Remove.
- If it says "put back: NO": do what the line under it says.

## Observed (Jim)

Jim ran it on 2026-12-27, 17:19 local, on Lightroom Classic 16.1 with plugin and engine 1.10.0, on a build of the four open pull requests together (`386fd84`). **Headline WORKED, all six steps YES, put back YES** [handle: `%TEMP%\LrC-AVG\audit-check\run-2026-12-28T01-19-52-818Z\audit_check.json`].

- The photo that already had a rating, flag or label kept it each time, and the photo without one was marked.
- The photo with the custom label came in with it, read as "white", was passed over and kept its label.
- In all ten races the rating of 5 was left.
- Without the mode, a mark was replaced as before.

## Numbers

| Field | Value | Source |
|---|---|---|
| Steps YES | 6 of 6 | the run file above |
| Put back | YES | the run file above |
| Races that left 5 | 10 of 10 | the run file above, step 5 |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

_Jim's._ Suggested, by the go rule: go.

## Consequences / open questions

- The points marked [unverified] in the pre-run findings that steps 3 and 4 test held in this run: the unmarked photo was not passed over, and the label from the XMP was taken.
- Step 5 shows that no mark was lost in ten tries. It does not prove that the check inside the write gate was what saved it.
- The parts not in this slice are issues #418 and #419; #404 is closed.
