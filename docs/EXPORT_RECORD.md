# The export record

`lr_export_photos` with `record: true` writes one JSON file that says which file came from which photo ([#346](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/346)). The schema is `exportRecordSchema` in `engine/src/library/export-record.ts`.

**Where:** `<Documents>\LrC-AVG\export-records\export-<time>-<run>-part<n>.json`. Never beside the exports, so it is not sent to a client by mistake. The answer's `record` gives the path. Nothing deletes or overwrites these files.

**It holds** file names, folder paths and the catalog's path. Do not send it to a client.

| Field | Meaning |
|---|---|
| `format`, `version` | `lrc-avg-export-record`, `1`. The version goes up when a reader of the old one would misread the file |
| `run_id`, `part` | A run that ran out of time and was continued has one file for each call, with the same `run_id` and `part` 1, 2, ... |
| `created` | When the record was written, UTC |
| `catalog` | The open catalog's file; a `uuid` means nothing in another catalog. `null` when Lightroom did not say |
| `folder` | The folder the export went into |
| `requested` | `format` (jpeg, png, tiff, jxl, avif, original) and `preset` (the export preset's name, or `null`) |
| `engine_version` | The engine that wrote it |
| `photos` | One row for each photo asked for in that call, in that order |

A photo's row:

| Field | Meaning |
|---|---|
| `uuid`, `filename` | The photo in the catalog, and its own file name (`null` when Lightroom did not give it) |
| `copy_name` | A virtual copy's name; absent for any other photo |
| `status` | `exported`, `skipped` (each of its names was taken and kept), `failed` (with `code` and `message`), `not_started` (time was up), `unknown` (Lightroom did not answer, so a file may exist) |
| `files` | `path`, `status` (written, renamed, overwritten, skipped), `format` (the extension), `width`, `height` (as shown, after rotation) and `bytes` |
| `settings_hash` | A fingerprint of the photo's Develop settings, read just before its export (absent when they could not be read); an As Shot temperature is left out of it. Another one now means the photo was edited since |

`width` and `height` are `null` for a raw and its sidecars. A skipped file has no size at all: it was there before and need not hold this photo.

`lr_client_favorites` ([#367](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/367)) reads the records of the open catalog to find the photo behind a file name.

**Reading a run:** take all files with its `run_id`; for a photo in more than one part, the latest part wins. A later export can overwrite a file an older record names, so the newest record that names a path is the one to believe. `lr_audit_exports` reads them so (`engine/src/library/export-record-read.ts`).

After the engine restarts, a continued call starts a new `run_id`. Its rows are still complete for its photos.
