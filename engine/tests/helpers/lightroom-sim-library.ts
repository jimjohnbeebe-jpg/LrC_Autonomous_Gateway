// The simulated Lightroom's library commands (plugin 0.8.0, plugin\LrC-AVG.lrplugin\Library.lua):
// search_photos, list_collections, set_rating and set_keywords, over a few photos with a rating,
// keywords and a capture day, and two collections; plugin 0.10.0's keyword paths, list_keywords and
// set_gps (KeywordTree.lua), over a small keyword tree in which "bird" is both a top-level keyword and
// "Animals|bird". Its matching of the search descriptor (filename contains, rating ==, keywords all,
// captureTime in / > / < by day) is made up to test the engine, not a claim about how Lightroom
// matches; its keyword rules copy KeywordTree.lua's changes(). As the plugin does, a write that would
// change nothing is not made (Library.lua setRating, setKeywords, setGps). Plugin 0.22.0: a folder
// filter in search_photos, and the metadata commands (lightroom-sim-metadata.ts).

import type { FakePlugin, FakeReply } from "./fake-plugin.js";
import { editKeyword } from "./lightroom-sim-keywords.js";
import { SimMetadata, type SimPhotoMetadata } from "./lightroom-sim-metadata.js";

type Gps = { latitude: number; longitude: number } | null;
/** `settings` and `file_format` make the photo a Develop target of its own (lightroom-sim.ts settingsOf, context); without them it is a library entry only. */
export type SimLibraryPhoto = { uuid: string; local_id: number; filename: string; rating: number; keywords: string[]; day: string; gps: Gps; altitude?: number; direction?: number; settings?: Record<string, unknown>; file_format?: string; copy_name?: string } & SimPhotoMetadata;
export type SimCollection = { local_id: number; name: string; set_path?: string; smart: boolean; photos: string[] };

const ok = (payload: unknown): FakeReply => ({ ok: true, payload });
const fail = (code: string, message: string, recoverable = false): FakeReply => ({ ok: false, error: { code, message, recoverable } });
const fold = (s: string): string => s.toLowerCase();

/** KeywordTree.walk's order: a parent before its children, siblings by folded name, then by name. */
function walkOrder(a: string, b: string): number {
  const x = a.split("|");
  const y = b.split("|");
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const [p, q] = [x[i] as string, y[i] as string];
    if (fold(p) !== fold(q)) return fold(p) < fold(q) ? -1 : 1;
    if (p !== q) return p < q ? -1 : 1;
  }
  return x.length - y.length;
}

export class SimLibrary {
  /** The first is the sim's master photo ("SIM-UUID", lightroom-sim.ts). */
  readonly photos: SimLibraryPhoto[] = [
    { uuid: "SIM-UUID", local_id: 1, filename: "20260907-_OZ80093.NEF", rating: 0, keywords: [], day: "2026-09-07", gps: null },
    { uuid: "SIM-LIB-2", local_id: 2, filename: "20260907-_OZ80099.NEF", rating: 3, keywords: ["bird"], day: "2026-09-07", gps: { latitude: 47.6062, longitude: -122.3321 } },
    { uuid: "SIM-LIB-3", local_id: 3, filename: "20260908-_OZ80100.NEF", rating: 5, keywords: ["bird", "heron"], day: "2026-09-08", gps: null },
  ];
  readonly collections: SimCollection[] = [
    { local_id: 501, name: "Birds", smart: false, photos: ["SIM-LIB-2", "SIM-LIB-3"] },
    { local_id: 502, name: "Five stars", set_path: "Best / 2026", smart: true, photos: ["SIM-LIB-3"] },
  ];
  /** The catalog's keyword tree, as paths; set_keywords adds the levels it creates. */
  /** Keywords whose Include on Export is off (lightroom-sim-keywords.ts). */
  readonly unexported: string[] = [];
  readonly keywordTree: string[] = ["bird", "heron", "Animals", "Animals|bird", "Places", "Places|Europe", "Places|Europe|Paris"];
  /** set_rating reads back the old rating, as if Lightroom had not taken the write. */
  dropRating = false;
  /** set_gps reads back the old position, as if Lightroom had not taken the write. */
  dropGps = false;
  /** set_keywords leaves these keywords (paths) on the photo. */
  stuckKeywords: string[] = [];
  /** set_rating, set_keywords and set_gps commands that changed a photo. */
  writes = 0;
  /** The write gate raises with this text after the write was made (Library.lua `write_error`). */
  writeError: string | null = null;
  /** The read after the write fails with this text (Library.lua `after_error`, no `after`). */
  readBackError: string | null = null;

