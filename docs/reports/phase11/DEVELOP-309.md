---
report: DEVELOP-309
phase: "11"
status: observed  # run 4 WORKED, spots passed in run 3; Jim: go
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-24. Jim ran runs 1 and 2; Claude Code ran the probe and runs 3 and 4 on Jim's go."
date: 2026-12-24
---

# Lens Blur, spots, Point Color, Guided Upright, ranges, AI masks and settings (issue #309 group 2)

## Purpose

The tools of issue #309 group 2, built against Automaat/lightroom-mcp `c1cda03` (v0.32.0) in three PRs. The question: does Lightroom do and read back what each tool says it did?

It also settles one rule 03 exception. The key names `UprightFourSegments_1`, `_2` and `_3` are in no live dump of ours; Jim allowed them as [unverified] candidates, to be written and read back here before anything merges, and the tool to be fixed or dropped if they are wrong [stated: Jim, 2026-12-24, option A, relayed by the session "Upstream 2026-12 handover"; `engine\src\params\upright.ts` header].

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when the check says WORKED, that is every step YES, the answer y and put back YES. **No-go** for the tool whose step says NO, until it is fixed or taken out.

## Harness

`npm run develop-panels:check` (`engine\src\devtools\develop-panels-check-cli.ts`; its steps in `develop-panels-check.ts`, its measuring in `develop-panels-chart.ts`; `call`, `step` and `verdict` from `library-check.ts`). It calls the engine's tools by name with their own argument schemas. It needs all three PRs in one build: a tool that is not there makes its step NO. Results and renders go to `%TEMP%\LrC-AVG\develop-panels-check\run-<time>\`. Jim answers in the PowerShell window, as for `npm run library:check`.

What it does, in order:

