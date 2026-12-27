---
report: AI-STATUS-350
phase: "11"
status: not run yet
authored_by: "Claude Code (Sonnet 5.6): purpose, harness, pre-run findings, 2026-12-26."
date: 2026-12-26
---

# What Lightroom says about AI edits and locks (issue #350)

## Purpose

- Does `photo:isAvailableForEditing()` answer false in the cases the plugin's guard (`Pending.lua`) covers by its own tracking? Until it does, the guard stays.
- Which AI edits does `photo:needsUpdateAISettings()` list, by which names, and when does `ok` turn true?
- Do both calls work in a plug-in task outside any gate?

## Harness

`npm run aistatus:check -- --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures` (`engine\src\devtools\aistatus-check-cli.ts`, `aistatus-check.ts`). It asks nothing. It refuses a plugin without `ai_status` and a catalog not marked as throwaway. It imports copies of two fixture raws into a folder beside the catalog and leaves them there. One gets a sky mask, the other AI Denoise 30, then `lr_update_ai_settings` runs on each. During each of the four, `ai_status` is polled every 0.2 s and a snapshot is tried every second, and both go on for 3 s after the tool answered. A step fails unless its tool answered a status that did the work (`created`; `applied` or `amount_changed`; `updated`, `unchanged` or `sent`) and `ai_status` answered, found the photo, raised nothing and has the lock call. Result: `%TEMP%\LrC-AVG\aistatus-check\<time>\aistatus_check.json`. How long it takes is [unverified].

## Pre-run findings

- `isAvailableForEditing`: false while the photo is locked for a background operation, first in 15.3 [handle: `API Reference\modules\LrPhoto.html`, SDK 16.1].
- `needsUpdateAISettings`: first in 15.3, the table since 16.0; must run in an asynchronous task; the table can be empty while the boolean is true [handle: the same page].
- A write is refused with `photo_locked` only when `isAvailableForEditing` answers exactly false (`Pending.lua` `Pending.refusal`); the guard's own `ai_compute_pending` is checked first.
- Writes that pass `Pending.refusal`, so both checks: Develop settings and snapshot writes (`Develop.writeTarget`: apply_settings, create_snapshot, apply_snapshot, the DevelopTools commands, which include Lens Blur, Point Color and spot changes through `DevelopTools.controller`, Upright, presets, mask clean-up and mask controller), rotation, the Develop-module AI mask (`create_ai_mask_dc`) and the HUD's Put back.
- Checked at a snapshot taken first: AI Denoise (`Denoise.apply`, only when it has something to change) and `lr_update_ai_settings` (the engine's `create_snapshot` before `update_ai_settings`). A lock refused at a plugin command's own snapshot is answered as the command's error, so the photo is listed in `locked`.
- Writes that do not pass it, so no lock check: snapshot deletion, virtual copies, photo removal, and metadata, keyword, collection and import writes.

## Observed

not run yet

### `Pending.lua` cases

A case is covered when `available` was false at every write the guard refused.

| Case (what the guard refuses) | Seen in step | Guard's answer | `available` then | Covered by the SDK |
|---|---|---|---|---|
| An AI mask without digest or ErrorReason | masked: a sky mask | | | |
| lr_update_ai_settings' update started or running (`hold`), a photo with a mask | masked: lr_update_ai_settings | | | |
| The same, a photo without a mask | denoised: lr_update_ai_settings | | | |
| The 2 s after that update is done (`hold`) | both updates | | | |
| AI Denoise running (the guard does not cover it) | denoised: AI Denoise 30 | | | |

### Edit names and fields

| Photo | When | `needs_update` | Edits (`name`, `ok`, `has_update_button`, `is_supported`, `needs_internet`) |
|---|---|---|---|
| With a sky mask | | | |
| With Denoise | | | |

Not covered by the harness: a mask that is out of date (`ok` false), Remove and other AI edits, a locked photo under the batch tools.

## Numbers

not run yet

## Verdict

not run yet
