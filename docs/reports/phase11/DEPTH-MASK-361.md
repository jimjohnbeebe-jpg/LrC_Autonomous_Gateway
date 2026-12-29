---
report: DEPTH-MASK-361
phase: "11"
status: "automatic check WORKED on 2026-12-28; Jim's part and verdict open"
authored_by: "Claude (project thread \"Build parity masks and AI tools\"), 2026-12-28: purpose, harness, pre-run findings"
date: 2026-12-28
---

# Depth range masks on Lightroom 16 (issue #361)

## Purpose

Is a depth range refused, with the masks put back, on a photo without a depth map a mask can use, and does one work on a photo that carries its own depth?

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step of the check is as expected. The depth range on a photo with its own depth stays [unverified] until Jim's row is done.

## Harness

`npm run depthmask:check -- --fixtures <folder>` (`engine\src\devtools\depthmask-check-cli.ts`, on `photo-check.ts`). Lightroom Classic 16.0 or later, open on a catalog marked by `catalog:throwaway`, Claude Desktop quit. It imports a copy of one raw, leaves it in the catalog and asks nothing. Steps:

1. A session with one linear mask.
2. A depth range over the near part, then one over the far part: each is refused with DEPTH_MAP_MISSING and the mask table is as before.
3. The next mask is pass 2, so the refusals used none; the session is reverted and no mask is left.

Results: `%TEMP%\LrC-AVG\depthmask-check\<time>\result.json`.

## Pre-run findings (Claude)

- No way was found for a script to give an ordinary raw a depth map that a mask uses. Tried on one landscape raw: writing the mask and calling `updateAISettings`; `createNewMask`; Lens Blur first; Lens Blur first with the photo open in Develop. Lens Blur makes a depth map, but a depth range still selected nothing, near or far. With the photo open in Develop, Lightroom filled in the mask's depth sample although the mask was empty, so that field proves nothing [reported by the unattended probe P1 on Lightroom 16.1, 2026-12-28: docs/reports/phase11/PARITY-PROBES.md, PR #442].
- So the engine looks at the picture. When a new depth range changed nothing, the same mask is tried over every distance at -4 EV, then at +4 EV, since a black photo gets no darker; when neither changes anything, the masks are put back. Without a depth map this costs two renders and three History steps more. If a write or render fails during the try, the masks go back too, unless they are no longer the ones the engine wrote; if they cannot go back, the error says so and names the History step [handle: `engine\tests\session-mask-kinds.test.ts`].
- Whether 0 is the nearest on a photo with its own depth is [upstream claim: Automaat PR #334]; confirmed on one photo, see "Observed".

## Steps for Jim

1. Import one phone portrait taken in Portrait mode (HEIC) into the checks catalog and select it.
2. In Claude, type: "Darken the far part of this photo by one stop with a depth mask."
3. Look at the photo: is the background darker and the person as before, y or n.

## Observed

2026-12-28, Lightroom 16.1: **WORKED** for what a script can see on a photo without a depth map of its own, which is the refusal [reported by the parity run's session on Jim's PC]. The depth map Lightroom generates cannot be used. Near, middle and far on a photo that carries depth (`depth-mask` of `npm run parity:session`) followed in Jim's session.

2026-12-29, Lightroom 16.1, 1ba7527, an iPhone HEIC with its own depth (`run-2026-12-29T03-57-59-830Z`) [reported by the parity lead thread]: **WORKED**. The near, the middle and the far part were each made brighter in the right place [stated: Jim, y three times]. So 0 is the nearest.

## Numbers

None taken.

## Verdict

Jim's.

## Consequences / open questions

- "Depth light" (near, middle and far in one request) is not built: without a usable depth map it would work on phone portraits only. The refusal names the masks that separate near from far on every photo.
