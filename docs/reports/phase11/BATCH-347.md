---
report: BATCH-347
phase: "11"
status: run twice; questions 1, 2 and 5 measured; 3 answered by Jim, 4 not run
authored_by: "Claude Code (Sonnet 5.6): purpose, harness, pre-run findings, decision rule, 2026-12-26. Claude Code (Opus 5.6): runs, Observed, Numbers, 2026-12-27."
date: 2026-12-26
---

# One batch write for many photos (issue #347, spike)

## Purpose

Several tools write the same settings to many photos, one `photo:applyDevelopSettings` in one write gate each. LrC 16 added `catalog:applyDevelopSettings` [handle: API Reference `LrCatalog.html`, SDK 16.1]. The spike measures whether a caller should move to it, or to copy and paste (`catalog:pasteSettings`). No tool changes.

Questions, from the issue:

1. Are an AI mask's table entries, written to another photo, computed for that photo?
2. How long do 10 and 50 photos take, photo by photo against one catalog call?
3. What does History name the step on every photo?
4. What happens with an unavailable original and AI updates on?
5. What happens with a photo another AI operation holds?

**Issue #274 waits for question 1.**

## Harness

`npm run batch:probe -- --fixtures D:\Developer\LrC_Autonomous_Gateway\fixtures` (`engine\src\devtools\batch-probe-cli.ts`, `batch-probe.ts`, `batch-probe-lab.ts`, `batch-probe-measure.ts`; plugin `BatchProbe.lua`, bridge command `batch_probe`). It asks nothing. It refuses a catalog not marked as throwaway, a Lightroom before 16, and a plugin without `batch_probe`. It copies five raws into a folder beside the catalog, imports them, makes virtual copies up to 50 photos plus the mask targets, and leaves everything there. `--no-timing` leaves out question 2 and most of the copies. Results: `%TEMP%\LrC-AVG\batch-probe\<time>\batch_probe.json` and the renders.

| Order | Question | What is done | What is measured |
|---|---|---|---|
| 1 | 2 | 10 and 50 photos, route `photo` against `catalog`, `update_ai` false, one exposure value, twice each in turn | `total_ms` and `call_ms` in Lightroom, ping answers meanwhile, photos that read back the value, read-back time |
| 2 | 1 | A gets a Sky mask darkened 3 EV and a Subject mask. Its mask table goes to a copy of B and of C by `catalog` with `update_ai` true and false, and by `paste` merging and replacing (those targets have a linear mask of their own first) | AI mask digests on the target against A's; whether the own mask stayed; where the render darkened, against the target's own sky (a copy with its own darkened Sky mask) and against A's |
| 3 | 5 | AI Denoise started on a copy (it locks the photo and leaves the write gate free), and while it runs the `catalog` write over that copy and two others, again until the copy is seen locked or Denoise is done. Run 1 used a Sky mask by `create_ai_mask_dc` | What `isAvailableForEditing` said before each write, what was raised, who was written at once and after Denoise. Never seen locked is "not measured": question 5 then stays open |
| 4, only with `--offline` | 4 | One photo's file renamed, then `catalog` with `update_ai` true over it and one other; the file renamed back | Ping answers and their longest time, during the call and for 30 s after it, the answer or none within 2 minutes, who was written |

Question 3 is one look by Jim (below): the 16.1 reference lists no call that reads a photo's History steps [handle: grep for "History" in `LrCatalog.html` and `LrPhoto.html` finds only the step-name argument and `getRecordDevelopHistory` / `recordDevelopHistory`]. The JSON records `getRecordDevelopHistory()` (16.1) as `record_history`.

A step that did not measure its question is marked `not_measured` in the JSON, printed, and makes the headline FAILED. Every ping slower than 5 s counts as `late` [inference], answered or not: the engine's client waits past a ping's timeout while the plugin is silent.

**Where the render darkened.** Before and after renders, read at 256x256 stretched; a pixel more than 12 levels darker counts [inference]. "The target's sky": at least 80 % of the target's own sky darkened and at most 20 % of what is only A's sky. "The source's sky": the same the other way round. Under 1 % of the picture darkened is "no change". When the two skies differ by under 1 % of the picture, the pair cannot tell.

## Pre-run findings (Claude Code)

From the 16.1 SDK reference (`LrCatalog.html`, `LrPhoto.html`, `LrDevelopSettingsGroups.html`), written before the runs:

- Without AI updates a batch write copies mask IDs and AI data as they are, recalculating nothing; supplied mask groups replace all of the photo's groups.
- With AI updates it waits for the processing before it returns, and groups other than masks are combined by ID.
- Without AI updates the changes take effect when the write block ends, so the plugin's `total_ms`, not `call_ms`, is compared.
- With AI updates, photos with neither original nor DNG proxy are skipped and reported in a dialog, so a batch may apply in part.
- `withProlongedWriteAccessDo` shows a dialog asking to proceed and then blocks the window; the probe uses `withWriteAccessDo` (`Gate.lua`, 60 s wait for access). A running SDK call cannot be cancelled by the plug-in [inference].
- `pasteSettings` takes no History name. The probe copies the group `masking` only, which also copies the process version. It replaces what was on Lightroom's copy-settings clipboard [inference].
- The time of today's route leaves out the read-back `lr_sync_series` makes per photo, which took 306-322 ms in one run [handle: `LR_SDK_NOTES` "Recorded in Phase 2"]; the harness reports its own read-back time beside each run.
- Question 5 writes while an AI mask computes, which the product refuses (D16, `Pending.lua`). It does so on a throwaway copy only; whether a mask being made by `createNewMask` makes `isAvailableForEditing` answer false is [unverified]. Lightroom's screen may then show an old picture until a restart [inference: capture 5, row E].

