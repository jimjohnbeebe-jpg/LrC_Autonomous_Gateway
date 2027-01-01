---
report: RESET-BRUSH
phase: "11"
status: harness-ready
authored_by: "Claude (project thread \"Test and release version 1.11.0\"): purpose, harness, findings from the logs. Observed: blank until the two checks ran in Lightroom."
date: 2027-01-01
---

# A Reset that did nothing, and a brush drawn beside its place

## Purpose

Two faults from Jim's free test of build 9fdde6b on 2026-12-31 [stated: Jim's notes]:

1. `lr_reset` did nothing, twice, on a virtual copy made just before, with 10 masks and a crop. Lightroom's own Reset All Settings worked on that copy. Each try left an "AVG pre-reset" snapshot.
2. A brush stroke of `lr_create_mask` landed above its place on a cropped photo with the lens profile on: asked for y 0.0765 and 0.1075, drawn at about 0.056 and 0.098.

Which condition does each need? No cause is fixed before its check has shown the fault.

## What the logs say

Read on Jim's PC from the engine's and the plugin's logs of that evening; the files stay there (photo names), so these are [reported by the PC session, 2027-01-01].

- **Reset.** The plugin answered `unchanged` both times: the call raised nothing and the settings stayed as they were for 5 s. Both times it had switched from the Library to Develop just before. A Reset the next morning worked in 2.4 s on a photo with 3 masks, without such a switch. So the Reset may come before Develop has the photo ready [inference]; that one was also a master and not a copy.
- **Brush.** The seven points, mapped by the build's own code, are right for the crop, which moves y by less than 0.001 there. Nothing in the code takes the lens profile's distortion into account, so the shift may be that [inference].

## Harness

Both need Lightroom 16 with this build's plugin on a catalog marked by `npm run catalog:throwaway`, import a copy of one raw and ask nothing. Results: `%TEMP%\LrC-AVG\edit-check\<check>-<time>\edit_check.json`.

`npm run edit:check -- reset --fixtures <folder>` (`engine\src\devtools\edit-check-reset.ts`): a copy made just before, then the photo itself, each without and with three masks and a crop, each Reset called with the Library open; then once more on a copy already open in Develop. ok when contrast, crop and masks are gone, and a snapshot was added only where something changed.

`npm run edit:check -- mask-lens --fixtures <folder>` (`edit-check-mask-lens.ts`): nine brush dabs over the picture, an oval and a ramp near the top, each measured in `lr_inspect_mask`'s black and white picture, with the lens profile off and on, without and with a crop. ok when each is within 0.005 of its place. The shift of each dab is in the results, so the shape of a distortion shows. Jim's own photo runs the same way: a copy of it named as the check's source, in a folder of its own.

Without Lightroom: `engine\tests\edit-check-reset.test.ts` (the steps on the photo itself; the simulator does not find the copies), `edit-check-mask-lens.test.ts` (the measuring only).

## Fixed from the logs alone

| Seen | Now |
|---|---|
| The log line of a call whose only photo failed said `ok` true | It says false when every photo failed (`tools-develop.ts` `allFailed`) |
| A Reset that changed nothing left its snapshot | The snapshot is deleted again, for a Reset that changed nothing |
| The third slider pass of an edit, its pass 16, was held to a quarter of each limit, as mask and crop passes counted | Only `lr_step` passes count for the decay (`step.ts` `stepNumber`) |
| PRESET_NOT_FOUND, 5 s after the preset was made, did not say why | It names the restart, and `lr_set_iptc` as the way without one |

None of these has run in Lightroom yet [unverified].

## Observed

(blank)

## Verdict

(blank)
