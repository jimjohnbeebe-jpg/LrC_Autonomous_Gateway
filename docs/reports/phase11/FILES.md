---
report: FILES
phase: "11"
status: template
authored_by: "Claude (project thread \"Build parity file and export features\", Opus 5.6): purpose, harness, pre-run findings, 2026-12-28."
date: 2026-12-28
---

# File features of the parity run (#346, #423, #367)

## Purpose

1. #346: does the export record name the photo, the file, its pixel size and its bytes for every photo asked for, in a real export?
2. #423: when an original overwrites an older raw, can the older `.acr` still attach to it? Does Lightroom write an `.acr` with every original, or only with one that has masks?
3. #367: does a client's list find a photo by the name of a renamed export, and is the collection made only after the yes, with exactly the photos shown?

PHASES.md has no rule for an issue check; proposed [inference]: **go** when the run says WORKED.

## Harness

`npm run files:check -- --fixtures <folder>` (`engine\src\devtools\files-check.ts`, `files-check-cli.ts`); `--only 346,367` runs some of the parts. It asks nothing. It needs Lightroom open on a catalog marked by `npm run catalog:throwaway`, this build's plugin loaded and Claude Desktop quit. It imports copies of two fixture raws, takes them out of the catalog again and deletes them. Results: `%TEMP%\LrC-AVG\files-check\<time>\files_check.json`; the records it writes are in `records\` beside it, not in Documents.

| Step | Expected |
|---|---|
| #346: two photos and a uuid that does not exist, JPEG, long edge 800 | a row for each, in order; the made-up one failed; 800 px; the bytes of the file; the open catalog named; only pictures in the export folder |
| #346: the same export again with `skip` | a second record, the first unchanged, both photos skipped |
| #346: originals, time up after the first photo, then continued | one `run_id`, parts 1 and 2, the sidecars as rows |
| #423: an original with masks, and one without, over an older `.NEF`, `.xmp` and `.acr` | no file named `.acr` holds the older text: it was overwritten by Lightroom's own, or is `.acr.old` and named in the answer |
| #367: a message with the names of two exports, one of them renamed "-2", and one that does not exist | two matched through the record, one missing, no collection yet; after the yes a collection of exactly the two; the proposal works once; the collection is deleted again |

## Pre-run findings

- The steps ran to their end against a made-up Lightroom, both with an `.acr` for every original and with one only for the photo with masks [handle: `engine\tests\files-check.test.ts`]. That shows the harness runs, not what Lightroom does.
- Placement, record and refusals are tested without Lightroom [handle: `engine\tests\export-record.test.ts`, `engine\tests\old-sidecars.test.ts`, `engine\tests\client-favorites.test.ts`].

## Observed

Not run in Lightroom yet.

## Numbers

## Verdict

## Consequences / open questions

- An older `.xmp` beside a new raw for which Lightroom wrote none is left and named in the answer; #423's decision is about the `.acr`. Whether Lightroom ever writes an original raw without its `.xmp` is [unverified].
