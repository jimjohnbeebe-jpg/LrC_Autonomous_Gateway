---
report: FILES
phase: "11"
status: "automatic check WORKED on 2026-12-28; Jim's part and verdict open"
authored_by: "Claude (project thread \"Build parity file and export features\", Opus 5.6): purpose, harness, pre-run findings, 2026-12-28."
date: 2026-12-28
---

# File features of the parity run (#346, #423, #367, #282, #399, #405)

> **2026-12-31: looking through a card before an import (#405, `lr_browse_files`) was removed before its first release** [stated: Jim, 2026-12-31, decision card "How should LrC-AVG show the photos on a card?": "Drop the feature"]. What this report says about it is history. The part #405 of `files:check` now covers only the import of chosen photos (`files` of `lr_import_photos`), which stays.

## Purpose

1. #346: does the export record name the photo, the file, its pixel size and its bytes for every photo asked for, in a real export?
2. #423: when an original overwrites an older raw, can the older `.acr` still attach to it? Does Lightroom write an `.acr` with every original, or only with one that has masks?
3. #367: does a client's list find a photo by the name of a renamed export, and is the collection made only after the yes, with exactly the photos shown?
4. #282: does `lr_export_photos` give real JPEG XL and AVIF files, do quality, lossless and bit depth change them, and is an AVIF the size asked for?
5. #399: do virtual copies exported as originals each give a raw with their own settings, are a raw and its sidecars renamed, skipped and overwritten together, and does the photo's own sidecar in the catalog's folder stay as it was?
6. #405: does `lr_browse_files` show a real raw upright and large enough to judge focus without asking Lightroom for anything, does an unreadable raw fail alone, is only the chosen photo imported, and how long do 500 files take?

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
| #282: JPEG XL at quality 30 and 95, without loss, and at 95 with 8 bits; long edge 1600 | four files that are JPEG XL by their first bytes; 95 larger than 30, without loss larger still, 8 bits another size than 16 |
| #282: AVIF at quality 30 and 95 | two files that are AVIF by their first bytes; 95 larger than 30; 1600 px in the record |
| #399: a raw with masks and two virtual copies at +1.00 and -1.50 EV as originals; again with `skip`; the second copy alone with `overwrite` | three raws, each with an `.xmp` and `.acr` of its own name and its own exposure in the `.xmp`; the answer gives `copy_name`; `skip` changes no file; `overwrite` replaces raw and `.xmp` together; the catalog's raw, `.xmp` and `.acr` have the same hashes as before |
| #405: a folder with two raws, one `.xmp` and a file that is no raw, looked at through tools whose bridge refuses every call; each raw alone, and a part of it; an import naming one of them; 500 links to the two raws | a sheet of two, the third in `failed`; at least 1600 px; of its four turns the shown one is most like Lightroom's render; the part at scale 1; one photo imported, a missing name refuses the call; every one of 500 shown, with the time |

## Pre-run findings

- The steps ran to their end against a made-up Lightroom, both with an `.acr` for every original and with one only for the photo with masks [handle: `engine\tests\files-check.test.ts`]. That shows the harness runs, not what Lightroom does.
- Placement, record and refusals are tested without Lightroom [handle: `engine\tests\export-record.test.ts`, `engine\tests\old-sidecars.test.ts`, `engine\tests\client-favorites.test.ts`].
- #282: probe P4, run by the lead session in Lightroom 16.1 on 2026-12-28, wrote real files for `LR_format` "JXL" and "AVIF": JPEG XL 100 KB at quality 0.3 and 631 KB at 0.95, AVIF 112 KB and 687 KB, 6.2 MB with `LR_jxl_losslessQuality`; `LR_jpeg_quality` did nothing to either [handle: `docs\reports\phase11\PARITY-PROBES.md` "P4", added by PR #442].
- #282: the engine reads no JPEG XL (sharp cannot, also P4), so the check stops at its first bytes and size: how the picture looks is for the test session.
- #399: probe P6 saw each of three exported XMPs hold its own exposure in Lightroom 16.1, and an `.acr` with the copy that had a sky mask; the photo had no sidecar of its own, so this check adds that case [handle: `docs\reports\phase11\PARITY-PROBES.md` "P6", added by PR #442].
- #405: the reader is tested on raws the tests build after the published layouts (TIFF tables, RAF, CR3, RW2) [handle: `engine\tests\camera-picture.test.ts`, `browse-files.test.ts`]. Only Nikon raws are in the fixtures, so the other makers stay [unverified] after this check too. The 500 files are links to two raws in memory after the first read: a card reader is slower.
- #405: with Lightroom really closed it is not run; the check's tools have a bridge that refuses, which is what a closed Lightroom gives [inference].

## Observed

2026-12-28, Lightroom 16.1, on the lead session's combined build of batch 1: the parts #346 and #423 **WORKED**, photos put back [reported by that session: `%TEMP%\LrC-AVG\files-check\2026-12-28T15-00-31-247Z\files_check.json` on the PC; the file was not read here].

2026-12-28, Lightroom 16.1, on 980bd7d (pull request #464): the part #405 **WORKED** [reported from the run on Jim's PC by the parity lead thread; `%TEMP%\LrC-AVG\parity\auto\run-2026-12-28T18-03-39-621Z\results.json` was not opened here]. Jim's look at sharpness (`files-405` of `npm run parity:session`) is not run yet.

2026-12-28, Lightroom 16.1, joined batch 2 at 0b75295, one commit before the merged code: the parts #367 (run-2026-12-28T17-04-30-436Z), #282 (run-2026-12-28T17-07-13-486Z) and #399, virtual copies (run-2026-12-28T17-08-00-911Z) **WORKED**. Reported by the parity run's session on Jim's PC; `%TEMP%\LrC-AVG\parity\auto\<run>\results.json` was not opened here.

## Numbers

## Verdict

## Consequences / open questions

- An older `.xmp` beside a new raw for which Lightroom wrote none is left and named in the answer; #423's decision is about the `.acr`. Whether Lightroom ever writes an original raw without its `.xmp` is [unverified].
- #282: what a Lightroom that cannot write one of the two does with its name is [unverified]; the engine refuses any file that is not what was asked for. Whether an AVIF takes a bit depth was not asked, so none is sent. HDR output is not part of it (#360).
- #399: reading, comparing, patching and restoring sidecars are not built (the issue's review leaves the last two out). What an original DNG, TIFF or JPEG of a virtual copy holds is [unverified]: the check uses a raw.
