---
report: RESET-BRUSH
phase: "11"
status: done, Jim's look pending
authored_by: "Claude (project thread \"Test and release version 1.11.0\"): purpose, harness, findings from the logs. Observed: as reported by the PC session that ran the checks."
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

## The brush fix

A mask that is drawn (brush, oval, gradient) on a photo whose lens correction is on is now placed with that correction in mind. Its size is not to be had from Lightroom, so the first such mask on a photo measures it: 24 small dabs in one History step "AVG <id> lens check", one render, and "… lens check removed". A lens model is fitted to the shifts (`params\lens-warp.ts`) and used for that photo until its lens, Transform or crop settings change or the engine stops (`session\lens-check.ts`). Dabs that cannot be read, or an Upright or Transform change, leave the mask uncorrected with a warning. Tests against the simulator: `engine\tests\session-lens-check.test.ts`, `params-lens-warp.test.ts`; in Lightroom: "Observed".

## Observed

**Brush fault, build c6c0e47, Lightroom 16.1, 2027-01-01, 20260906-_OZ80005 at 1469 x 979** [reported by the PC session from `edit_check.json`]: with the lens profile off every dab was 0.0 to 0.3 px from its place. With it on, the brush, the oval and the gradient were all 15 to 21 px off, outward from the middle of the picture: 1.36 % of the width at the left and right, 1.88 % of the height at the top and bottom, 0.9 % in the corners, with a crop too.

The second photo, Jim's own Tamron shot, gave the same: 0.2 to 0.4 px off without the profile, 15 to 22 px with it, outward from the middle. Both photos use the profile built into the raw file; one from Adobe's list is not tested.

**Brush fixed, build 13cb275, 2027-01-01** [reported by the PC session from `edit_check.json`]: `mask-lens` WORKED on both photos. Largest distance from the place asked for, in px of 1469:

| Photo | Lens profile | Dabs | Oval | Gradient |
|---|---|---|---|---|
| 20260906-_OZ80005 | off | 0.3 | 0.1 | 5.6 |
| 20260906-_OZ80005 | on | 0.7 | 1.2 | 5.6 |
| Tamron | off | 0.4 | 0.2 | 5.6 |
| Tamron | on | 1.0 | 0.9 | 6.6 |

Each with and without a crop. The gradient reads alike with the profile off, so its 5 px are the check's way of measuring it [inference]; its limit is 0.8 % for that reason. The first drawn mask took 3.0 to 4.1 s and the next ones 1.4 to 1.9 s, so the measurement costs about 2 s, once per photo and crop.

Two ovals each on two more photos, drawn by hand-written calls: 0.7 and about 2 px off on a very dark sunset (mean 18 of 255), 0.3 px on a dark, busy upright photo; the first mask took 6.1 and 4.3 s, the second 2.9 and 2.0 s. No warning, and no lens-check dab left in the mask list [reported by the PC session]. On the sunset `lr_inspect_mask` showed the oval and also a ragged patch over nearly black trees beside it that is not in the mask, with the profile off too: such places are filled in from around them (`metrics/mask-matte.ts`). Its answer now warns of that (`unsure_note`, seen on build f454249: 13.4 % of the photo). The share and the box in `shape` still count the patch: 1.96 % against about 0.8 % for the oval alone.

**Reset fault, same build as the brush fault.** The check's 9 cases all reset in about 2 s. On copies of the photo of 2026-12-31 (10 masks and a crop) [reported by the PC session]:

| Copy | Reset | Time from the switch to Develop to the answer |
|---|---|---|
| new, reset 6 s later from the Library (3 of 3 tries) | never happened: all 10 masks still there 10 s later | 5.7 s |
| new, open in Develop for about 7 s first | worked | no switch |
| new, with 2 of the masks, from the Library | worked | 3.3 s |
| shown in Develop for about 3 s, then reset from the Library | worked | 2.5 s |

So Lightroom drops a Reset called before Develop has loaded a heavy photo [inference]. The plugin now calls it again when nothing changed within 2.5 s, three times at most (`DevelopTools.lua` `RESET_TRIES`; `plugin\spec\DevelopTools_spec.lua`).

**Reset fixed, build 13cb275, 2027-01-01** [reported by the PC session]: 3 of 3 new copies of the same photo with its 10 masks and crop were reset from the Library, in 4.6 to 4.8 s; each time the log shows that try 1 changed nothing and try 2 worked. A photo at its defaults was answered `unchanged` after 11.7 s; with two tries, not three, it took 6.4 s on build f454249. Auto Tone on such a copy was not dropped (one try).

## A virtual copy with nothing selected

Found on the way, build 13cb275 [reported by the PC session from the plugin's log, 2027-01-01]: with nothing selected in Lightroom, `copy_photo` failed 7 of 7 times over 67 s, each 12 to 20 ms after the command, with `createVirtualCopies: ?:0: attempt to index a boolean value`. The photo had been selected and read back just before, so the error comes from Lightroom's own call [inference]. Once `lr_show_photos` had selected the photo, and some 4 s had passed, the copy worked. The plugin now tries that one failure again after 1 and 3 s (`Catalog.lua` `COPY_WAITS`; `plugin\spec\Catalog_spec.lua`), and `lr_create_virtual_copies` lists a copy that was not made under `failed`. On build f454249 it worked 2 of 2 times from the same start, the second try each time, in 2.2 and 2.4 s [reported by the PC session, 2027-01-01].

## The last tries, build 0263e1f, 2027-01-01

[reported by the PC session from `%TEMP%\LrC-AVG\edit-check\mask-lens-2027-01-01T22-31-22-494Z`, `mask-lens-2027-01-01T22-37-35-961Z`, `reset-2027-01-01T22-29-27-396Z` and `D:\LrC-AVG-Checks-16\qa\r2\pr502.out`]

- `mask-lens` WORKED on both photos: with the profile on, dabs at most 1.0 px off on a picture 1469 px wide, the oval 1.2, the gradient 6.6.
- A straight brush line over 80 % of the picture with the profile on, given with 2 or with 4 points, lay at most 0.2 px beside its place at five points.
- A radial mask made before the first lens check of its photo was stored the same after it. A mask made while the check runs was not tried in Lightroom [unverified there].
- Copies with nothing selected: 2 of 2, each on the second try after 1 s.
- `reset` WORKED, 9 of 9 cases.
- Point Color with hue and luminance -0.025 and saturation 0.124 was stored as -0.02, -0.02 and 0.12, on a photo; hue -0.025 in a mask as -0.02.

## Verdict

Both faults are fixed in Lightroom 16.1 by the checks above. Jim's own look at it: (blank)
