// The photos chosen before import (GitHub issue #405): lr_browse_files names each file below its folder, and
// lr_import_photos takes those names back in `files`. A name counts only when the listing of that folder holds it, so
// none can point outside the folder. One that is not there refuses the whole call: a photo the user chose is never
// left out in silence.

import path from "node:path";
import { ToolError } from "../mcp/errors.js";
import type { ImportListing } from "./raw-jpeg.js";

/** Names one call takes [inference: the figure, above the frames kept of a day's shoot]. */
export const MAX_CHOSEN = 1000;
const NAMED = 10;

const key = (file: string): string => (process.platform === "win32" ? path.normalize(file).toLowerCase() : path.normalize(file));

/** `file` as lr_browse_files writes it: below the folder, or the name of a source that is a file. */
export const relativeName = (source: string, file: string): string => (file === source ? path.basename(file) : path.relative(source, file));

/** `listing` with only the files named, in the listing's order. */
export function chosenFiles(listing: ImportListing, source: string, names: readonly string[]): ImportListing {
  if (listing.files[0] === source) throw new ToolError("BAD_ARGUMENTS", "files needs a folder as source; this source is one file already. Nothing was changed.", false);
  const wanted = new Map(names.map((n) => [key(path.resolve(source, n)), n]));
  const files = listing.files.filter((f) => wanted.delete(key(f)));
  for (const [raw, jpegs] of listing.jpegsOf) {
    for (const jpeg of jpegs) {
      if (wanted.has(key(jpeg))) throw new ToolError("PAIRED_JPEG", `${relativeName(source, jpeg)} belongs to ${relativeName(source, raw)}, a raw of the same name: name the raw instead, or set separate_jpegs to true. Nothing was changed.`, false);
    }
  }
  if (wanted.size > 0) {
    const missing = [...wanted.values()];
    const more = missing.length > NAMED ? ` and ${missing.length - NAMED} more` : "";
    throw new ToolError("NOT_FOUND", `Not among the photos in ${source}: ${missing.slice(0, NAMED).join(", ")}${more}. Give the names as lr_browse_files does. Nothing was changed.`, false, { missing });
  }
  const kept = new Set(files);
  return { files, jpegsOf: new Map([...listing.jpegsOf].filter(([raw]) => kept.has(raw))) };
}
