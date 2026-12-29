// lr_search_photos' file_names (GitHub issue #309; upstream's resolve_photo_ids [upstream claim: Automaat/lightroom-mcp@
// c1cda03 plugin/LightroomMCP.lrplugin/HandlerFolders.lua:85-160]): exact file names to photos in one search. findPhotos'
// "filename" is a plain string criterion: "any" is "contains", "all" is "contains all", and "==" is "only valid for items
// that can have an exact match", which filename is not marked as [handle: D:\Developer\LightRoom Classic Dev Kit\API Reference\modules\
// LrCatalog.html findPhotos]. So Lightroom is asked, per name, for the photos whose name contains all of it ("any" would
// take one word of a name with spaces as enough [inference]), and the exact match, case aside, is made here on the file
// names it returns. "all" found the exact names and ignored case [handle:
// docs\reports\phase11\LIBRARY-309.md, run of 2026-12-24, LrC 16.1].

import path from "node:path";
import type { CriteriaUnion } from "../bridge/index.js";
import { ToolError } from "../mcp/errors.js";
import { PHOTO_EXTENSIONS } from "./files.js";
import { MAX_PAGE } from "./search.js";

/**
 * File names per call (issue #369): what limits it is the answer, a name and a uuid each, about 60 characters
 * [inference: the figure]; Lightroom's time is kept by NAMES_PER_SEARCH and the call budget.
 */
export const MAX_FILE_NAMES = 500;
/** Names one findPhotos takes: 100 worked [handle: docs\reports\phase11\LIBRARY-309.md, run of 2026-12-24, LrC 16.1]. */
export const NAMES_PER_SEARCH = 100;
/** The most photos read to find the names; above it the search is refused [inference: the figure, 20 pages]. */
export const MAX_NAME_MATCHES = 10_000;

/** Case and Unicode form aside: macOS keeps names decomposed [upstream claim: HandlerFolders.lua:78-83]. */
export const nameKey = (name: string): string => name.normalize("NFC").toLowerCase();

/** The name without its extension, when that is a photo's: "Smith.Jones" stays whole (ignore_extension: a client's JPEG names the raw). */
export const stripPhotoExtension = (name: string): string => {
  const ext = path.extname(name);
  return PHOTO_EXTENSIONS.has(ext.toLowerCase()) ? name.slice(0, -ext.length) : name;
};

export const nameCriteria = (names: readonly string[]): CriteriaUnion => ({ combine: "union", entries: names.map((value) => ({ criteria: "filename", operation: "all", value })) });

type Named = { uuid?: string | undefined; filename?: string | undefined; is_virtual_copy?: boolean | undefined };
type ReadPage<P> = (offset: number, limit: number) => Promise<{ count: number; photos: P[] }>;

/** Every match of the search, page by page: a name is reported missing only when all of them were read. */
export async function readEvery<P extends Named>(page: ReadPage<P>): Promise<P[]> {
  const found = new Map<string, P>();
  let count = Infinity;
  for (let offset = 0; offset < count; offset += MAX_PAGE) {
    const r = await page(offset, MAX_PAGE);
    if (r.count > MAX_NAME_MATCHES) {
      throw new ToolError("TOO_MANY_MATCHES", `${r.count} photos have a name that contains one of file_names, more than the ${MAX_NAME_MATCHES} read in one call: give fewer names, full names with their extension, or a folder.`, false);
    }
    if (count !== Infinity && r.count !== count) break;
    count = r.count;
    // A photo whose name was not read counts as not read: it could be the one asked for, or a second one.
    for (const p of r.photos) if (p.uuid !== undefined && p.filename !== undefined) found.set(p.uuid, p);
  }
  if (found.size !== count) throw new ToolError("SEARCH_INCOMPLETE", `Lightroom found ${count} photos but only ${found.size} could be read (the catalog may have changed meanwhile), so no name can be called missing. Try again.`, true);
  return [...found.values()];
}

export type ByName = { resolved: Record<string, string>; ambiguous: Record<string, string[]>; missing: string[]; only_virtual_copies?: string[] };

/**
 * The photos named exactly, and each name (as asked) with its photo. A virtual copy has its master's file name
 * [upstream claim: HandlerFolders.lua:86-88], so copies count only when asked for; a name only copies have (their
 * master is outside the other filters) is said so, not called missing. `key` is what two names must share.
 */
export function matchNames<P extends Named>(names: readonly string[], photos: readonly P[], copies: boolean, key: (name: string) => string = nameKey): { photos: P[]; by_name: ByName } {
  const hits = new Map<string, P[]>(names.map((n) => [key(n), []]));
  const exact = photos.filter((p) => p.filename !== undefined && hits.get(key(p.filename))?.push(p));
  const resolved: Array<[string, string]> = [];
  const ambiguous: Array<[string, string[]]> = [];
  const missing: string[] = [];
  const onlyCopies: string[] = [];
  for (const name of names) {
    const all = hits.get(key(name)) ?? [];
    const uuids = all.filter((p) => copies || p.is_virtual_copy !== true).map((p) => p.uuid as string);
    if (uuids.length === 1) resolved.push([name, uuids[0] as string]);
    else if (uuids.length > 1) ambiguous.push([name, uuids]);
    else (all.length > 0 ? onlyCopies : missing).push(name);
  }
  const by_name = { resolved: Object.fromEntries(resolved), ambiguous: Object.fromEntries(ambiguous), missing, ...(onlyCopies.length > 0 ? { only_virtual_copies: onlyCopies } : {}) };
  return { photos: exact, by_name };
}
