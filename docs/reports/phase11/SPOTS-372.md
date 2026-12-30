---
report: SPOTS-372
phase: "11"
status: template
authored_by: "Claude (project thread \"Build parity masks and AI tools\"), 2026-12-28: purpose, harness, pre-run findings"
date: 2026-12-28
---

# Remove spots moved, given another type, and their results compared (issue #372)

## Purpose

Does `lr_spots` in Lightroom bring a spot to a place asked for, with its source or without, does it change the type, and does `lr_spot_variations` show every generated result and keep the one picked?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected and Jim answers y to the three questions. If only the variations fail, `lr_spots` ships and `lr_spot_variations` is taken out.

## Harness

- `npm run parity:auto`, check `spots` (`engine\src\devtools\parity\auto\spots.ts`): writes a recorded Heal spot into a photo of its own, moves it twice and changes its type three times. Skipped when Lightroom does not take a spot as a setting.
- `npm run parity:auto`, check `spots-generative-372`: Lightroom makes a spot with generative AI, up to six times, and each of move, clone, heal, a move with the source and remove is tried on a new one and recorded; then move, clone and heal after "remove". **It uses Adobe's server.** The picture is drawn by the check, a gradient with a dark dot, so no photo is sent. Skipped without the internet or with generative AI off.
- `npm run parity:session`, check `spot-variations` (`parity\session\spot-variations.ts`): Jim paints one spot with generative AI; the sheet, a pick, then the moves and types on that spot. It needs the internet and generative AI allowed in Lightroom's Preferences.

## Pre-run findings (Claude)

- The SDK reference does not say how far one unit of `moveSelectedSpot` goes (issue #372, "Open question"). The tool does not need to know: it moves a unit each way, reads where the spot is, and works out the rest [handle: `engine\tests\spots.test.ts` "brings a spot to a place without knowing the unit", and on a turned photo "takes the source along"].
- `moveSelectedSpot` takes "left" or "right" and "up" or "down" [community] [handle: https://github.com/kevinkiklee/adobe-plugin-skills/blob/main/lrc-sdk.md].
- A generated spot is told by `fill_method` "firefly", and holds two `pm_patch_variations` beside its own [handle: `docs\reports\phase8\S10\census\s10__DSC0103.NEF__C3006593.json`]. That stepping to another one changes these fields is [inference]; if it does not, the sheet answers `no_variations` and changes nothing.
- Whether a type change of a spot without generative AI stores another `fill_method` is [unverified].

## Steps for Jim

The session script shows them one at a time.

## Observed

**Run 1**, 2026-12-28, Lightroom 16.1 [reported by the parity lead thread from `run-2026-12-28T16-32-29-588Z`]: four of five steps passed; the spot moved alone and all three types were taken. The spot with its source failed: "it stays where it was", and the photo was put back. So `moveSelectedSpot` with its last argument true does not move the spot; that it moves the source alone is an [inference]. The tool now brings the source to its place with calls of its own, then the spot, and an answer that fails says where both went (`tried`).

**Run 2**, 2026-12-28, Lightroom 16.1, 980bd7d (batch 3, PR #464) [reported by the parity lead thread from `run-2026-12-28T18-04-09-247Z`]: WORKED, all steps. A spot moved alone from 0.1364, 0.1068 to 0.3497, 0.2995 and its source stayed at 0.141, 0.0984; moved together, the source goes the same distance.

**Run 3**, Jim's session, 2026-12-29, Lightroom 16.1, 1ba7527, probe `p11-spot-unit` (`run-2026-12-29T03-24-33-672Z`) [reported by the parity lead thread]: one unit of `moveSelectedSpot` is 1/2088 of the photo's width and about 1/1393 of its height, and the source stays when the spot moves. The tool measures the unit on each photo, so nothing about it had to change.

**Run 4**, Jim's second session, 2026-12-30, Lightroom 16.1, build 14d6a6cf [answers stated: Jim; figures reported by the parity lead thread], check `spot-variations`:

- **The variations WORKED.** One picture showed the results A to D of a rock painted out with generative AI, B was picked, 17.7 s. Jim answered y three times: the rock was gone, the results differed, and the photo then showed B.
- **On this spot Lightroom took only "remove".** Moving it, clone and heal were not taken, and the photo was put back each time. Moving it with its source was refused, as such a spot stores none. "remove" was applied, and the generated content was gone after it.
- Not tried then: move, clone and heal after "remove".

Whether that holds for every such spot: run 6 says no.

**Run 5**, 2026-12-30, Lightroom 16.1, main df4497e with 71ffae8 [reported by the parity lead thread], check `session-2-372-373`: 4 of 9 steps FAILED, because of the check. It wrote a generative spot that Lightroom had stored on another photo. Lightroom took it and listed it as "firefly", but then treated it as an ordinary spot: clone, heal and a move with its source were applied, and the generative fill was gone after the clone. That a spot without its generated picture counts as an ordinary one is an [inference]. The plain move was skipped, as the spot was listed at 0.1723, 0.3711 and a moment later at 0.173, 0.355. What came after "remove" says nothing about a generative spot, since it was none by then.

**Run 6**, 2026-12-30, Lightroom 16.1, 7c7d35d8 [reported by the parity lead thread], check `spots-generative-372`, in which Lightroom makes a new spot with generative AI before each try, on a drawn picture; 549 s. 3 of 8 steps FAILED, as Lightroom took what the check expected it to refuse. The dot was gone: 34/33/29 before, 169/181/193 after, the sky beside it 172/182/192.

| On the generative spot | Lightroom |
|---|---|
| move | applied, from 0.1723, 0.3711 to 0.3498, 0.3004, still "firefly" |
| clone, heal | both applied, the generated content gone |
| move with its source | refused by the tool, as such a spot stores no source; nothing changed |
| remove | applied, the generated content gone |
| after remove: move, clone, heal | all applied; after the move the type is still `heal_patchmatch` |

So there is no rule that Lightroom refuses these on a generative spot. In run 4 the spot was painted by hand on a real photo and one of four results had been picked; which of these made the difference is not known. Not checked: what the moved spot looks like at its new place, and whether undo or the snapshot brings lost generated content back.

What follows from it [handle: `engine\tests\spots.test.ts` "says that generative AI may be why", "says that the generated content is gone"]: a change that was not taken says that generative AI may be why, and states no rule. After clone, heal or an ordinary remove the answer says that the generated content is gone (`content_lost`). The check records what Lightroom does, and fails only when the answer and the spot disagree. These changes have not run in Lightroom [unverified].

## Numbers

Runs 2 to 6 above.

## Verdict

Jim's.

## Consequences / open questions

- Why Lightroom took a move, clone and heal on one generative spot and not on another.
- No SDK call adds a spot, so a new one is still painted by hand.
