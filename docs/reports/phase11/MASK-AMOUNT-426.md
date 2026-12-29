---
report: MASK-AMOUNT-426
phase: "11"
status: template
authored_by: "Claude (project thread \"Build parity masks and AI tools\"), 2026-12-28: purpose, harness, pre-run findings"
date: 2026-12-28
---

# A mask's Amount and Glow, and mask balance (issue #426)

## Purpose

Do `lr_create_mask` and `lr_edit_mask` set a mask's Amount and Glow in Lightroom, is each read back, do the other masks stay as they were, and does `lr_balance_mask` leave the photo as it found it? It also answers probe P9: how a mask's Glow is stored.

**Go rule** (proposed [inference]; PHASES.md has none for an issue check): **go** when every step is as expected. If Lightroom does not keep Glow, Amount still ships, and `local.glow` is taken out of the tool texts.

## Harness

`npm run maskamount:check -- --fixtures <folder>` (`engine\src\devtools\maskamount-check-cli.ts`, on `photo-check.ts`). Lightroom Classic 16.0 or later, open on a catalog marked by `catalog:throwaway`, Claude Desktop quit. It imports a copy of one raw, leaves it in the catalog and asks nothing. Steps:

1. Two linear gradient masks, A over the top and B over the bottom.
2. A at Amount 0, 50 and 200 %: read back, the render's change inside A compared with 100 %, nothing outside A, B's entry unchanged.
3. `lr_balance_mask` on A: a sheet of four, and the mask table as before.
4. Glow 80 on A: read back, the change inside and outside A. A refusal is also an answer, if it says so and puts the masks back.
5. Glow at 100 and -100, when 4 was kept.
6. The session reverted: no mask is left.
7. A new mask `AVG amount look`, Amount 60, Exposure 1.00 and Glow 35 (when kept), accepted, for the look below.

Results: `%TEMP%\LrC-AVG\maskamount-check\<time>\` (`result.json` and the renders, `balance.jpg` among them).

## Pre-run findings (Claude)

- A mask on 16.1 holds `LocalGlow` 0 [handle: `docs\reports\phase11\SDK16-BASELINE\run2\sdk16_raw-mask.json:271`]. The panel's slider goes from -100 to 100 [stated: Jim, 2026-12-27, `GLOW-348.md`]. That the panel shows 100 x the stored value, as for the other sliders, is [inference]: step 7 leaves a value to compare.
- Amount is stored as `CorrectionAmount`, 1 on 234 of the 236 captured entries and 0.66 on two [handle: a count of `"CorrectionAmount"` in `docs` and `engine\tests`, 2026-12-28]. That it goes up to 200 % is [unverified]; Adobe's masking page does not give the range [handle: https://helpx.adobe.com/lightroom-classic/desktop/process-and-develop-photos/masking.html].
- Tested without Lightroom [handle: `engine\tests\session-mask-amount.test.ts`].

## Steps for Jim

1. In Lightroom, select the newest `AVG1-` photo and press D.
2. Open Masking and click the mask `AVG amount look`.
3. Look at the mask's panel: Amount should show 60, Exposure 1.00 and, in Effects, Glow 35.

## Observed

2026-12-28, Lightroom 16.1: the unattended check WORKED [reported by the parity lead thread].

Jim's session, 2026-12-29, Lightroom 16.1, 1ba7527 [reported by the parity lead thread]: the mask `AVG amount look` shows Amount 60, Exposure 1.00 and Glow 35 [stated: Jim, y]. Probe `p09-mask-glow` (`run-2026-12-29T03-24-33-672Z`): dragging a mask's Glow slider by hand stored `LocalGlow` 0.24088, so Glow is a share of 1 under that name, as the tool writes it.

## Numbers

Not run yet.

## Verdict

Jim's.

## Consequences / open questions

- A look's masks are still made at Amount 100, so a mask at another Amount is left out of a saved look, as before.
