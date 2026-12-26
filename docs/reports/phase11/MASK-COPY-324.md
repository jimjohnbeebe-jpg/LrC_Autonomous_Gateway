---
report: MASK-COPY-324
phase: "11"
status: template
authored_by: "Claude Code (Opus 5.6): purpose, harness, steps, 2026-12-25. Observed (Jim): empty, the probe has not run."
date: 2026-12-25
---

# Does a virtual copy keep its AI mask? (issue #324, suggested fix 7)

## Purpose

`lr_compare_edits` refuses a photo with an AI mask, because Lightroom may compute the mask again on a copy. That is [unverified] [handle: `engine\src\mcp\tools-compare-edits.ts`, header]. The question: does a virtual copy of such a photo render as the photo itself does, untouched and with the same settings written to both?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]):

- **SAME** on both photos: the refusal can go, in a PR of its own.
- **DIFFERENT** on either: the refusal stays, and comparing on the original (option B) is Jim's decision.
- **NOT MEASURED**: neither.

## Harness

`npm run mask-copy:probe -- --build <commit>` (`engine\src\devtools\mask-copy-probe-cli.ts`, `mask-copy-probe.ts`). It asks nothing. It imports copies of two fixtures raws: the hills get a Sky mask (exposure -1.5), the rocks a Subject mask (+1.5; Natural Ground when Lightroom finds no subject). For each photo:

| Compared | Expected |
|---|---|
| The photo before and after its mask | at least 3 levels of 255 apart on average, or a lost mask would not be seen |
| Two renders of the photo itself | the noise the rest is measured against |
| A copy as made, against the photo | same |
| "Brighter" (exposure +1) on a copy and on the photo | same |
| "Darker, more contrast" (exposure -1, contrast 40) on a second copy, not rendered before, and on the photo | same |
| The second copy rendered again at the end | same: a mask computed again in the background would show here |

"Same" is, beyond the noise, at most 0.3 levels of 255 on average and at most 4 for 99.9% of the values [inference: the limits]. The copies, writes and renders are made with the commands and the size that `lr_compare_edits` uses. The names of the mask's stored fields that differ on a copy are recorded, but do not decide.

It removes its photos and their copies, and keeps the renders beside `mask_copy_probe.json`.

**Not covered:** other mask kinds, one person's masks among them; a mask combined of several parts; a photo whose AI mask is out of date before the copy is made.

## Steps for Jim

One go covers this report and the two clicks missing from [SOURCE-326.md](SOURCE-326.md). Before step 1, Claude Code puts `D:\Developer\LrC_Autonomous_Gateway` on the commit to test and says so.

1. Quit Claude Desktop (tray icon > Quit). Use a separate PowerShell 7 window, not the terminal inside Claude.
2. In Lightroom Classic: File > Open Catalog, `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`. Wait until its Library shows.
3. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway
   npm run source:probe -- --build <commit> --missed; npm run mask-copy:probe -- --build <commit>
   ```
4. The first probe asks for two clicks. Type `y` when what it names is open.
5. The second probe asks nothing. Do not click in Lightroom until it says "Mask copy probe: WORKED" (or FAILED) and "put back".
6. In Lightroom: File > Open Recent, your normal catalog. Start Claude Desktop again and say "done".

### If something goes wrong

- If it says "is not marked as a throwaway catalog": do step 2 again, then step 3.
- If it says "not connected": wait until Lightroom shows its Library, then do step 3 again.
- If it says "Wrong build": say so to Claude Code; nothing was sent to Lightroom.
- If Lightroom asks whether to remove the photos: click Remove.
- If it says "put back: NO": say so to Claude Code.

## Observed (Jim)

Not run yet.

## Numbers

| Photo | Mask shows (mean) | Noise (mean) | Largest difference of a copy (mean; 99.9% within) |
|---|---|---|---|
| Sky | | | |
| Subject | | | |

## Verdict

Jim's.

## Consequences / open questions

- None until the probe has run.