## Steps for Jim

After the run (History recording on in that catalog), in Develop, read the History panel of the two photos named in the run's `history_to_look.open`:

1. The first imported photo: are the steps `AVG batch probe n10 photo 1` to `n50 catalog 2` there under those names?
2. The virtual copy `AVG batch probe 45` of the fifth imported photo: are the four `AVG batch probe n50 ...` steps there under those names?

## Observed

Lightroom Classic 16.1, throwaway catalog, 2026-12-27, both runs started and read by Claude Code; nobody looked at the pictures.

- **Run 1: question 2 measured; 1 and 5 not** [handle: `BATCH-347\run1_batch_probe.json`]. `create_ai_mask_dc` made no computed Sky mask, so the harness now makes masks the way `lr_create_mask` does, and locks a photo with Denoise.
- **Run 2 (`--no-timing`): questions 1 and 5 measured** [handle: `BATCH-347\run2_batch_probe.json`].

**Question 1: yes, with AI updates on.** `catalog` with `update_ai` true gave the Sky part a new `MaskDigest` on both targets, and exactly the pixels of each target's own sky darkened. The Subject part got a new digest on B's copy. On C's copy it got `ErrorReason` 1 and no digest, and the call raised nothing; whether that picture has a subject was not checked. With `update_ai` false the digests stayed A's, and C's copy darkened where A's sky is: wrong masks, no error.

The batch write replaced the photo's own masks. `paste` merging kept them, and gave the same AI results.

**Question 2:** the catalog call is much faster, see Numbers. All photos read back the value in all eight runs.

**Question 4** (run by Jim, 2026-12-27, `--offline`, WORKED): with one photo's original moved away, the call came back in 0.1 s without an error. The other photo was written, the one without its original was not, and nothing said so. Lightroom kept answering, the longest ping 6 ms in the 30 s after [handle: `%TEMP%\LrC-AVG\batch-probe\2026-12-27T19-18-54-363Z\batch_probe.json`, last step].

**Question 5:** with one of three photos locked, Lightroom refused the whole write: `Cannot apply develop settings: the settings write was refused.` None of the three was written, then or later. The error names no photo; `isAvailableForEditing` had named the locked one just before.

Making one virtual copy took about 21 to 24 s [handle: the "virtual copies" steps: 56 copies in 1161 s, 14 in 332 s].

## Numbers

Question 2 (run 1), `total_ms` in Lightroom, rounds 1 and 2:

| Photos | One by one | One catalog call |
|---|---|---|
| 10 | 948, 1002 | 67, 77 |
| 50 | 4877, 4951 | 225, 216 |

No ping failed or was late; the longest took 103 ms one by one and 2 ms with the catalog call.

Question 1 (run 2), two photos with a Sky and a Subject mask:

| Route | `total_ms` | Late pings | B's copy darkened | C's copy darkened |
|---|---|---|---|---|
| `catalog`, updates on | 4155 | 0 | its own sky | its own sky |
| `catalog`, updates off | 29 | 0 | neither sky | A's sky |
| `paste`, merge | 68057 | 4 | its own sky | its own sky |
| `paste`, replace | 60334 | 4 | its own sky | its own sky |

The longest ping during `paste` took 16 s.

## Verdict

### The rule, stated before the run

A caller moves to the catalog call (**go**) only when all that apply to it hold; anything else is **no-go**, and a question not measured leaves it open.

- **All callers:** every photo read back the value in all four `catalog` runs; no error; no failed and no late ping; the History step carries the given name on the photos looked at (Jim's look); at 50 photos the slower `catalog` run takes at most half the time of the faster `photo` run [inference: less gain does not pay for a second route].
- **All callers:** in question 5 the answer or the read-back says which photos were not written, so the tool can report them.
- **A caller that writes masks** also needs question 1: on both targets `catalog` with `update_ai` true gives both the Sky and the Subject part a `MaskDigest` that is present and differs from A's, with no `ErrorReason` other than 0, and darkens the target's sky.

| Caller | Go / no-go | Why |
|---|---|---|
| `lr_sync_series` | go (History shows the names, question 3) | Question 2 meets the rule: the slower catalog run took 5 % of the faster one-by-one run |
| Preset apply | the same | the same |
| Approved batches | the same | the same |

Proposed by Claude Code from the rule; the verdict is Jim's. Question 3: the History step carries the given name, eight steps on the first photo and four on the copy `AVG batch probe 45` [stated: Jim, 2026-12-27, "All passed"]. Question 4: a photo without its original is passed over silently, so a caller must check for it or read back. A caller must ask `isAvailableForEditing` of every photo first and leave the locked ones out, since one refuses all.

**Issue #274 (masks):** the rule is **not met to the letter**, because the Subject part on C's copy has an `ErrorReason`. The Sky mask met it on both targets. Recommended [inference]: build #274 on `catalog:applyDevelopSettings` with AI updates on, never off, and report each photo whose mask came back with an `ErrorReason`. `paste` is not worth it: a minute for two photos.
