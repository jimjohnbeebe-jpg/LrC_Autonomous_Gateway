---
report: MASK-COPY-324
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6): purpose, harness, steps, 2026-12-25. Observed: Jim's runs of 2026-12-25 and 2026-12-26, read by Claude Code from the saved results. The verdict is Jim's."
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

### The second run: `lr_compare_edits` itself

Since the first run, `lr_compare_edits` takes a photo whose AI masks are finished, and the probe calls it on each photo after its own comparisons. Expected: both versions compared, both copies removed, `selection_restored` true, the photo unchanged. The steps are those above without the first probe:

```powershell
Set-Location D:\Developer\LrC_Autonomous_Gateway
npm run mask-copy:probe -- --build <commit>
```

It also removes the six photos the first run left. Observed: WORKED, see "The second run" below.

## Observed (Jim)

Run of 2026-12-25, 18:26 local time, LrC 16.1, build `bfda085` [handle: `MASK-COPY-324\mask_copy_probe.json`]. **Answer: SAME.** The headline says FAILED only because the photos were not removed (below).

- Lightroom found a sky on the hills and a subject on the rocks.
- All eight comparisons, four for each photo, had no difference at all: every pixel of the copy's render equals the photo's.
- No field of the mask's stored data differed on a copy, before or after a write. Its digests are among those fields, so Lightroom did not compute the mask again [inference].
- Not one cached render shown twice: each copy was rendered with its new settings before the photo itself had them, and the versions differ from each other [handle: `mask-copy-probe.ts` `measure`; Claude Code looked at the saved renders, the masks show on the copies].
- **Put back: NO.** `lr_remove_photos` answered "Lightroom did not remove every photo within 10 s (it may be asking to confirm)", after stalls of 5.4 and 7.0 s [handle: `bridge.log`, 18:27:39-18:28:02]. The two photos and their four copies were still in the checks catalog at 18:28:59 [handle: `LrC-AVG-Checks-16.lrcat`, a copy read with node:sqlite, 6 rows in `Adobe_images`]. Why is [unverified].

### The second run

Run of 2026-12-26, 09:47 local time, LrC 16.1, build `b587366` [handle: `MASK-COPY-324\mask_copy_probe-run2.json`]. **WORKED. Answer: SAME again**, with the same numbers. **Put back: YES.**

- `lr_compare_edits` on the photo with a Sky mask and on the one with a Subject mask: both versions compared, both copies removed, `selection_restored` true, the photo's settings unchanged.
- The second version asked for what the photo already had (`changed` is empty), because the probe's own comparisons had left the photo at those settings. So one version for each photo tested a real change.
- The final removal took all twelve photos: this run's and the six of the first run. It took 13 s, stalls of up to 3.6 s included [handle: `bridge.log`, 09:51:57-09:52:11]. That is near enough to the plugin's 10 s after the last stall that a slow Lightroom may be all that went wrong in the first run [inference].

## Numbers

| Photo | Mask shows (mean) | Noise (mean) | Largest difference of a copy (mean; 99.9% within) |
|---|---|---|---|
| Sky | 16.1 | 0 | 0; 0 |
| Subject | 31.1 | 0 | 0; 0 |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Jim's. By the proposed go rule: **SAME**, twice, and `lr_compare_edits` works on these photos, so the refusal can go (PR #341).

## Consequences / open questions

- Option B of fix 7, comparing on the original, is not needed for these masks.
- Not measured: the kinds under "Not covered". A mask that is out of date before the copy is made is the likeliest to differ [inference]: `lr_compare_edits` can keep refusing a mask with no result, and it already checks that a copy starts with the photo's settings.