  find(uuid: string): SimLibraryPhoto | undefined {
    return this.photos.find((p) => p.uuid === uuid);
  }

  /** What Photos.describe adds for a photo (plugin 0.8.0): rating (absent when unrated) and capture_time. */
  meta(uuid: string): Record<string, unknown> {
    const p = this.find(uuid);
    if (!p) return {};
    return { ...(p.rating > 0 ? { rating: p.rating } : {}), capture_time: `${p.day} 12:00:00` };
  }

  /** What Photos.describe adds with opts.where (plugin 0.21.0, the listings and get_context): gps, left out for none as Lua leaves nil out, and path. */
  where(uuid: string): Record<string, unknown> {
    const p = this.find(uuid);
    return p ? { ...(p.gps ? { gps: p.gps } : {}), path: `${this.folderOf(p)}\\${p.filename}` } : {};
  }

  /** The photo's catalog folder (plugin 0.22.0's search_photos `folder`); D:\Photos unless set. */
  folderOf(p: SimLibraryPhoto): string {
    return p.folder ?? "D:\\Photos";
  }

  /** Plugin 0.22.0's set_flag, set_iptc and get_metadata (lightroom-sim-metadata.ts). */
  readonly metadata = new SimMetadata(this);

  private describe(p: SimLibraryPhoto): Record<string, unknown> {
    return { uuid: p.uuid, local_id: p.local_id, filename: p.filename, is_virtual_copy: false, master_local_id: p.local_id, ...this.meta(p.uuid), ...this.where(p.uuid) };
  }

  private matches(p: SimLibraryPhoto, c: Record<string, unknown>): boolean {
    if (c["combine"] === "union") return (c["entries"] as Array<Record<string, unknown>>).some((e) => this.matches(p, e));
    const v = c["value"];
    switch (`${String(c["criteria"])} ${String(c["operation"])}`) {
      case "filename any":
        return p.filename.includes(String(v));
      case "filename all":
        return String(v).split(" ").every((word) => p.filename.includes(word));
      case "rating ==":
        return p.rating === v;
      case "rating >=":
        return p.rating >= Number(v);
      case "keywords all":
        return p.keywords.includes(String(v));
      case "captureTime in":
        return p.day >= String(v) && p.day <= String(c["value2"]);
      case "captureTime >":
        return p.day > String(v);
      case "captureTime <":
        return p.day < String(v);
      default:
        throw new Error(`the sim does not know the criterion ${JSON.stringify(c)}`);
    }
  }

  install(plugin: FakePlugin): void {
    plugin.handlers.set("search_photos", (p) => this.search(p));
    plugin.handlers.set("list_collections", () =>
      ok({ collections: this.collections.map(({ photos, ...c }) => ({ ...c, photo_count: photos.length })) }),
    );
    plugin.handlers.set("list_keywords", (p) => this.listKeywords(p));
    plugin.handlers.set("edit_keyword", (p) => editKeyword(this, p));
    plugin.handlers.set("set_rating", (p) => this.write(p, (photo) => this.rate(photo, Number(p["rating"]))));
    plugin.handlers.set("set_keywords", (p) => this.write(p, (photo) => this.tag(photo, p["add"] as string[], p["remove"] as string[])));
    plugin.handlers.set("replace_keywords", (p) =>
      this.write(p, (photo) => {
        const keep = (p["keywords"] as string[]).map(fold);
        return this.tag(photo, p["keywords"] as string[], photo.keywords.filter((k) => !keep.includes(fold(k))));
      }),
    );
    plugin.handlers.set("set_gps", (p) =>
      this.write(p, (photo) => this.locate(photo, p)),
    );
    this.metadata.install(plugin);
  }

  private listKeywords(p: Record<string, unknown>): FakeReply {
    const query = typeof p["query"] === "string" ? fold(p["query"]) : null;
    const found = [...this.keywordTree].sort(walkOrder).filter((path) => query === null || fold(path).includes(query));
    const offset = Number(p["offset"]);
    const keywords = found.slice(offset, offset + Number(p["limit"]));
    const details = keywords.map((k) => ({ include_on_export: !this.unexported.includes(k), synonyms: [] }));
    return ok({ count: found.length, keywords, ...(p["details"] === true ? { details } : {}) });
  }

