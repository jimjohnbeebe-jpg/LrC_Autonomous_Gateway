---
report: REVIEW-309
phase: "11"
status: observed
authored_by: "Claude Code (Opus 5.6): purpose, harness, pre-run findings, steps, 2026-12-24; run 1, 2026-12-25. Observed (Jim): nothing, the check asks nothing."
date: 2026-12-25
---

# Culling, comparing, batch review and delivery (issue #309 group 3)

## Purpose

The tools of issue #309 group 3, built against Automaat/lightroom-mcp `c1cda03` (v0.32.0): `lr_find_duplicates`, `keepers` on `lr_get_contact_sheet`, `lr_suggest_corrections`, `lr_compare_edits`, `items`, `dry_run` and `proposal_id` on `lr_set_develop_settings`, `lr_list_export_presets`, `lr_get_publish_status` and `ignore_extension` on `lr_search_photos`. The question: does Lightroom do and read back what each tool says it did, and does `lr_compare_edits` leave nothing behind?

**Go rule** (PHASES.md has none for an issue check; proposed [inference]): **go** when the check says WORKED, that is every step YES and put back YES. **No-go** for the tool whose step says NO, until it is fixed or taken out.

## Harness

`npm run review:check` (`engine\src\devtools\review-check-cli.ts`; its steps in `review-check.ts`; the drawn lines and their measuring from `develop-panels-chart.ts`; `call`, `step` and `verdict` from `library-check.ts`). It calls the engine's tools by name with their own argument schemas and asks nothing. Results and renders go to `%TEMP%\LrC-AVG\review-check\run-<time>\`.

What it does, in order:

1. Refuses another build than `--build` names, a catalog that `npm run catalog:throwaway` did not mark (unless `-- --i-know`), and a plugin that does not send the capture time.
2. Imports `fixtures\20260906-_OZ80005.NEF` twice (hills, twin), `fixtures\20260907-_OZ80093.NEF` (rocks) and two JPEGs it draws, without a capture time: a sky with three dark spots over a horizon that falls 2 degrees, and two walls that lean 7.5 degrees.
3. **Duplicates:** hills and twin in one group, the rocks alone, the drawn JPEG refused for want of a capture time; a contact sheet with one keeper marked.
4. **Corrections:** the three spots and the angle found in Lightroom's export; the crop it proposes applied with `lr_crop` in a session, the horizon then level within 0.3 degrees; the guides it proposes applied with `lr_set_upright_guides`, both walls then within 0.6 degrees of straight.
5. **Comparing:** a virtual copy found by its copy name right after it was made (what the clean-up relies on after an unanswered copy); two variants and a reference compared, then the same photos in the catalog as before, no snapshot added to the photo, its exposure and the selection as before; the same on a virtual copy with an edit of its own.
6. **Batch review:** a dry run on three photos writes nothing; one is changed; the approval writes the other two and skips it; a second use is refused.
7. **Delivery:** the export presets listed and one photo exported with the first usable one; the publish services, their collections and the first collection's photos read; a raw found by its JPEG name.
8. Puts back: removes every photo and virtual copy whose file name starts with this run's prefix from the catalog, and deletes their folder. The renders and results stay.

## Pre-run findings (Claude Code)

