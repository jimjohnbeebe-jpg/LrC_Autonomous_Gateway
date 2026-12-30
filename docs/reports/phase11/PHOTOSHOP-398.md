---
report: PHOTOSHOP-398
phase: "11"
status: "probe P5 done on 2026-12-28; files-398 WORKED on 2026-12-29, Jim's part (edit-in-398) on 2026-12-30"
authored_by: "Claude Code (Opus 5.6), cloud session, 2026-12-29: purpose, harness, analysis. Observed: probe P5 as the parity lead thread reported Jim's run."
date: 2026-12-29
---

# A photo to Photoshop or another editor, and back (issue #398)

## Purpose

`lr_edit_in` opens one photo in Photoshop or in a program the user approved, and the edited file comes back to the catalog. The programs are listed on the Plug-in Manager page, which no command can change [stated: Jim, 2026-12-28, issue #398's comment]. The question: does the photo arrive in the editor, and does what the user saves show in Lightroom, without a dialog that stops the bridge?

**Go rule** (proposed [inference]): **go** when every step below is as expected. **No-go** when a dialog of Lightroom's stops the bridge, an older file is overwritten, or a program starts that is not on the list.

## Harness

- `npm run parity:auto -- files-398` (`engine/src/devtools/parity/auto/files-398.ts`), nobody needed: a 16-bit TIFF in each of the four color spaces with its profile read back; a program that is not approved refused; a TIFF put above its photo in the stack, with its GPS position.
- `npm run parity:session`, part `edit-in-398` (`engine/src/devtools/parity/session/edit-in-398.ts`): Lightroom's own Edit in Photoshop on a raw; Photoshop.exe put on the list; a TIFF sent to it, changed, saved, and looked for in Lightroom.
- Without Lightroom: `engine/tests/edit-in.test.ts`, `plugin/spec/EditIn_spec.lua`.

## Observed

**Probe P5**, Jim's session of 2026-12-28 on 1ba7527, Lightroom Classic 16.1, a raw [reported from the run by the parity lead thread; the result file was not opened here]: `LrDevelopController.editInPhotoshop()` opened the photo in Photoshop with no dialog. Ctrl+S saved without asking for a name. A "-Edit.psd" was beside the photo and in the catalog as a photo of its own, not stacked with it.

**`files-398`**, 2026-12-29, Lightroom Classic 16.1, PR #475 at 7e37695: **WORKED**, 17.3 s [reported from the run on Jim's PC by the parity lead thread; `run-2026-12-29T05-28-12-365Z` was not opened here]. Each color space was in the file; a program not on the list was refused and nothing was made; the TIFF lay above its photo in the stack and kept the position. No program was started.

**`edit-in-398`**, Jim's session of 2026-12-30 (UTC) on 14d6a6cf, Lightroom Classic 16.1: **WORKED** in all steps, five times y [reported from the run on Jim's PC by the parity lead thread; the result file was not opened here]. The raw sent with Lightroom's own command came back as a PSD. The approved program got a 16-bit ProPhoto RGB TIFF, first of two in the stack with its photo.

## Analysis

- **Two ways.** Lightroom's own command takes no argument and gives no answer [handle: https://lrc.mcor.dev/modules/LrDevelopController.html, `editInPhotoshop`], so for it the tool says "sent" and how to find the copy. For an approved program the engine makes the file itself, so it knows its name, profile and place in the catalog before the program starts.
- **Raws only for Lightroom's command.** For a JPEG, TIFF or PSD Lightroom is expected to ask which file to edit [unverified], and an open window can stop the bridge. Such a photo goes to an approved program as a new TIFF.
- **The TIFF is in the catalog before the user edits it**, so nothing watches the file. That Lightroom shows the saved version by itself is what Jim's part asked; it WORKED ("Observed").
- **Not built, as the review of the issue advised:** RAW with a separate `.xmp`, watching files, hashing. Photoshop is not looked up in the Windows registry: the user picks the program once on the page.
- A program is started by the engine without a shell, the file as one argument [handle: `engine/tests/edit-in.test.ts`, "startProgram"]. Whether a program started so from Claude Desktop runs as one started by hand is [unverified].

## Verdict

**Go** on the rule Jim set before the run, to merge PR #475 if this part works [stated: Jim, 2026-12-30, decision 1.3 a, through the parity lead thread].