  /** The keyword at `path`, case aside, its missing levels created (KeywordTree.resolve, then createKeyword). */
  private ensure(path: string): string {
    const existing = this.keywordTree.find((k) => fold(k) === fold(path));
    if (existing) return existing;
    const cut = path.lastIndexOf("|");
    const made = cut < 0 ? path : `${this.ensure(path.slice(0, cut))}|${path.slice(cut + 1)}`;
    this.keywordTree.push(made);
    return made;
  }

  private search(p: Record<string, unknown>): FakeReply {
    const criteria = (p["criteria"] ?? []) as Array<Record<string, unknown>>;
    let found = this.photos.filter((photo) => criteria.every((c) => this.matches(photo, c)));
    if (p["collection_id"] !== undefined) {
      const collection = this.collections.find((c) => c.local_id === p["collection_id"]);
      if (!collection) return fail("unknown_collection", `no collection has id ${String(p["collection_id"])}`);
      found = found.filter((photo) => collection.photos.includes(photo.uuid));
    }
    if (typeof p["folder"] === "string") {
      // Library.lua folderPhotos: getFolderByPath, then getPhotos(include_subfolders). The sim knows a
      // folder only when a photo is in it, and matches paths as written.
      const folder = p["folder"];
      const within = (photo: SimLibraryPhoto): boolean => this.folderOf(photo) === folder || (p["include_subfolders"] === true && this.folderOf(photo).startsWith(`${folder}\\`));
      if (!this.photos.some((photo) => this.folderOf(photo) === folder)) return fail("unknown_folder", `no folder in the catalog has the path ${folder}`);
      found = found.filter(within);
    }
    const offset = Number(p["offset"]);
    return ok({ count: found.length, photos: found.slice(offset, offset + Number(p["limit"])).map((photo) => this.describe(photo)) });
  }

  write(p: Record<string, unknown>, fn: (photo: SimLibraryPhoto) => FakeReply): FakeReply {
    const uuid = String(p["photo_uuid"]);
    const photo = this.find(uuid);
    if (!photo) return fail("unknown_photo", `no photo in the catalog has uuid ${uuid}`);
    const reply = fn(photo);
    if (reply === "silent" || !reply.ok) return reply;
    const { after, ...rest } = reply.payload as Record<string, unknown>;
    return ok({
      ...rest,
      ...(this.readBackError ? { after_error: this.readBackError } : { after }),
      ...(this.writeError ? { write_error: this.writeError } : {}),
    });
  }

  private rate(photo: SimLibraryPhoto, rating: number): FakeReply {
    const before = photo.rating;
    if (before !== rating && !this.dropRating) {
      photo.rating = rating;
      this.writes++;
    }
    return ok({ uuid: photo.uuid, filename: photo.filename, before, after: photo.rating });
  }

  /** KeywordTree.changes: every keyword by path, case aside; a plain name is the top-level keyword. */
  private tag(photo: SimLibraryPhoto, add: string[], remove: string[]): FakeReply {
    const before = [...photo.keywords];
    const held = new Set(before.map(fold));
    const toAdd = add.filter((k) => !held.has(fold(k)) && held.add(fold(k)));
    const gone = (p: string): boolean => !this.stuckKeywords.includes(p) && remove.some((k) => fold(k) === fold(p));
    const after = [...before.filter((p) => !gone(p)), ...toAdd.map((k) => this.ensure(k))];
    if (after.join("\n") !== before.join("\n")) this.writes++;
    photo.keywords = after;
    return ok({ uuid: photo.uuid, filename: photo.filename, before, after });
  }

  /** Gps.lua: the position, `false` for none, and beside it altitude and direction; what the command does not name stays, as if Lightroom left it alone (made up: [unverified]). */
  private locate(photo: SimLibraryPhoto, p: Record<string, unknown>): FakeReply {
    const seen = () => ({ position: photo.gps ?? false, more: { altitude: photo.altitude ?? false, direction: photo.direction ?? false } });
    const before = seen();
    if (!this.dropGps) {
      if (p["clear"] === true) photo.gps = null;
      else if (p["latitude"] !== undefined) photo.gps = { latitude: Number(p["latitude"]), longitude: Number(p["longitude"]) };
      for (const f of ["altitude", "direction"] as const) {
        if (p[`clear_${f}`] === true) delete photo[f];
        else if (p[f] !== undefined) photo[f] = Number(p[f]);
      }
    }
    const after = seen();
    if (JSON.stringify(before) !== JSON.stringify(after)) this.writes++;
    return ok({ uuid: photo.uuid, filename: photo.filename, before: before.position, before_more: before.more, after: after.position, after_more: after.more });
  }
}