- The steps were not run against Lightroom. Tested without it: the drawn spots, horizon and walls are found by the engine; no step can pass when every tool fails; against the simulated Lightroom no argument is refused, and the corrections found are handed to `lr_crop` and `lr_set_upright_guides` [handle: `node ../node_modules/vitest/vitest.mjs run tests/review-check.test.ts` in `engine\`, 2026-12-24, 3 passed].
- `lr_compare_edits` first wrote its variants with `set_develop_settings`, which takes a snapshot, and a snapshot taken on a copy stays on the master once the copy is removed [handle: `docs\reports\phase11\DEVELOP-PARITY.md`, run 4]. It now writes with `apply_settings`, which takes none; step 5 checks it.
- On this PC's own preset folder 11 presets are read and 3 are usable for `lr_export_photos` [handle: `count: 11`, `usable: 3` from `lr_list_export_presets` on 2026-12-24, read while that test still used this PC's folder].
- Before this check, all behaviour of these tools in Lightroom is [unverified].
- Expected as information, not as a pass or fail: whether a copy of a virtual copy takes that copy's edit or its master's (`compared` or `COPY_DIFFERS`), and how long the search by copy name takes.
- Not covered: whether 5 seconds and 10 bits suit real bursts, and how often real photos are taken for dust; Jim's use on his own photos tells that. Also a cancel in the middle, a published collection with photos (unless the catalog has one), presets stored with the catalog, other Lightroom releases.

## Steps for Jim

1. Quit Claude Desktop (tray icon > Quit). Use a separate PowerShell 7 window, not the terminal inside Claude.
2. In Lightroom Classic: File > Open Catalog, `D:\LrC-AVG-Checks-16\LrC-AVG-Checks-16.lrcat`. Lightroom restarts, which also loads the new plugin.
3. In PowerShell:
   ```powershell
   Set-Location D:\Developer\LrC_Autonomous_Gateway
   npm run review:check -- --build <commit>
   ```
4. Do not click in Lightroom until the window says "Review check: WORKED" (or FAILED).
5. In Lightroom: File > Open Recent, your normal catalog. Start Claude Desktop again and say "done".

### If something goes wrong

- If it says "older LrC-AVG plugin": File > Plug-in Manager, LrC-AVG, Reload Plug-in, then step 3 again.
- If it says "is not marked as a throwaway catalog": do step 2 again, then step 3.
- If Lightroom asks whether to remove the photos: click Remove.
- If it says "put back: NO": do what the line under it says.

## Observed (Jim)

### Run 1, 2026-12-25 07:58 local, build d9e1c23: WORKED, 12 of 12 steps YES, put back YES

Run by Claude Code, not by Jim [stated: Jim, 2026-12-25, "Run it now"]. Claude Code opened the throwaway catalog by computer use and reopened Jim's catalog afterwards; none of it is Jim's observation. LrC 16.1, plugin and engine 1.10.0 [handle: REVIEW-309\run1\review_check.json]. Claude Desktop stayed open; its engine was not connected to Lightroom (no connection on ports 8765 and 8766).

- The two identical frames came back as one group with no suggested keeper, reason `tie`: right, since they are the same file.
- The build has the fixes of the PR #321 review: the approval went through `set_approved_settings`, which reads the settings inside the write gate, and wrote two photos.

## Numbers

| Field | Value | Source (step) |
|---|---|---|
| Steps YES | 12 of 12 | `lines` |
| Dust spots found | 3 of 3, confidence 0.64 to 0.72 | "finds the dust and the horizon" |
| Horizon found | 2 degrees, as drawn; 0.00 after `lr_crop` | the same; after: the step says only that no tilt of 0.25 degrees or more was found, so the edge was also fitted in the saved render `scene-levelled.jpg` with sharp by Claude Code, 2026-12-25 (row 533 at both ends) |
| Lean of the two walls | 7.48 and -7.48 degrees before, 0.10 and 0.11 after | "straighten the leaning lines" |
| Mean brightness, photo / +1 EV / -1 EV | 106.2 / 156.5 / 63.4 | "two variants and a reference" |
| Search for a just-made copy by its name | 3.0 s, found | "found by its copy name", `ms` |
| Writing one approved photo | 8.0 s (7964 and 7960 ms) | "dry run, then what was approved" |
| Export presets listed / usable | 11 / 3 | "lr_list_export_presets" |
| Publish services in the catalog | 0 | "lr_get_publish_status" |

## Verdict

**Go** [stated: Jim, 2026-12-29, "A" to "go for all" of the reports whose runs worked; [`SESSION-2026-12-29.md`](SESSION-2026-12-29.md), decision 10.3].

Suggested by Claude Code: **go**. By the go rule, every step is YES and put back is YES. The verdict is Jim's.

## Consequences / open questions

- `lr_get_publish_status` was tried only in a catalog without publish services: collections, photos and their status are [unverified].
- The two refusals added after the review were tested without Lightroom only: an edit that lands between the engine's check and the write, and an approval in another catalog [handle: `plugin\spec\DevelopTools_spec.lua`, `engine\tests\develop-review.test.ts`]. In the run, the changed photo was skipped by the engine's own check, before the plugin's.
- An approved batch takes about 8 s a photo, so a call does about four and hands back the rest with a new proposal id [inference: `CALL_BUDGET_MS` 30 s, `engine\src\library\files.ts:42`].
- The dust, horizon and walls were drawn. How often real photos are taken for dust, and whether 5 seconds and 10 bits suit real bursts, only use on real photos tells.
- The README and the tools' own texts no longer say "not yet tried in Lightroom", but for published photos.