1. Refuses a catalog that `npm run catalog:throwaway` did not mark (unless `-- --i-know`), and a plugin without these commands.
2. Imports copies of `fixtures\20260906-_OZ80005.NEF` (hills) and `fixtures\20260907-_OZ80093.NEF` (rocks), and a chart it draws: two lines that should be vertical and two that should be horizontal, each leaning 2 to 7.5 degrees. Makes one virtual copy of the chart.
3. **Spots (Jim's one task):** no tool can make a spot, so the check opens the rocks in Develop and Jim clicks two Heal spots on the rocks. Then: listed and compared with the stored ones, one faded to half, a wrong id and an unconfirmed delete refused, one deleted.
4. **Lens Blur** on the hills: on with every slider and a focus range, each of the five bokeh shapes, off, and put back from the snapshot. The render must change, and come back.
5. **Point Color** on the hills: a swatch added, changed, a second added, the first deleted, all cleared.
6. **Ranges** of a raw and a JPEG.
7. **Guided Upright** on the chart: four guides, off, two guides, and four guides on the cropped virtual copy. The lines are measured in the render and must come out within 0.4 degrees of straight; the keys are read back.
8. **AI masks** (runs after 9): Sky on two photos (both skies darker; called again for a photo left for lack of time), then water, snow or architecture on the rocks until Lightroom finds none (taken out again), the AI update.
9. **One mask part hidden and shown** in a session on the hills (the rocks are so dark that the test mask would trip the clipping guardrail), measured in the render; a Point Color swatch on that mask; the session reverted.
10. **Summary and export** of the Develop settings, with exposures it set itself.
`-- --skip upright` (or any of spots, lensBlur, pointColor, ranges, maskPart, upright, aiMasks, readOut, comma separated) leaves out what an earlier run passed.

11. Puts back: removes its photos from the catalog and deletes their folder. The renders and results stay.

## Pre-run findings (Claude Code)

- The steps were not run against Lightroom. Tested without it: the lean of each drawn line is measured to about half a degree, also in a crop and after JPEG, and no step can pass when every tool fails [handle: `npx vitest run tests/develop-panels-check.test.ts` in `engine\`, 2026-12-24, 4 passed].
- Before this check, all behaviour of the new tools in Lightroom is [unverified].
- Not covered: guides on a photo cropped at an angle, turned or mirrored; an AI mask that is really out of date; an AI mask still computing when the time is up; Lens Blur's own depth map from a phone; spots of type Remove or Clone; other Lightroom releases.
- Expected as information, not as a pass or fail: which end of Lens Blur's focus range is near the camera (`detail_kept_pct`), what each bokeh shape stores, and which slider ranges differ from ours (`differ`).

## Steps for Jim

**The probe comes first** (Jim, 2026-12-24, after run 2: "You have the go to build the probe"). `npm run develop-panels:probe` (`engine\src\devtools\develop-panels-probe.ts`) tries what the full check takes for granted, on raws just imported, and asks nothing: a fresh raw is read; Lightroom takes an edit on it and the snapshot takes it back; the photo opens in Develop; an edit session; Lens Blur; Point Color; the ranges of a raw; one Sky mask on two photos; a Water mask where there is none. Each step prints what is expected and what another result would mean. After a failure in one of the first three it stops, since the rest depends on them. The full check is not run until the probe has worked, and its steps are then changed only by what the probe saw.

Both commands need `--build <commit>` and refuse any other build, or changed files, before anything is sent to Lightroom.

The steps for the full check:

1. Quit Claude Desktop (tray icon > Quit). Use a separate PowerShell 7 window, not the terminal inside Claude.
2. In Lightroom Classic: File > Open Catalog, `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`. Lightroom restarts, which also loads the new plugin: no Reload Plug-in is needed.
3. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway
   npm run develop-panels:check -- --skip upright --build <commit>
   ```
4. Do not click in Lightroom until the question comes. Do what it says (two clicks with the Heal tool), then type y and press Enter.
5. Leave Lightroom alone until the window says "Develop panels check: WORKED" (or FAILED).
6. In Lightroom: File > Open Recent, your normal catalog. Start Claude Desktop again and say "done".

### If something goes wrong

- If it says "older LrC-AVG plugin": File > Plug-in Manager, LrC-AVG, Reload Plug-in, then step 3 again.
- If it says "is not marked as a throwaway catalog": do step 2 again, then step 3.
- If Lightroom asks whether to remove the photos: click Remove.
- If Lightroom shows a message about AI settings: click OK.
- If it says "put back: NO": do what the line under it says.

## Observed (Jim)

### Run 1, 2026-12-24 16:39 local: FAILED

Lightroom 16.1, plugin and engine 1.10.0, combined build `2e0944d`. 11 of 16 lines NO, no question reached, put back YES (4 photos removed). Jim: "Done, I think it failed" [stated: Jim, 2026-12-24, relayed by the session "Upstream 2026-12 handover"]. Everything below is read from the run file and the plugin log by Claude Code [handle: `docs\reports\phase11\DEVELOP-309\run1\develop_panels_check.json`].

**Worked:** the three `lr_set_upright_guides` steps, each at the first attempt. `UprightFourSegments_1`, `_2` and `_3` read back exactly as written ("0.750000000,0.100000000,0.680000000,0.900000000", "0.100000000,0.200000000,0.900000000,0.250000000", "0.100000000,0.800000000,0.900000000,0.760000000"), which settles the candidate names of "Purpose". Also `lr_spots` `list` on a photo with no spots. The fifth YES, "the snapshot puts Lens Blur back", says nothing: no Lens Blur had been applied.

**Failed, three causes:**

1. **A raw without a temperature was refused: a product bug.** Both NEFs had `WhiteBalance` "As Shot", `CameraProfile` "Adobe Standard" and no `Temperature` or `Tint`, so the engine answered PIPELINE_UNKNOWN: Lens Blur (3 lines), Point Color, the ranges, both mask batches and the summary/export line. They still had none about 85 s after the import, after exports and an AI update in Develop. The shared settings map refused them, so `lr_begin_session`, `lr_sync_series` and the other edit tools would refuse such a photo too [handle: `engine\tests\never-edited-raw.test.ts`, which fails without the fix]. Fixed in `engine\src\params\pipeline.ts`: neither temperature key and a profile other than "Embedded" is raw. Temperature then counts as absent: `lr_step` refuses a relative change to it and names the way to set one.
2. **The check could not select its photos.** `select_photo` selects within the source Lightroom shows, and the imported photos were not in it ("active photo nil, 0 selected"): spots and the mask part stopped. The Develop tools worked because they go through the photo's own folder. Fixed for the check: `select_photo` with `in_develop` does the same and leaves the photo open in Develop.
3. **`lr_update_ai_settings` answered "sent"**, which is right for a photo without an AI mask: none had been made, because of cause 1. The tool is unchanged.

**Changed for run 2 besides:** the mask part runs on the hills, with the guardrails open: simulated on run 1's render of the rocks, the -3 EV mask clips 12 % of the pixels, and the session's limit is 1 % [handle: `run-2026-12-25T00-39-20-957Z\sky-after-1.jpg`, measured with sharp, 2026-12-24]. A mask batch that runs out of time is called again for the photos left. Run 2 also records whether Lightroom adds the temperature with the first edit (`never_edited`, `edited`).

**Corrected after run 2, from outside sources.** The missing temperature is a known Adobe bug, reported since Lightroom 12.2: `getDevelopSettings()` leaves out `Temperature` and `Tint`, or gives -999999, for photos it has not worked out again, after an import, a Reset or a preset. An edit is reported to bring them back [community: https://community.adobe.com/bug-reports-674/p-sdk-photo-getdevelopsettings-sometimes-returns-nil-for-temperature-and-tint-664106, https://community.adobe.com/bug-reports-674/p-photo-getdevelopsettings-does-not-always-return-all-valid-values-664177]. So "never edited" was too narrow: an edited photo can be in this state too. Upstream has no issue about it (searched 2026-12-24). Upstream did meet cause 2, and selects through the photo's own folder as we now do [upstream claim: https://github.com/Automaat/lightroom-mcp/issues/462, https://github.com/Automaat/lightroom-mcp/pull/506].

### Run 2, 2026-12-24 16:55 local: FAILED, the same build as run 1

The main checkout was still on `2e0944d`; the fixes above were not in it, and nothing in the check said so. Every line is the same as in run 1 but for the photos' ids, put back YES [handle: `%TEMP%\LrC-AVG\develop-panels-check\run-2026-12-25T00-55-29-096Z\develop_panels_check.json`, compared with run 1's `lines`]. It says nothing about the fixes. The guided Upright steps worked a second time.

The method was at fault, not only the code: the simulator starts from a raw that has a temperature, so no test could show cause 1, and the full check was the first contact with Lightroom for what all its steps rest on. Hence the probe, the build guard, and Lightroom's own settings of a raw just imported as test data (`engine\tests\fixtures\fresh-raw-nef.json`).

### Probe

**Run 1, 2026-12-24 17:34 local, build 3620cfa: FAILED at step 2 of 9, put back YES.** Run by Claude Code in the throwaway catalog, with Lightroom driven by computer use [stated: Jim, 2026-12-24, "Can you drive Lightroom on the desktop?"]. LrC 16.1, plugin 1.10.0.

- Step 1 YES: both raws just imported are read as raw, without Temperature and Tint [handle: DEVELOP-309\probe1\probe-3620cfa.json].
- Step 2 NO: Exposure 1 was written and read back 0, and the same read-back had Temperature 4600 and Tint 12 for the first time. The tool put the photo back and answered `not_taken`. Steps 3 to 9 were not run.

**What it is.** The first guess, that Lightroom drops the first write to such a raw, is wrong: 16 of 16 writes on 8 new raws held, in four ways of writing [handle: DEVELOP-309\probe1\result-my2bklfx.json]. Then a new raw was opened in Develop and Exposure 1 written after a pause [handle: DEVELOP-309\probe1\race-my2bnyek.json, script fresh-race.mjs beside it]:

| Written | Photos | Held 4 s later |
|---|---|---|
| before Temperature was there (pause 0 or 0.5 s) | 4 | 0; on 3 of them it had first read back as written |
| once Temperature was there (pause 1 or 3 s) | 4 | 4 |
| not left open in Develop (a render first, then lr_set_develop_settings) | 4 | 4 |

So Lightroom works the raw out about 1 to 1.7 s after it opens in Develop and puts its own values over a write made meanwhile [inference from the table].

**The fix.** The plugin waits, before a write or a snapshot on a raw shown in Develop, until Temperature is there; after 8 s it writes nothing and says so (Develop.lua `stillLoading`). A put-back waits but is never refused. The setting names come from the engine in hello. The probe has a new step for exactly this case.

**Run 2, 2026-12-24 18:07 local, build 7812f92, with the fix: WORKED, 10 of 10 steps YES, put back YES.** Run by Claude Code the same way [handle: DEVELOP-309\probe2\probe-7812f92.json].

- The wait did it: the plugin logged waits of 769 to 1384 ms, once per new raw [handle: DEVELOP-309\probe2\waits.txt]. The test that lost 4 of 4 kept 8 of 8 (pause 0 and 0.5 s, four photos each) [handle: DEVELOP-309\probe2\race2-my2crf55.json].
- An edit session on such a raw took its step and was reverted. Lens Blur at 90 changed the picture and went off again. One Point Color swatch was added and cleared.
- One call made a Sky mask on two raws in 6.9 s, and both skies went darker. Water on a photo without water answered `nothing_found` and left the photo's one mask.
- Temperature's range is 1500 to 50000 in Lightroom, 2000 to 50000 in our map.
- Not covered: the parts only the full check has (spots, each bokeh shape, hiding one mask part).

### Run 3, 2026-12-24 18:51 local, build d356b32: FAILED, 1 of 21 lines NO, put back YES

Run by Claude Code, not by Jim [stated: Jim, 2026-12-24, relayed by the session "Upstream 2026-12 handover": "Yes, have the session run the full check."]. Claude Code drove Lightroom by computer use, made the two Heal clicks and typed the `y`; none of it is Jim's observation. LrC 16.1, plugin 1.10.0, the throwaway catalog [handle: DEVELOP-309\run3\check-d356b32.json].

**The one NO:** "lr_set_lens_blur on, with every slider and a focus range" ended with `export_preview: no response within 60000 ms`. Lightroom had opened its window "AI Updates Recommended" ("Following photos have AI settings that we recommend updating to render correctly") and the export waited for a click [Claude Code's screenshot of the window; not kept in the repo].

**What it is: a product bug.** One new photo for each way of setting Lens Blur, then a render [handle: DEVELOP-309\run3\blur-render-log.txt gives the times; the window named the photos]:

| Set | Render |
|---|---|
| on, amount | done in 2.6 s |
| on, amount, Cat Eye, Boost | done in 2.6 s |
| on, amount, focus range 0-20 | the window |
| all of them (2 photos) | the window, both |
| all, then the AI update, rendered at once | the window; the range was Lightroom's own again (0-28) |
| all, then 10 s of waiting | the window |

- A focus range written through `LrDevelopController` left `FocalRangeSource` at 1. The same range dragged by hand in the panel stored 3, and that photo rendered in 2.1 s [observed by Claude Code in the settings read back].
- Writing 0, 2 or 3 alone did not help (3 photos) [handle for 3: DEVELOP-309\run3\blur-source3.txt]. The other difference from the hand-dragged photo was `DepthMapInfo.BaseLayeredDepthInputDigest`: the depth layer was still the one for the old range [inference: what the digest stands for].
- 3 and then Lightroom's AI update: the range stayed, a new layer came after 3.2 and 5.0 s, and the photos rendered in about 2 s (5 of 5).
- A later change of the amount needs no update; a new range does.

Upstream writes the range the same way and has no AI update after it [handle: Automaat/lightroom-mcp main, plugin\LightroomMCP.lrplugin\HandlerLensBlur.lua, "LensBlurFocalRange", read 2026-12-24]; whether it meets the window is [unverified].

**The fix** (PR 317, engine only): after a focus range, `lr_set_lens_blur` marks it as set by hand, runs the AI update and waits up to 15 s for the new layer. On new photos the call that failed rendered in 2.6 s, and a range stored with Lens Blur off rendered off and on [handle: DEVELOP-309\run3\blur-fixed.json]. A range equal to Lightroom's own makes no new layer: the tool waits the 15 s, says so in `note`, and the photo renders. The AI update also recomputes the photo's other AI edits that are out of date; the tool's description says so.

### Run 4, 2026-12-24 19:24 local, build f9e6061, with the fix: WORKED, 16 of 16 steps YES, put back YES

Run by Claude Code the same way, with `--skip spots`: the spots steps passed in run 3 and the fix changes no file they use. The plugin's files are the same as in run 3 [handle: DEVELOP-309\run4\check-f9e6061.json].

## Numbers

| Field | Value | Source |
|---|---|---|
| Steps YES | run 1: 5 of 16, of which 4 tested something; run 3: 19 of 20 and the answer y; run 4: 16 of 16 without spots | `steps` |
| `UprightFourSegments_1` to `_3` read back | as written (run 1) | step "four guides", `keys` |
| Lean of the four lines before and after | 7.47, -7.47, 2.39, -1.91 to 0.03, 0.01, -0.02, -0.01 degrees (run 1) | step "four guides", `start`, `now` |
| Which end of the focus range is near | 0: with 0-20 sharp, the grass in front kept 91 % of its detail, the hills 16 % (run 4). The panel's scale reads Near at the left | step "lr_set_lens_blur on", `detail_kept_pct` |
| What each bokeh shape stores | BokehShape / ShapeDetail / Aspect / Rotation / SphericalAberration: Circle 0/0/0/0/0, SoapBubble 0/0/0/0/80, Blade 0/1/0/50/0, Ring 1/3/0/0/25, Anamorphic 0/0/-100/0/0 (run 3) | step "each bokeh shape" |
| Slider ranges that differ from ours | raw temperature 1500-50000 (ours 2000-50000); JPEG temperature -150 to 100 (ours -100 to 100) (runs 3 and 4) | step "lr_get_develop_range", `differ` |
| A hidden part, brightness of the hole | 84.3 with the part, 5.4 hidden, 84.3 shown again (runs 3 and 4) | step "hides one part" |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Suggested by Claude Code: **go**. By the go rule, every step is YES and put back is YES, over runs 3 and 4 together. The verdict is Jim's.

## Consequences / open questions

- Not tried in Lightroom: a focus range on a photo that also has AI masks or other AI edits out of date; Lens Blur with a brushed depth map; what the pre-run findings list as not covered.
- The window can come up for any photo whose AI edits are out of date, whoever made them: then `export_preview` waits for a click. This change does not cover that.
