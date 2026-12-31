// Where the photos of an import are in Lightroom, for lr_import_photos' result. The plugin adds each photo by its path, and
// Lightroom then lists the folder the file is in, by itself: with copies in tonight\2026-09-23 the user finds "2026-09-23"
// among the catalog's folders, and no "tonight" [stated: Jim, 2026-12-31, "There is no "tonight" folder in Lightroom."; reported from the
// catalog on Jim's PC the same day: 17 photos imported, in two top-level folders]. "Previous Import" had no entry for them in that
// catalog either. So the answer names the folders, and the AI says where to look and offers to show them: lr_show_photos moves the
// user's screen only when they want it (issue #358 "Design rule").

import path from "node:path";
import { MAX_COLLECTION_PHOTOS } from "../library/index.js";

type Folder = { name: string; path: string; photos: number };

const NOTE =
  "Lightroom lists each of these folders by its own name, not under the folder above it, unless that one was in the catalog already; Previous Import may not show them.";

/** `complete`: no files are left for another call. Empty when nothing is in the catalog. */
export function whereImported(paths: readonly string[], complete: boolean): { in_lightroom?: { folders: Folder[]; note: string }; next?: string } {
  if (paths.length === 0) return {};
  const folders = new Map<string, Folder>();
  for (const p of paths) {
    const dir = path.dirname(p);
    const f = folders.get(dir) ?? { name: path.basename(dir) || dir, path: dir, photos: 0 };
    f.photos++;
    folders.set(dir, f);
  }
  const in_lightroom = { folders: [...folders.values()], note: NOTE };
  if (!complete) return { in_lightroom };
  const many = paths.length > MAX_COLLECTION_PHOTOS ? ` (${MAX_COLLECTION_PHOTOS} at a time)` : "";
  return {
    in_lightroom,
    next: `Tell the user how many photos came in and the folder names Lightroom lists them under. If they asked to see them, show them now, else offer it: lr_create_collection, lr_add_to_collection with the uuids${many}, then lr_show_photos with that collection_id and view "grid" shows these photos alone; lr_show_photos with only the uuids selects them among all photos.`,
  };
}
